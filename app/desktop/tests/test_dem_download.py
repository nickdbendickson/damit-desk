"""Get layers' DEM download: the area and grid chosen on the hand-off panel (Nick, 2026-12-01), tiled 3DEP requests,
dem.tif for one tile or dem.vrt over dem_tiles/ for several, resume, the size cap, cancel. No network: a fake fetch."""

from __future__ import annotations

import json
import re
import sys
import tempfile
import threading
import unittest
import urllib.parse
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from damit_desktop import layers  # noqa: E402
from damit_desktop.layers import albers_5070, dem_choice, dem_grid, download_aoi, download_dem  # noqa: E402

DAM = {"lon": -97.3911300572748, "lat": 46.9833699864478}


def _q(url: str) -> dict:
    return dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))


class DemDownloadTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.work = Path(self.tmp.name) / "work"
        self.lines: list[str] = []
        self.urls: list[str] = []

    def log(self, line):
        self.lines.append(line)

    def fetch(self, url, dest):
        self.urls.append(url)
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(b"tile")

    def test_albers_matches_epsg_5070(self):
        # pyproj (EPSG:4326 -> EPSG:5070) for the Absaraka dam point, to the millimetre
        x, y = albers_5070(-97.3911300572748, 46.9833699864478)
        self.assertAlmostEqual(x, -106315.8688, places=3)
        self.assertAlmostEqual(y, 2666628.5647, places=3)

    def test_choice_checks_the_page_values(self):
        self.assertEqual(dem_choice(None), {"sizeMi": None, "cellM": 10.0})
        self.assertEqual(dem_choice({"sizeMi": 10, "cellM": 1}), {"sizeMi": 10.0, "cellM": 1.0})
        self.assertEqual(dem_choice({"sizeMi": 7, "cellM": 4}), {"sizeMi": None, "cellM": 10.0})
        self.assertEqual(dem_choice({"sizeMi": True, "cellM": "1"}), {"sizeMi": None, "cellM": 10.0})

    def test_grid_tiles_cover_the_box_on_one_lattice(self):
        g = dem_grid(DAM, dem_choice({"sizeMi": 3, "cellM": 3}))
        self.assertEqual((g["cols"], g["rows"]), (3219, 3220))
        self.assertEqual(len(g["tiles"]), 4)
        x0, y0, x1, y1 = g["box"]
        for v in (x0, y0, x1, y1):
            self.assertEqual(v % 3, 0)
        self.assertEqual(sum(t["w"] * t["h"] for t in g["tiles"]), g["cols"] * g["rows"])
        right = [t for t in g["tiles"] if t["col"] > 0][0]
        self.assertAlmostEqual(right["bbox"][0], x0 + 2000 * 3)

    def test_one_tile_is_dem_tif_as_before(self):
        result = download_dem(self.work, DAM, self.log, fetch=self.fetch, pause=0)
        self.assertTrue(result["ok"])
        self.assertEqual(Path(result["dem"]).name, "dem.tif")
        self.assertEqual(len(self.urls), 1)
        q = _q(self.urls[0])
        self.assertEqual((q["bboxSR"], q["imageSR"], q["format"], q["pixelType"]), ("5070", "5070", "tiff", "F32"))
        w, h = (int(v) for v in q["size"].split(","))
        x0, y0, x1, y1 = (float(v) for v in q["bbox"].split(","))
        self.assertAlmostEqual((x1 - x0) / w, 10.0)
        self.assertAlmostEqual((y1 - y0) / h, 10.0)
        self.assertFalse((self.work / "dem_tiles").exists())

    def test_several_tiles_make_dem_vrt_and_set_the_old_tif_aside(self):
        self.work.mkdir(parents=True)
        (self.work / "dem.tif").write_bytes(b"old")
        dam = dict(DAM, demDownload={"sizeMi": 3, "cellM": 3})
        result = download_dem(self.work, dam, self.log, fetch=self.fetch, pause=0)
        self.assertTrue(result["ok"])
        vrt = self.work / "dem.vrt"
        self.assertEqual(Path(result["dem"]), vrt)
        self.assertEqual((self.work / "dem.previous.tif").read_bytes(), b"old")
        self.assertFalse((self.work / "dem.tif").exists())
        text = vrt.read_text(encoding="utf-8")
        self.assertIn('rasterXSize="3219" rasterYSize="3220"', text)
        self.assertIn("<SRS>EPSG:5070</SRS>", text)
        self.assertEqual(len(re.findall(r'relativeToVRT="1">dem_tiles/tile_r\d{3}_c\d{3}\.tif<', text)), 4)
        self.assertIn('<DstRect xOff="2000" yOff="0" xSize="1219" ySize="2000"/>', text)
        self.assertEqual(len(list((self.work / "dem_tiles").glob("tile_*.tif"))), 4)

    def test_get_layers_again_resumes_and_a_new_request_starts_over(self):
        dam = dict(DAM, demDownload={"sizeMi": 3, "cellM": 3})
        download_dem(self.work, dam, self.log, fetch=self.fetch, pause=0)
        self.urls.clear()
        download_dem(self.work, dam, self.log, fetch=self.fetch, pause=0)
        self.assertEqual(self.urls, [], "the same request reuses every tile already fetched")
        download_dem(self.work, dict(DAM, demDownload={"sizeMi": 3, "cellM": 2}), self.log, fetch=self.fetch, pause=0)
        self.assertEqual(len(self.urls), 9)
        self.assertEqual(json.loads((self.work / "dem_tiles" / "request.json").read_text())["cell"], 2.0)

    def test_too_big_is_refused_before_any_request(self):
        result = download_aoi(self.work, dict(DAM, demDownload={"sizeMi": 20, "cellM": 1}), self.log, fetch=self.fetch)
        self.assertFalse(result["ok"])
        self.assertEqual(self.urls, [])
        self.assertTrue(any("more than 10 GB" in line for line in self.lines))

    def test_a_failing_request_is_retried_then_reported(self):
        calls = []

        def flaky(url, dest):
            calls.append(url)
            if len(calls) < 3:
                raise OSError("HTTP Error 502: Bad Gateway")
            self.fetch(url, dest)

        result = download_dem(self.work, DAM, self.log, fetch=flaky, pause=0)
        self.assertTrue(result["ok"])
        self.assertEqual(len(calls), 3)

        def down(url, dest):
            raise OSError("HTTP Error 502: Bad Gateway")

        result = download_dem(Path(self.tmp.name) / "w2", DAM, self.log, fetch=down, retries=2, pause=0)
        self.assertFalse(result["ok"])
        self.assertTrue(any("failed 2 times" in line for line in self.lines))

    def test_cancel_stops_between_requests(self):
        cancel = threading.Event()

        def fetch_then_cancel(url, dest):
            self.fetch(url, dest)
            cancel.set()

        dam = dict(DAM, demDownload={"sizeMi": 3, "cellM": 3})
        result = download_dem(self.work, dam, self.log, fetch=fetch_then_cancel, cancel=cancel, pause=0)
        self.assertTrue(result.get("cancelled"))
        self.assertEqual(len(self.urls), 1)
        self.assertFalse((self.work / "dem.vrt").exists())

    def test_drawn_area_is_used_and_not_capped_at_0_2_degrees(self):
        aoi = {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [[
            [-97.6, 46.8], [-97.2, 46.8], [-97.2, 47.1], [-97.6, 47.1], [-97.6, 46.8]]]}}
        dam = dict(DAM, geometry={"aoi": aoi}, demDownload={"sizeMi": None, "cellM": 30})
        g = dem_grid(dam, dem_choice(dam["demDownload"]))
        self.assertEqual(g["what"], "the drawn area")
        self.assertGreater(g["cols"] * 30, 29000)  # 0.4 degrees of longitude here is about 30 km
        result = download_aoi(self.work, dam, self.log, fetch=self.fetch)
        self.assertTrue(result["ok"])
        streams = [u for u in self.urls if "/6/query" in u][0]
        self.assertIn("-97.6,46.8,-97.2,47.1", urllib.parse.unquote(streams))

    def test_the_api_passes_the_choice_to_the_job(self):
        import damit_desktop.__main__ as m

        seen = {}

        def fake_layers(dam, work, source, log, cancel=None):
            seen.update(dam=dam, source=source, cancel=cancel)
            return {"ok": True}

        orig = m.run_layers
        m.run_layers = fake_layers
        self.addCleanup(setattr, m, "run_layers", orig)
        job = m.start_job("layers", dict(DAM, demDownload={"sizeMi": 10, "cellM": 1}), {}, str(self.work), "lisflood",
                          None, "download")
        for _ in range(200):
            if m.job_snapshot(job["id"]).get("done"):
                break
            threading.Event().wait(0.02)
        self.assertEqual(seen["source"], "download")
        self.assertIsNotNone(seen["cancel"])
        self.assertEqual(layers.dem_choice(seen["dam"]["demDownload"]), {"sizeMi": 10.0, "cellM": 1.0})

    def test_a_new_grid_removes_the_old_vrt_before_its_tiles_change(self):
        download_dem(self.work, dict(DAM, demDownload={"sizeMi": 3, "cellM": 3}), self.log, fetch=self.fetch, pause=0)
        self.assertTrue((self.work / "dem.vrt").is_file())
        cancel = threading.Event()

        def fetch_then_cancel(url, dest):
            self.fetch(url, dest)
            cancel.set()

        result = download_dem(self.work, dict(DAM, demDownload={"sizeMi": 3, "cellM": 2}), self.log,
                              fetch=fetch_then_cancel, cancel=cancel, pause=0)
        self.assertTrue(result.get("cancelled"))
        self.assertFalse((self.work / "dem.vrt").exists(), "no dem.vrt over tiles of another grid")
        from damit_desktop import qgis_run
        self.assertNotEqual(Path(qgis_run.dem_path(self.work, {}) or "").name, "dem.vrt")

    def test_one_tile_after_several_drops_the_vrt_and_the_same_request_rebuilds_it(self):
        tiled = dict(DAM, demDownload={"sizeMi": 3, "cellM": 3})
        download_dem(self.work, tiled, self.log, fetch=self.fetch, pause=0)
        download_dem(self.work, DAM, self.log, fetch=self.fetch, pause=0)
        self.assertTrue((self.work / "dem.tif").is_file())
        self.assertFalse((self.work / "dem.vrt").exists())
        self.urls.clear()
        result = download_dem(self.work, tiled, self.log, fetch=self.fetch, pause=0)
        self.assertTrue(result["ok"])
        self.assertEqual(self.urls, [])
        self.assertEqual((self.work / "dem.previous.tif").read_bytes(), b"tile")

    def test_earlier_dems_set_aside_are_not_overwritten(self):
        self.work.mkdir(parents=True)
        for body in (b"first", b"second"):
            (self.work / "dem.tif").write_bytes(body)
            download_dem(self.work, dict(DAM, demDownload={"sizeMi": 3, "cellM": 3}), self.log, fetch=self.fetch,
                         pause=0)
        self.assertEqual((self.work / "dem.previous.tif").read_bytes(), b"first")
        self.assertEqual((self.work / "dem.previous.2.tif").read_bytes(), b"second")

    def test_an_old_dem_tif_that_cannot_move_stops_the_download_instead_of_shadowing_it(self):
        self.work.mkdir(parents=True)
        (self.work / "dem.tif").write_bytes(b"old")
        real = layers.os.replace

        def locked(src, dst):
            if Path(src).name == "dem.tif":
                raise PermissionError("in use")
            return real(src, dst)

        layers.os.replace = locked
        self.addCleanup(setattr, layers.os, "replace", real)
        result = download_dem(self.work, dict(DAM, demDownload={"sizeMi": 3, "cellM": 3}), self.log,
                              fetch=self.fetch, pause=0)
        self.assertFalse(result["ok"])
        self.assertFalse((self.work / "dem.vrt").exists())
        self.assertTrue(any("Close it in QGIS" in line for line in self.lines))
        layers.os.replace = real
        self.urls.clear()
        self.assertTrue(download_dem(self.work, dict(DAM, demDownload={"sizeMi": 3, "cellM": 3}), self.log,
                                     fetch=self.fetch, pause=0)["ok"])
        self.assertEqual(self.urls, [], "the tiles were kept")

    def test_the_vrt_carries_the_3dep_nodata(self):
        dam = dict(DAM, demDownload={"sizeMi": 3, "cellM": 3})
        download_dem(self.work, dam, self.log, fetch=self.fetch, pause=0)
        text = (self.work / "dem.vrt").read_text(encoding="utf-8")
        self.assertIn("<NoDataValue>-3.4028234663852886e+38</NoDataValue>", text)
        self.assertEqual(text.count("<NODATA>-3.4028234663852886e+38</NODATA>"), 4)

    def test_mile_size_without_a_dam_location_stops_cleanly(self):
        aoi = {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [[
            [-97.6, 46.8], [-97.2, 46.8], [-97.2, 47.1], [-97.6, 47.1], [-97.6, 46.8]]]}}
        result = download_aoi(self.work, {"geometry": {"aoi": aoi}, "demDownload": {"sizeMi": 10, "cellM": 10}},
                              self.log, fetch=self.fetch)
        self.assertFalse(result["ok"])
        self.assertEqual(self.urls, [])
        self.assertTrue(any("needs the dam's location" in line for line in self.lines))

    def test_finder_and_settings_find_the_tiled_dem(self):
        from damit_desktop import qgis_run
        download_dem(self.work, dict(DAM, demDownload={"sizeMi": 3, "cellM": 3}), self.log, fetch=self.fetch, pause=0)
        src = Path(qgis_run.__file__).read_text(encoding="utf-8")
        self.assertEqual(src.count('(root / "dem.tif", root / "dem.vrt")'), 2)


if __name__ == "__main__":
    unittest.main()
