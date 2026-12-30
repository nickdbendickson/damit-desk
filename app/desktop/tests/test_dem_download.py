"""Run setup's DEM download and DEM check (dem_fetch.py, qgis_run.run_download_dem, GET /api/dem/check; field test
2026-12-01: the 3DEP ImageServer returned intermittent 502s all day and downloaddem gave up after 3 tries, throwing
its finished tiles away). Fake HTTP (502s, then GeoTIFF tiles GDAL writes in memory); no network, no QGIS.

    python3 app/desktop/tests/test_dem_download.py
"""

from __future__ import annotations

import os
import sys
import tempfile
import unittest
import urllib.parse
from pathlib import Path
from unittest import mock

DESKTOP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(DESKTOP))

try:
    from osgeo import gdal, osr

except ImportError:  # pragma: no cover - the desk's QGIS Python has GDAL
    gdal = None

import damit_desktop.__main__ as m  # noqa: E402
import damit_desktop.qgis_run as qr  # noqa: E402
from damit_desktop import dem_fetch, localdem  # noqa: E402
from damit_desktop.layers import download_aoi  # noqa: E402
from damit_desktop.profile import profile_scope  # noqa: E402

if gdal is not None:
    qr._own_proj(osr)

#: ND00199-ish: a dam near Absaraka, ND.
DAM = {"id": "ND00199", "nid": "ND00199", "name": "Test dam", "lat": 46.85, "lon": -97.40}


def tile_tiff(url: str) -> bytes:
    """The GeoTIFF the ImageServer would send for an exportImage URL: its bbox and size, EPSG:5070, ground 300 m."""
    q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    a, b, c, d = (float(v) for v in q["bbox"][0].split(","))
    w, h = (int(v) for v in q["size"][0].split(","))
    name = f"/vsimem/tile_{abs(hash(url))}.tif"
    ds = gdal.GetDriverByName("GTiff").Create(name, w, h, 1, gdal.GDT_Float32)
    ds.SetGeoTransform((a, (c - a) / w, 0, d, 0, -(d - b) / h))
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(5070)
    ds.SetProjection(srs.ExportToWkt())
    ds.GetRasterBand(1).Fill(300.0)
    ds = None
    f = gdal.VSIFOpenL(name, "rb")
    gdal.VSIFSeekL(f, 0, 2)
    size = gdal.VSIFTellL(f)
    gdal.VSIFSeekL(f, 0, 0)
    data = gdal.VSIFReadL(1, size, f)
    gdal.VSIFCloseL(f)
    gdal.Unlink(name)
    return bytes(data)


class FlakyServer:
    """fetch_bytes: the first `fail` calls for each URL raise a 502, then the tile comes."""

    def __init__(self, fail: int = 2, dead: set[int] | None = None):
        self.fail = fail
        self.dead = dead or set()
        self.calls: dict[str, int] = {}
        self.order: list[str] = []

    def __call__(self, url: str) -> bytes:
        n = self.calls.get(url, 0)
        self.calls[url] = n + 1
        if url not in self.order:
            self.order.append(url)
        if self.order.index(url) in self.dead or n < self.fail:
            raise OSError("HTTP Error 502: Bad Gateway")
        return tile_tiff(url)


def make_raster(path: Path, value: float = 325.05, unit: str = "", nodata: float | None = None, epsg: int = 4326,
                origin=(-97.45, 46.90), size=(100, 100), cell=0.001) -> Path:
    ds = gdal.GetDriverByName("GTiff").Create(str(path), size[0], size[1], 1, gdal.GDT_Float32)
    ds.SetGeoTransform((origin[0], cell, 0, origin[1], 0, -cell))
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(epsg)
    ds.SetProjection(srs.ExportToWkt())
    band = ds.GetRasterBand(1)
    if nodata is not None:
        band.SetNoDataValue(nodata)
    band.Fill(value)
    if unit:
        band.SetUnitType(unit)
    ds = None
    return path


@unittest.skipIf(gdal is None, "GDAL is not available")
class TiledFetchTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.lines: list[str] = []
        self.log = self.lines.append

    def tearDown(self):
        self.tmp.cleanup()

    def test_502s_then_success_writes_one_metre_geotiff(self):
        server = FlakyServer(fail=2)
        # 30 km box at 10 m = 3,000 px a side = 3 x 3 tiles of 1,200 px.
        extent = (0.0, 0.0, 30_000.0, 30_000.0)
        out = self.root / "dem" / "x_5070.tif"
        result = dem_fetch.download_3dep(extent, 10.0, out, self.log, fetch_bytes=server, sleep=lambda s: None)
        self.assertTrue(result["ok"])
        self.assertEqual(result["units"], "meters")
        self.assertEqual(result["tiles"], 9)
        self.assertTrue(all(n == 3 for n in server.calls.values()), server.calls)
        ds = gdal.Open(str(out))
        self.assertEqual((ds.RasterXSize, ds.RasterYSize), (3000, 3000))
        self.assertEqual(ds.GetRasterBand(1).GetUnitType(), "metre")
        self.assertIn("5070", ds.GetProjection())
        self.assertTrue(any("try 2 failed: HTTP Error 502" in line for line in self.lines))
        self.assertTrue((out.parent / "x_5070_dem.txt").is_file())

    def test_a_tile_that_never_comes_keeps_the_finished_tiles_for_the_next_run(self):
        extent = (0.0, 0.0, 24_000.0, 12_000.0)  # 2 tiles
        out = self.root / "x_5070.tif"
        first = FlakyServer(fail=0, dead={1})
        with self.assertRaises(dem_fetch.DemFetchError) as ctx:
            dem_fetch.download_3dep(extent, 10.0, out, self.log, fetch_bytes=first, sleep=lambda s: None, tries=4)
        self.assertIn("failed 4 times", str(ctx.exception))
        self.assertIn("are kept", str(ctx.exception))
        kept = sorted((self.root / "x_5070_tiles").glob("*.tif"))
        self.assertEqual(len(kept), 1)
        self.assertFalse(out.exists())
        second = FlakyServer(fail=1)
        result = dem_fetch.download_3dep(extent, 10.0, out, self.log, fetch_bytes=second, sleep=lambda s: None)
        self.assertTrue(result["ok"])
        self.assertEqual(len(second.calls), 1, "the finished tile is not asked for again")
        self.assertTrue(any("kept from an earlier run" in line for line in self.lines))

    def test_backoff_grows_and_stops_at_a_minute(self):
        pauses: list[float] = []
        extent = (0.0, 0.0, 1_000.0, 1_000.0)
        with self.assertRaises(dem_fetch.DemFetchError):
            dem_fetch.download_3dep(extent, 10.0, self.root / "y.tif", self.log, fetch_bytes=FlakyServer(fail=99),
                                    sleep=pauses.append)
        self.assertEqual(len(pauses), dem_fetch.TRIES - 1)
        self.assertEqual(pauses[:3], [3, 6, 9])
        self.assertEqual(max(pauses), 60)

    def test_http_5xx_words(self):
        self.assertTrue(dem_fetch.is_http_5xx("urllib.error.HTTPError: HTTP Error 502: Bad Gateway"))
        self.assertTrue(dem_fetch.is_http_5xx("tile 3: 503 Service Unavailable"))
        self.assertFalse(dem_fetch.is_http_5xx("HTTP Error 404: Not Found"))

    def test_get_layers_uses_the_tiled_fetch(self):
        saved = []

        def fetch(url, dest):
            saved.append(url)
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(b"{}")

        work = self.root / "dl"
        result = download_aoi(work, DAM, self.log, fetch=fetch, fetch_bytes=FlakyServer(fail=1), sleep=lambda s: None)
        self.assertTrue(result["ok"])
        ds = gdal.Open(str(work / "dem.tif"))
        self.assertEqual(ds.GetRasterBand(1).GetUnitType(), "metre")
        self.assertTrue(any("/6/query" in u for u in saved))


@unittest.skipIf(gdal is None, "GDAL is not available")
class DownloadDemJobTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.work = self.root / "work"
        self.settings = self.root / "damit-desk-settings.json"
        self.lines: list[str] = []
        self.log = self.lines.append
        os.environ["DAMIT_WORK_ROOTS"] = str(self.root)

    def tearDown(self):
        os.environ.pop("DAMIT_WORK_ROOTS", None)
        self.tmp.cleanup()

    def run_job(self, options, profile="us", **kw):
        with profile_scope(profile), mock.patch.object(qr, "DESK_SETTINGS_FILE", self.settings):
            return qr.run_download_dem(DAM, options, str(self.work), self.log, sleep=lambda s: None, **kw)

    def test_desk_fetch_with_502s_writes_the_dem_and_makes_it_the_desks_terrain(self):
        result = self.run_job({"area": "buffer", "bufferMi": 2, "cell": 10, "use": True}, fetch_bytes=FlakyServer(fail=2))
        self.assertTrue(result["ok"], self.lines)
        dem = Path(result["dem"])
        self.assertTrue(dem.is_file())
        self.assertNotIn("2_terrain", dem.parts)
        self.assertEqual(dem.parent, (self.work / "dem" / "ND00199").resolve())
        self.assertEqual(result["units"], "meters")
        self.assertEqual(result["cell"], 10.0)
        w, s, e, n = result["extent"]
        self.assertTrue(w < DAM["lon"] < e and s < DAM["lat"] < n)
        self.assertEqual(localdem.read_dem_path(self.settings), result["dem"])
        # the same area again: reused, nothing fetched
        again = self.run_job({"area": "buffer", "bufferMi": 2, "cell": 10}, fetch_bytes=FlakyServer(fail=99))
        self.assertTrue(again["ok"])
        self.assertTrue(any("Reusing" in line for line in self.lines))

    def test_bearing_moves_the_box_downstream(self):
        x, y = dem_fetch.to_5070(DAM["lon"], DAM["lat"])
        centred = dem_fetch.point_box(x, y, 10)
        east = dem_fetch.point_box(x, y, 10, 90)
        self.assertAlmostEqual(east[2] - east[0], centred[2] - centred[0])
        self.assertGreater(east[0], centred[0])
        self.assertLess(east[0], x)  # the dam stays inside, near the upstream edge

    def test_nd_profile_prefers_downloaddem_and_falls_back_on_a_502(self):
        calls = []

        def fake_run(cmd, log, timeout=None, cancel=None, **kw):
            calls.append(cmd)
            log("urllib.error.HTTPError: HTTP Error 502: Bad Gateway")
            return 1, "HTTP Error 502: Bad Gateway\n"

        with mock.patch.object(qr, "find_qgis_process", return_value="qgis_process"), \
                mock.patch.object(qr, "algorithm_available", return_value=True), \
                mock.patch.object(qr, "_args", side_effect=lambda exe, alg, values, log: [f"--{k}={v}" for k, v in values.items() if v not in (None, "")]), \
                mock.patch.object(qr, "_run_logged", side_effect=fake_run):
            result = self.run_job({"area": "buffer", "bufferMi": 1, "cell": 10}, profile="nd", fetch_bytes=FlakyServer(fail=0))
        self.assertTrue(result["ok"], self.lines)
        self.assertEqual(calls[0][2], "nddam:downloaddem")
        args = " ".join(calls[0])
        self.assertIn("--SOURCE=0", args)
        self.assertIn("--CELL=10", args)
        self.assertNotIn("LIDAR_DOWNLOAD", args)
        self.assertIn("own download", result["via"])
        self.assertTrue(any("server error (HTTP 5xx" in line for line in self.lines))

    def test_nd_profile_1m_asks_downloaddem_for_lidar_tiles(self):
        calls = []
        out_vrt = self.root / "x_1m_lidar.vrt"
        make_raster(out_vrt.with_suffix(".tif"), unit="metre")

        def fake_run(cmd, log, timeout=None, cancel=None, **kw):
            calls.append(cmd)
            return 0, f"VRT: {out_vrt.with_suffix('.tif')}\n"

        with mock.patch.object(qr, "find_qgis_process", return_value="qgis_process"), \
                mock.patch.object(qr, "algorithm_available", return_value=True), \
                mock.patch.object(qr, "_args", side_effect=lambda exe, alg, values, log: [f"--{k}={v}" for k, v in values.items() if v not in (None, "")]), \
                mock.patch.object(qr, "_run_logged", side_effect=fake_run):
            result = self.run_job({"area": "buffer", "bufferMi": 1, "cell": 1}, profile="nd")
        self.assertTrue(result["ok"], self.lines)
        args = " ".join(calls[0])
        self.assertIn("--SOURCE=2", args)
        self.assertIn("--LIDAR_DOWNLOAD=true", args)
        self.assertNotIn("--CELL=", args)
        self.assertEqual(result["via"], "nddam:downloaddem")

    def test_nd_profile_without_downloaddem_uses_the_desk_fetch(self):
        with mock.patch.object(qr, "find_qgis_process", return_value="qgis_process"), \
                mock.patch.object(qr, "algorithm_available", return_value=False):
            result = self.run_job({"area": "auto", "cell": 10}, profile="nd", fetch_bytes=FlakyServer(fail=0))
        self.assertTrue(result["ok"], self.lines)
        self.assertTrue(any("not installed" in line for line in self.lines))
        self.assertTrue(any("No downstream area is drawn" in line for line in self.lines))

    def test_auto_area_covers_the_drawn_downstream_area(self):
        dam = dict(DAM, geometry={"aoi": {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [[
            [-97.40, 46.85], [-97.30, 46.85], [-97.30, 46.80], [-97.40, 46.80], [-97.40, 46.85]]]}}})
        area = qr.dem_area(dam, {"area": "auto"}, self.log)
        w, s, e, n = dem_fetch.lonlat_of_5070(area["extent"])
        self.assertLess(w, -97.40)
        self.assertGreater(e, -97.30)
        self.assertLess(s, 46.80)


@unittest.skipIf(gdal is None, "GDAL is not available")
class DemCheckTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_value_at_the_dam_with_a_unit_tag(self):
        tif = make_raster(self.root / "dem.tif", value=325.05, unit="metre")
        r = dem_fetch.dem_check(str(tif), DAM["lat"], DAM["lon"])
        self.assertTrue(r["ok"], r)
        self.assertEqual(r["units"], "meters")
        self.assertAlmostEqual(r["value_m"], 325.05, places=2)
        self.assertEqual(r["crs"], "EPSG:4326")
        self.assertEqual(len(r["extent_lonlat"]), 4)

    def test_units_heuristic_without_a_tag(self):
        tif = make_raster(self.root / "dem.tif", value=325.05)
        r = dem_fetch.dem_check(str(tif), DAM["lat"], DAM["lon"], crest_ft=1071)
        self.assertTrue(r["ok"])
        self.assertIsNone(r["units"])
        self.assertEqual(r["guess"], "meters")  # 325.05 m = 1066.4 ft, 4.6 ft under the crest
        feet = make_raster(self.root / "ft.tif", value=1066.4)
        self.assertEqual(dem_fetch.dem_check(str(feet), DAM["lat"], DAM["lon"], crest_ft=1071)["guess"], "feet")
        self.assertIsNone(dem_fetch.units_guess(500, 1071))
        self.assertIsNone(dem_fetch.units_guess(325, None))

    def test_vrt_with_a_missing_source_says_plug_in_the_drive(self):
        tile = make_raster(self.root / "tile.tif")
        vrt = self.root / "mosaic.vrt"
        gdal.BuildVRT(str(vrt), [str(tile)])
        tile.unlink()
        r = dem_fetch.dem_check(str(vrt), DAM["lat"], DAM["lon"])
        self.assertFalse(r["ok"])
        self.assertIn("a source file is missing", r["problem"])
        self.assertIn("tile.tif", r["problem"])
        self.assertIn("plug in the drive", r["problem"])

    def test_all_nodata_clip(self):
        tif = make_raster(self.root / "empty.tif", value=-9999, nodata=-9999)
        r = dem_fetch.dem_check(str(tif), DAM["lat"], DAM["lon"])
        self.assertFalse(r["ok"])
        self.assertIn("every cell is no-data", r["problem"])

    def test_dam_outside_and_screening_clip(self):
        tif = make_raster(self.root / "dem.tif")
        self.assertIn("outside this DEM", dem_fetch.dem_check(str(tif), 40.0, -100.0)["problem"])
        clip = self.root / "work" / "2_terrain" / "clip.tif"
        clip.parent.mkdir(parents=True)
        make_raster(clip)
        r = dem_fetch.dem_check(str(clip), DAM["lat"], DAM["lon"])
        self.assertFalse(r["ok"])
        self.assertIn("2_terrain", r["problem"])

    def test_endpoint_reads_only_the_desks_folders(self):
        tif = make_raster(self.root / "dem.tif", unit="metre")
        q = {"path": [str(tif)], "lat": [str(DAM["lat"])], "lon": [str(DAM["lon"])]}
        with mock.patch.object(m, "SETTINGS_FILE", None), mock.patch.dict(os.environ, {"DAMIT_DEM_ROOTS": ""}):
            refused = m.dem_check_reply(q)
        self.assertFalse(refused["ok"])
        self.assertIn("its own folders", refused["problem"])
        with mock.patch.object(m, "SETTINGS_FILE", None), mock.patch.dict(os.environ, {"DAMIT_DEM_ROOTS": str(self.root)}):
            r = m.dem_check_reply(q)
        self.assertTrue(r["ok"], r)

    def test_work_check(self):
        os.environ["DAMIT_WORK_ROOTS"] = str(self.root)
        try:
            ok = qr.work_check(str(self.root / "w"))
            self.assertTrue(ok["writable"], ok)
            spaced = qr.work_check(str(self.root / "a folder"))
            if os.name == "nt":
                self.assertTrue(any("spaces" in w for w in spaced["warnings"]))
            self.assertIn("must be inside", qr.work_check(str(Path(self.root.anchor) / "elsewhere-xyz"))["problem"])
        finally:
            os.environ.pop("DAMIT_WORK_ROOTS", None)


class NoGdalHereTest(unittest.TestCase):
    """The Mac app's own Python has no GDAL: the installed QGIS's does the work (PierreD, 2026-12-30: Download DEM
    stopped with "No module named 'osgeo'")."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.work = Path(self.tmp.name)
        self.lines: list[str] = []
        for p in (mock.patch.object(dem_fetch, "has_gdal", return_value=False), mock.patch.object(dem_fetch, "_FOUND", [])):
            p.start()
            self.addCleanup(p.stop)

    def job(self, fetch):
        return qr.run_download_dem(DAM, {"area": "buffer", "bufferMi": 2, "cell": 10, "deskOnly": True}, str(self.work),
                                   self.lines.append, fetch_bytes=fetch, sleep=lambda s: None)

    @unittest.skipIf(gdal is None, "needs GDAL in this Python to play the QGIS one")
    def test_download_and_check_run_in_the_qgis_python(self):
        with mock.patch.object(qr, "pythons_with_gdal", return_value=["/no/such/python3", sys.executable]):
            result = self.job(tile_tiff)
            self.assertTrue(result["ok"], self.lines)
            self.assertEqual(dem_fetch.gdal_python()[0], sys.executable)
            w, s, e, n = result["extent"]
            self.assertTrue(w < DAM["lon"] < e and s < DAM["lat"] < n)
            check = dem_fetch.dem_check(result["dem"], DAM["lat"], DAM["lon"])
            self.assertTrue(check["ok"], check)
            self.assertEqual((check["value_m"], check["units"], check["crs"]), (300.0, "meters", "EPSG:5070"))
            self.assertEqual(qr.dem_epsg(result["dem"]), "EPSG:5070")
            (x, y), epsg = qr.lonlat_to_dem(result["dem"], DAM["lon"], DAM["lat"])
            self.assertEqual(epsg, "EPSG:5070")
            px, py = dem_fetch.to_5070(DAM["lon"], DAM["lat"])
            self.assertAlmostEqual(x, px, delta=0.01)
            self.assertAlmostEqual(y, py, delta=0.01)
            broken = self.work / "broken.tif"
            broken.write_text("not a raster")
            self.assertIn("could not", dem_fetch.dem_check(str(broken), 46.85, -97.4)["problem"])

    def test_without_any_gdal_it_says_so_before_the_first_tile(self):
        asked = []
        with mock.patch.object(qr, "pythons_with_gdal", return_value=[]):
            result = self.job(lambda url: asked.append(url))
            self.assertFalse(result["ok"])
            self.assertEqual(asked, [])
            self.assertIn("GDAL that comes with QGIS", self.lines[-1])
            tif = self.work / "x.tif"
            tif.write_bytes(b"II*")
            self.assertIn("GDAL that comes with QGIS", dem_fetch.dem_check(str(tif))["problem"])
            self.assertIsNone(qr.dem_epsg(str(tif)))

    def test_the_app_carries_the_file_the_other_python_runs(self):
        self.assertIn('("damit_desktop/dem_fetch.py", "damit_desktop")', (DESKTOP / "damit_desk.spec").read_text(encoding="utf-8"))

    def test_it_looks_in_the_conda_envs_with_qgis_in_them(self):
        bin_dir = self.work / "miniconda3" / "envs" / "ndqgis" / "bin"
        bin_dir.mkdir(parents=True)
        for name in ("qgis_process", "python3"):
            (bin_dir / name).write_text("")
        if sys.platform == "win32":
            self.skipTest("bin/python3 is not a Windows env's")
        with mock.patch.object(Path, "home", return_value=self.work):
            self.assertIn(str(bin_dir / "python3"), qr.pythons_with_gdal())


if __name__ == "__main__":
    unittest.main()
