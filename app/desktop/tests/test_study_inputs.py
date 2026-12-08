"""New study phase 2 inputs: NLCD land cover for the study area (landcover.py, the "download_landcover" job), sent to
the Runner as land-cover roughness (manning.nlcd on the runner CLI, NLCD_RASTER on ndbreach:rundam); Atlas 14
rainfall at the dam (rainfall.py, GET /api/rainfall); the run-time estimate by accuracy setting (jobtimes variant,
GET /api/estimate). Fake HTTP and a fake qgis_process; no network.

    python3 app/desktop/tests/test_study_inputs.py
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.parse
from pathlib import Path
from unittest import mock

DESKTOP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(DESKTOP))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import damit_desktop.__main__ as m  # noqa: E402
import damit_desktop.qgis_run as qr  # noqa: E402
from damit_desktop import jobtimes, landcover, rainfall  # noqa: E402
from damit_desktop.profile import profile_scope  # noqa: E402
from fakeproc import write_exe  # noqa: E402
from fakeproc import setup_fake_engines as setUpModule, teardown_fake_engines as tearDownModule  # noqa: E402,F401
import test_nd_flood_handoff as nd  # noqa: E402

TIFF = b"II*\x00" + b"\x00" * 60

PFDS_OK = """result = 'values';
quantiles = [%s];
upper = [];
lat = '46.8800';
lon = '-97.3600';
region = 'Midwestern States';
volume = '8';
version = '2';
""" % ", ".join("[" + ", ".join("'%.2f'" % (0.3 + d * 0.5 + a * 0.1) for a in range(10)) + "]" for d in range(19))

PFDS_NONE = """result = 'none';
ErrorMsg =  'Error 3.0: Selected location is not within a project area with xmlFile :/x.xml:';
"""


class AlbersTests(unittest.TestCase):
    def test_matches_proj_for_epsg_5070(self):
        # gdaltransform -s_srs EPSG:4326 -t_srs EPSG:5070 (PROJ 9)
        for (lon, lat), (x, y) in (((-97.36, 46.88), (-104100.676, 2655153.914)),
                                   ((-120.5, 38.2), (-2101799.072, 1957678.952)),
                                   ((-75.0, 41.0), (1738096.806, 2191814.523))):
            gx, gy = landcover.to_5070(lon, lat)
            self.assertAlmostEqual(gx, x, delta=0.01)
            self.assertAlmostEqual(gy, y, delta=0.01)

    def test_snap_lands_on_nlcd_cell_edges(self):
        box = landcover.snap((-104100.6, 2655153.9, -104000.0, 2655200.0))
        self.assertEqual(box, (-104115.0, 2655135.0, -103995.0, 2655225.0))
        self.assertEqual(landcover.cells_of(box), 4 * 3)

    def test_url_asks_for_the_native_grid(self):
        q = urllib.parse.parse_qs(urllib.parse.urlparse(landcover.coverage_url((0, 0, 100, 100))).query)
        self.assertEqual(q["coverageId"], [landcover.COVERAGE])
        self.assertEqual(q["subset"], ["X(-15,105)", "Y(-15,105)"])
        self.assertNotIn("outputCrs", q)


class DownloadTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.lines: list[str] = []

    def tearDown(self):
        self.tmp.cleanup()

    def test_retries_then_writes_the_tiff_and_its_note(self):
        calls = []

        def fetch(url):
            calls.append(url)
            if len(calls) < 3:
                return b"<html>busy</html>"
            return TIFF

        got = landcover.download_nlcd((0, 0, 3000, 3000), self.root / "a.tif", self.lines.append, fetch_bytes=fetch,
                                      sleep=lambda s: None)
        self.assertEqual(len(calls), 3)
        self.assertEqual((self.root / "a.tif").read_bytes(), TIFF)
        self.assertIn("NLCD 2021", (self.root / "a_landcover.txt").read_text(encoding="utf-8"))
        self.assertEqual(got["cells"], 101 * 101)

    def test_gives_up_and_refuses_a_huge_box(self):
        with self.assertRaises(landcover.LandcoverError):
            landcover.download_nlcd((0, 0, 3000, 3000), self.root / "b.tif", self.lines.append,
                                    fetch_bytes=lambda u: b"nope", sleep=lambda s: None)
        with self.assertRaises(landcover.LandcoverError):
            landcover.download_nlcd((0, 0, 300_000, 300_000), self.root / "c.tif", self.lines.append,
                                    fetch_bytes=lambda u: TIFF, sleep=lambda s: None)

    def test_job_uses_the_dems_box_then_the_drawn_area_then_a_buffer(self):
        urls = []

        def fetch(url):
            urls.append(url)
            return TIFF

        dam = {"id": "d1", "nid": "ND00199", "lat": 46.88, "lon": -97.36}
        r = qr.run_download_landcover(dam, {"extent": [-97.40, 46.85, -97.33, 46.90]}, str(self.root), self.lines.append,
                                      fetch_bytes=fetch, sleep=lambda s: None)
        self.assertTrue(r["ok"], self.lines)
        self.assertTrue(Path(r["landcover"]).is_file())
        self.assertEqual(Path(r["landcover"]).resolve().parent, (self.root / "landcover" / "ND00199").resolve())
        self.assertTrue(any("the DEM's area" in ln for ln in self.lines))
        # The same box again: reused, no second request.
        qr.run_download_landcover(dam, {"extent": [-97.40, 46.85, -97.33, 46.90]}, str(self.root), self.lines.append,
                                  fetch_bytes=fetch, sleep=lambda s: None)
        self.assertEqual(len(urls), 1)
        aoi = {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [[[-97.36, 46.88], [-97.30, 46.88],
                                                                                    [-97.30, 46.84], [-97.36, 46.88]]]}}
        qr.run_download_landcover({**dam, "geometry": {"aoi": aoi}}, {}, str(self.root), self.lines.append,
                                  fetch_bytes=fetch, sleep=lambda s: None)
        self.assertTrue(any("drawn downstream area" in ln for ln in self.lines))
        qr.run_download_landcover(dam, {"bufferMi": 2}, str(self.root), self.lines.append, fetch_bytes=fetch,
                                  sleep=lambda s: None)
        self.assertTrue(any("2 mi around the dam" in ln for ln in self.lines))
        r = qr.run_download_landcover({"id": "x"}, {}, str(self.root), self.lines.append, fetch_bytes=fetch)
        self.assertFalse(r["ok"])


class RunnerTests(nd.NdFloodBase):
    def landcover(self, use=True) -> dict:
        tif = self.root / "lc.tif"
        tif.write_bytes(TIFF)
        return {"landcover": {"path": str(tif), "use": use}}

    def test_cli_gets_manning_nlcd_only_when_on(self):
        cfg = nd.CliRouteTests.run_cli(self, {**nd.ABSARAKA, **self.landcover()})
        self.assertEqual(Path(cfg["manning"]["nlcd"]).name, "lc.tif")
        cfg = nd.CliRouteTests.run_cli(self, {**nd.ABSARAKA, **self.landcover(use=False)})
        self.assertNotIn("manning", cfg)

    def test_cli_warns_when_the_file_is_gone(self):
        cfg = nd.CliRouteTests.run_cli(self, {**nd.ABSARAKA, "landcover": {"path": "/nope/lc.tif", "use": True}})
        self.assertNotIn("manning", cfg)
        self.assertTrue(any("file is gone" in ln for ln in self.lines), self.lines)

    def test_rundam_gets_nlcd_raster_where_it_lists_it(self):
        fake = nd.FAKE_QGIS.replace('"DAM_LINES"],', '"DAM_LINES", "NLCD_RASTER"],')
        write_exe(self.qgis, fake)
        run = self.rundam({**nd.ABSARAKA, **self.landcover()})
        self.assertIn("--NLCD_RASTER=" + str((self.root / "lc.tif").resolve()), run)

    def test_rundam_without_the_parameter_warns(self):
        run = self.rundam({**nd.ABSARAKA, **self.landcover()})
        self.assertNotIn("NLCD_RASTER", run)
        self.assertTrue(any("has no NLCD_RASTER" in ln for ln in self.lines), self.lines)


class RainfallTests(unittest.TestCase):
    def test_parses_the_table(self):
        got = rainfall.parse(PFDS_OK)
        self.assertEqual(len(got["depthIn"]), 19)
        self.assertEqual(got["region"], "Midwestern States")
        self.assertEqual(got["volume"], "8")
        self.assertAlmostEqual(got["depthIn"][9][6], 0.3 + 9 * 0.5 + 0.6)

    def test_outside_atlas_14_and_bad_tables(self):
        with self.assertRaisesRegex(rainfall.RainfallError, "does not cover"):
            rainfall.parse(PFDS_NONE)
        with self.assertRaises(rainfall.RainfallError):
            rainfall.parse("result = 'values';\nquantiles = [['1']];\n")

    def test_at_point_caches_and_never_raises(self):
        with tempfile.TemporaryDirectory() as tmp:
            calls = []

            def fetch(url):
                calls.append(url)
                return PFDS_OK

            a = rainfall.at_point(46.88, -97.36, Path(tmp), fetch_text=fetch)
            b = rainfall.at_point("46.88", "-97.36", Path(tmp), fetch_text=fetch)
            self.assertTrue(a["ok"] and b["ok"] and b.get("cached"))
            self.assertEqual(len(calls), 1)
            self.assertIn("lat=46.8800", calls[0])

            def boom(url):
                raise OSError("offline")

            self.assertFalse(rainfall.at_point(40.0, -100.0, Path(tmp), fetch_text=boom)["ok"])
            self.assertFalse(rainfall.at_point(40.0, -100.0, Path(tmp), fetch_text=lambda u: PFDS_NONE)["ok"])
            self.assertFalse(rainfall.at_point("x", None)["ok"])


class EstimateTests(unittest.TestCase):
    def test_variant_keeps_settings_apart(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "job_times.json"
            fast10 = jobtimes.model_variant("fast", 10)
            shock4 = jobtimes.model_variant("shock", "4")
            self.assertEqual((fast10, shock4), ("fast-10m", "shock-4m"))
            jobtimes.record(path, "model-boann", "nd", "A", 120, variant=fast10)
            jobtimes.record(path, "model-boann", "nd", "B", 3600, variant=shock4)
            self.assertEqual(jobtimes.estimate(path, "model-boann", "nd", "C", fast10)["secs"], 120)
            self.assertEqual(jobtimes.estimate(path, "model-boann", "nd", "C", shock4)["secs"], 3600)
            other = jobtimes.estimate(path, "model-boann", "nd", "C", "fast-4m")
            self.assertTrue(other["otherSetting"])
            self.assertIn("other settings", other["basis"])
            self.assertIsNone(jobtimes.model_variant("", None))

    def test_estimate_reply(self):
        with tempfile.TemporaryDirectory() as tmp:
            settings = Path(tmp) / "settings.json"
            with mock.patch.object(m, "SETTINGS_FILE", settings):
                jobtimes.record(m.job_times_path(), "model-boann", "nd", "A", 90, variant="fast-10m")
                q = {"kind": ["model"], "model": ["boann"], "profile": ["nd"], "dam": ["X"], "solver": ["fast"],
                     "cell": ["10"]}
                got = m.estimate_reply(q)
                self.assertEqual(got["kind"], "model-boann")
                self.assertEqual(got["estimate"]["secs"], 90)
                self.assertIsNone(m.estimate_reply({**q, "profile": ["us"]})["estimate"])

    def test_job_variant(self):
        self.assertEqual(m.job_variant("model-boann", {"boannSolver": "shock", "lisflood": {"cellSizeM": 4}}),
                         "shock-4m")
        self.assertIsNone(m.job_variant("screen-boann", {}))


if __name__ == "__main__":
    unittest.main()
