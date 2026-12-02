"""The chosen DEM's checksum for rationale.json (browser_io.dem_digest, 2026-11-27): hashed once per file version,
a big file pinned by size and time instead, a file that is gone read as 3DEP, as the desk does.

    python3 app/desktop/tests/test_rationale_digest.py
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from damit_desktop import browser_io, localdem  # noqa: E402


class DemDigest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.settings = self.root / "crest-settings.json"

    def tearDown(self):
        self.tmp.cleanup()

    def choose(self, path: Path | None):
        localdem.write_dem_path(self.settings, str(path) if path else None)

    def test_3dep_when_none_is_chosen(self):
        got = browser_io.dem_digest(self.settings)
        self.assertEqual((got["kind"], got["path"], got["sha256"]), ("3dep", None, None))
        self.assertIn("3DEP", got["note"])

    def test_hash_size_and_time(self):
        dem = self.root / "cass_10m.tif"
        dem.write_bytes(b"II*\x00" + b"\x01" * 4000)
        self.choose(dem)
        got = browser_io.dem_digest(self.settings)
        self.assertEqual(got["sha256"], hashlib.sha256(dem.read_bytes()).hexdigest())
        self.assertEqual(got["bytes"], 4004)
        self.assertIsNone(got["note"])
        json.dumps(got)  # the server sends it as JSON

    def test_a_changed_file_is_hashed_again(self):
        dem = self.root / "d.tif"
        dem.write_bytes(b"one")
        self.choose(dem)
        first = browser_io.dem_digest(self.settings)["sha256"]
        dem.write_bytes(b"two!")
        os.utime(dem, ns=(1, 1))
        self.assertNotEqual(browser_io.dem_digest(self.settings)["sha256"], first)

    def test_big_file_is_pinned_not_hashed(self):
        dem = self.root / "big.tif"
        dem.write_bytes(b"x" * 100)
        self.choose(dem)
        got = browser_io.dem_digest(self.settings, cap=10)
        self.assertIsNone(got["sha256"])
        self.assertEqual(got["bytes"], 100)
        self.assertIn("not hashed", got["note"])
        # PierreD, 2026-12-01: over the limit it is still traceable by path, size and date.
        self.assertEqual(got["path"], str(dem))
        self.assertTrue(got["modified"].endswith("Z"))
        self.assertEqual(got["fingerprint"], "size and modified time")

    def write_vrt(self, name: str, sources: list[str]) -> Path:
        vrt = self.root / name
        body = "".join(f'<SimpleSource><SourceFilename relativeToVRT="{0 if Path(s).is_absolute() else 1}">{s}'
                       "</SourceFilename></SimpleSource>" for s in sources)
        vrt.write_text(f'<VRTDataset><VRTRasterBand band="1">{body}</VRTRasterBand></VRTDataset>', encoding="utf-8")
        return vrt

    def test_vrt_tiles_are_hashed(self):
        """PierreD, 2026-12-01: hash the tiles a .vrt lists, or a changed tile goes unnoticed. Relative paths resolve
        against the .vrt's folder; a tile over the limit keeps its size and date; a gone or virtual one is named."""
        (self.root / "tiles").mkdir()
        a = self.root / "tiles" / "a.tif"
        a.write_bytes(b"tile a")
        far = Path(self.tmp.name).parent / f"far_{os.getpid()}.tif"
        far.write_bytes(b"far tile")
        self.addCleanup(far.unlink)
        big = self.root / "tiles" / "big.tif"
        big.write_bytes(b"b" * 50)
        vrt = self.write_vrt("mosaic.vrt", ["tiles/a.tif", str(far), "tiles/big.tif", "tiles/gone.tif",
                                            "/vsicurl/https://example.com/x.tif", "tiles/a.tif"])
        self.choose(vrt)
        got = browser_io.dem_digest(self.settings, cap=20)
        self.assertEqual(got["sha256"], None, "the .vrt text itself is over the 20-byte test cap")
        self.choose(vrt)
        got = browser_io.dem_digest(self.settings, cap=1000)
        self.assertEqual(got["sha256"], hashlib.sha256(vrt.read_bytes()).hexdigest())
        tiles = got["tiles"]
        self.assertEqual([t["listedAs"] for t in tiles], ["tiles/a.tif", str(far), "tiles/big.tif", "tiles/gone.tif",
                                                          "/vsicurl/https://example.com/x.tif"], "each tile once")
        self.assertEqual(tiles[0]["path"], str(a))
        self.assertEqual(tiles[0]["sha256"], hashlib.sha256(b"tile a").hexdigest())
        self.assertEqual(tiles[1]["sha256"], hashlib.sha256(b"far tile").hexdigest())
        self.assertEqual(tiles[2]["fingerprint"], "sha256")
        self.assertEqual(tiles[3]["fingerprint"], "none")
        self.assertIsNone(tiles[4]["path"])
        self.assertIn("3 of 5 tiles hashed", got["note"])
        json.dumps(got)

        small = browser_io.dem_digest(self.settings, cap=40)
        b = small["tiles"][2]
        self.assertIsNone(b["sha256"])
        self.assertEqual((b["path"], b["bytes"], b["fingerprint"]), (str(big), 50, "size and modified time"))
        self.assertTrue(b["modified"].endswith("Z"))
        self.assertIn("pinned by size and modified time", small["note"])

    def test_a_changed_tile_changes_its_hash(self):
        (self.root / "t.tif").write_bytes(b"one")
        self.choose(self.write_vrt("m.vrt", ["t.tif"]))
        first = browser_io.dem_digest(self.settings)["tiles"][0]["sha256"]
        (self.root / "t.tif").write_bytes(b"two!")
        os.utime(self.root / "t.tif", ns=(1, 1))
        self.assertNotEqual(browser_io.dem_digest(self.settings)["tiles"][0]["sha256"], first)

    def test_hashes_are_kept_on_disk(self):
        (self.root / "t.tif").write_bytes(b"cached tile")
        self.choose(self.write_vrt("m.vrt", ["t.tif"]))
        sha = browser_io.dem_digest(self.settings)["tiles"][0]["sha256"]
        cache = self.root / browser_io.DEM_DIGEST_CACHE
        self.assertTrue(cache.is_file())
        browser_io._DEM_DIGESTS.clear()
        browser_io._load_digest_cache(cache)
        st = (self.root / "t.tif").stat()
        self.assertEqual(browser_io._DEM_DIGESTS[(str(self.root / "t.tif"), st.st_size, st.st_mtime_ns)], sha)
        cache.write_text("not json")
        browser_io._load_digest_cache(cache)  # a broken cache is ignored

    def test_a_gone_file_reads_as_3dep_as_the_desk_does(self):
        # localdem.read_dem_path drops a chosen file that is gone, and the desk's terrain falls back to 3DEP.
        self.choose(self.root / "gone.vrt")
        self.assertEqual(browser_io.dem_digest(self.settings)["kind"], "3dep")


if __name__ == "__main__":
    unittest.main()
