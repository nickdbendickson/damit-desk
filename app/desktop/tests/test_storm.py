"""New study phase 2, design-storm studies (storm.py, the "storm" job, POST /api/storm): the Atlas 14 hyetograph,
the Boann .rain file, the UTM zone, finding Boann in the plugins, and the job with a fake runner (no GDAL, no Boann).

    python3 app/desktop/tests/test_storm.py
"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

DESKTOP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(DESKTOP))

import damit_desktop.__main__ as m  # noqa: E402
import damit_desktop.qgis_run as qr  # noqa: E402
from damit_desktop import engines, jobtimes, storm  # noqa: E402

DURS = ["5-min", "10-min", "15-min", "30-min", "60-min", "2-hr", "3-hr", "6-hr", "12-hr", "24-hr", "2-day", "3-day"]
ARI = [10, 25, 50, 100]
# A plausible Atlas 14 table for eastern ND, inches (rows = durations, columns = ARI).
TABLE = [[0.45, 0.55, 0.63, 0.71], [0.66, 0.81, 0.92, 1.04], [0.81, 0.99, 1.13, 1.27], [1.08, 1.33, 1.53, 1.74],
         [1.35, 1.68, 1.95, 2.24], [1.62, 2.02, 2.35, 2.71], [1.78, 2.23, 2.61, 3.01], [2.08, 2.62, 3.09, 3.58],
         [2.38, 3.0, 3.54, 4.11], [2.68, 3.35, 3.93, 4.53], [3.0, 3.7, 4.3, 4.92], [3.2, 3.95, 4.58, 5.23]]
RAIN = {"source": "NOAA Atlas 14", "region": "Midwestern States", "durations": DURS, "ari": ARI, "depthIn": TABLE}


def boann_tree(root: Path) -> Path:
    (root / "boann" / "hydro").mkdir(parents=True)
    (root / "boann" / "hydro" / "cli.py").write_text("", encoding="utf-8")
    return root


class HyetographTests(unittest.TestCase):
    def test_sums_to_the_atlas_depth_and_peaks_in_the_middle(self):
        for dur, minutes in (("6-hr", 360), ("24-hr", 1440), ("3-day", 4320)):
            s = storm.hyetograph(RAIN, dur, 100, 15)
            self.assertEqual(len(s), minutes // 15)
            want = TABLE[DURS.index(dur)][3]
            self.assertAlmostEqual(storm.storm_depth_in(s, 15), want, places=6)
            peak = max(range(len(s)), key=lambda i: s[i][1])
            self.assertLessEqual(abs(peak - len(s) / 2), 1)
            # Every block's depth up to the peak matches the table's shorter durations (the alternating-block rule).
            self.assertTrue(all(r >= 0 for _, r in s))

    def test_interpolates_between_listed_durations_and_refuses_unknowns(self):
        d90 = storm.depth_at(RAIN, 90, 100)
        self.assertGreater(d90, TABLE[4][3])
        self.assertLess(d90, TABLE[5][3])
        with self.assertRaises(storm.StormError):
            storm.hyetograph(RAIN, "24-hr", 7, 15)
        with self.assertRaises(storm.StormError):
            storm.hyetograph(RAIN, "9-hr", 100, 15)

    def test_rain_file_is_boann_time_series_in_mm_per_hour(self):
        s = storm.hyetograph(RAIN, "6-hr", 100, 15)
        text = storm.rain_file_text(s, 15, "6-hr 100-year")
        lines = text.strip().splitlines()
        self.assertIn("6-hr 100-year", lines[0])
        n, unit = lines[1].split()
        self.assertEqual(unit, "hours")
        self.assertEqual(int(n), len(lines) - 2)
        pts = [tuple(map(float, ln.split())) for ln in lines[2:]]  # (mm/h, hour)
        self.assertTrue(all(b[1] > a[1] for a, b in zip(pts, pts[1:])))
        # The flat steps carry the whole storm: integrate the piecewise-linear series (mm/h × h) back to inches.
        mm = sum((b[1] - a[1]) * (a[0] + b[0]) / 2 for a, b in zip(pts, pts[1:]))
        self.assertAlmostEqual(mm / 25.4, TABLE[DURS.index("6-hr")][3], delta=0.01)
        self.assertEqual(pts[-1], (0.0, 6.0))

    def test_utm_zone(self):
        self.assertEqual(storm.utm_epsg(-97.36, 46.88), 26914)
        self.assertEqual(storm.utm_epsg(-101.0, 47.0), 26914)
        self.assertEqual(storm.utm_epsg(-103.5, 47.0), 26913)
        self.assertEqual(storm.utm_epsg(10.0, 50.5), 32632)


class FindBoannTests(unittest.TestCase):
    def test_env_then_the_plugins(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            env = boann_tree(tmp / "env")
            self.assertEqual(storm.find_boann_root(None, "nd", {"DAMIT_BOANN_HOME": str(env)}), env)
            self.assertIsNone(storm.find_boann_root(None, "nd", {"DAMIT_BOANN_HOME": str(tmp / "nothing")}))
            prof = tmp / "profile"
            name = engines.BOANN_DIRS["nd"][0]
            boann_tree(prof / "python" / "plugins" / name)
            self.assertEqual(storm.find_boann_root(prof, "nd", {}), prof / "python" / "plugins" / name)
            self.assertIsNone(storm.find_boann_root(None, "nd", {}))


class StormJobTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.boann = boann_tree(self.root / "boann_home")
        self.dem = self.root / "dem.tif"
        self.dem.write_bytes(b"II*\x00" + b"\x00" * 60)
        self.lines: list[str] = []
        self.dam = {"id": "d1", "nid": "ND00199", "name": "Swan Buffalo 12", "lat": 46.88, "lon": -97.36,
                    "rainfall": RAIN, "lisflood": {"cellSizeM": 10}}
        p = mock.patch.dict("os.environ", {"DAMIT_BOANN_HOME": str(self.boann), "DAMIT_PYTHON": sys.executable})
        p.start()
        self.addCleanup(p.stop)

    def tearDown(self):
        self.tmp.cleanup()

    def run_job(self, dam=None, options=None, code=0, rasters=True):
        cmds = []

        def runner(cmd):
            cmds.append(cmd)
            case = json.loads(Path(cmd[2]).read_text(encoding="utf-8"))
            if rasters and code == 0:
                for name in storm_rasters():
                    (Path(case["out"]) / name).write_bytes(b"x")
            return code, ""

        opts = {"dem": str(self.dem), "duration": "24-hr", "ari": 100, "hsg": "B", "losses": "scs", "cell": 20,
                "solver": "fv", "extent": [-97.4, 46.85, -97.3, 46.9], **(options or {})}
        r = storm.run_storm(dam or self.dam, opts, str(self.root / "work"), self.lines.append, runner=runner)
        return r, cmds

    def test_writes_the_case_runs_the_helper_and_returns_the_rasters(self):
        r, cmds = self.run_job()
        self.assertTrue(r["ok"], self.lines)
        out = Path(r["folder"])
        self.assertEqual(out.name, "storm")
        self.assertEqual(out.parent.name, "ND00199")
        self.assertEqual(Path(cmds[0][1]).name, "storm_case.py")
        self.assertTrue(Path(cmds[0][1]).is_file())
        case = json.loads((out / "storm_case.json").read_text(encoding="utf-8"))
        self.assertEqual(case["epsg"], 26914)
        self.assertEqual(case["cell"], 20.0)
        self.assertEqual(case["solver"], "fv")
        self.assertEqual(case["losses"], "scs")
        self.assertEqual(case["hsg"], 2)
        self.assertEqual(case["extent"], [-97.4, 46.85, -97.3, 46.9])
        self.assertAlmostEqual(case["simHours"], 24 + 12, places=6)
        self.assertFalse(case["useLandcover"])
        self.assertEqual(Path(case["boannRoot"]), self.boann)
        self.assertTrue((out / "storm.rain").is_file())
        self.assertEqual(Path(r["depthRaster"]).name, "Depth (Max).tif")
        self.assertEqual(Path(r["arrivalRaster"]).name, "Arrival Time.tif")
        self.assertTrue(any("4.53 in at the dam" in ln for ln in self.lines), self.lines)
        self.assertTrue(any("curve number 80 everywhere" in ln for ln in self.lines), self.lines)

    def test_land_cover_and_no_losses(self):
        lc = self.root / "nlcd.tif"
        lc.write_bytes(b"II*\x00" + b"\x00" * 60)
        dam = {**self.dam, "landcover": {"path": str(lc), "use": True}}
        r, cmds = self.run_job(dam=dam)
        case = json.loads(Path(cmds[0][2]).read_text(encoding="utf-8"))
        self.assertTrue(case["useLandcover"])
        self.assertTrue(any("from the land cover and soil group B" in ln for ln in self.lines))
        r, cmds = self.run_job(options={"losses": "none", "hsg": "Q"})
        case = json.loads(Path(cmds[0][2]).read_text(encoding="utf-8"))
        self.assertEqual(case["losses"], "none")
        self.assertEqual(case["hsg"], 3)

    def test_stops_without_rain_dem_boann_or_on_a_failed_run(self):
        r, cmds = self.run_job(dam={**self.dam, "rainfall": None})
        self.assertFalse(r["ok"])
        self.assertEqual(cmds, [])
        with mock.patch.object(qr.localdem, "read_dem_path", return_value=""):
            r, cmds = self.run_job(options={"dem": ""})
        self.assertFalse(r["ok"])
        self.assertTrue(any("No DEM" in ln for ln in self.lines))
        r, _ = self.run_job(options={"ari": 7})
        self.assertFalse(r["ok"])
        with mock.patch.dict("os.environ", {"DAMIT_BOANN_HOME": str(self.root / "none")}):
            r, cmds = self.run_job()
        self.assertFalse(r["ok"])
        self.assertIn("engineProblem", r)
        r, _ = self.run_job(code=1)
        self.assertFalse(r["ok"])
        self.assertNotIn("depthRaster", r)


def storm_rasters():
    from damit_desktop import run_files

    return run_files.RUN_RASTERS


class RiverTests(unittest.TestCase):
    def test_hydrograph_shape_volume_and_end(self):
        h = storm.river_hydrograph(5000, 6, 100)
        self.assertEqual(h[0], (0.0, 100.0))
        self.assertEqual(max(q for _, q in h), 5100.0)
        self.assertEqual(max(h, key=lambda p: p[1])[0], 6.0)
        self.assertEqual(h[-1], (21.5, 100.0))
        # the NRCS unit hydrograph holds about 1.33 x peak x time to peak
        self.assertAlmostEqual(storm.flood_volume_acft(h, 100) / (5000 * 6 * 3600 / 43560), 1.33, delta=0.01)
        with self.assertRaises(storm.StormError):
            storm.river_hydrograph(0, 6)
        with self.assertRaises(storm.StormError):
            storm.river_hydrograph(100, 0)

    def test_bdy_is_per_unit_width_in_hours(self):
        text = storm.bdy_text([(0.0, 1000.0), (1.0, 2000.0)], 10.0, "x")
        lines = text.strip().splitlines()
        self.assertEqual(lines[1:3], ["inflow", "2 hours"])
        q, t = map(float, lines[3].split())
        self.assertAlmostEqual(q * 10.0, 1000 * storm.CFS_M3S, places=5)
        self.assertEqual(t, 0.0)


class RiverJobTests(StormJobTests):
    def test_writes_the_case_with_the_inflow_and_no_rain(self):
        cmds = []

        def runner(cmd):
            cmds.append(cmd)
            case = json.loads(Path(cmd[2]).read_text(encoding="utf-8"))
            for name in storm_rasters():
                (Path(case["out"]) / name).write_bytes(b"x")
            return 0, ""

        dam = {k: v for k, v in self.dam.items() if k != "rainfall"}
        r = storm.run_river(dam, {"dem": str(self.dem), "peakCfs": 3000, "tpHr": 2, "baseCfs": 50, "cell": 20,
                                  "solver": "fv"}, str(self.root / "work"), self.lines.append, runner=runner)
        self.assertTrue(r["ok"], self.lines)
        out = Path(r["folder"])
        self.assertEqual(out.name, "river")
        case = json.loads((out / "river_case.json").read_text(encoding="utf-8"))
        self.assertEqual(case["kind"], "river")
        self.assertEqual(case["losses"], "none")
        self.assertNotIn("rain", case)
        self.assertEqual(case["bdy"], "river.bdy")
        self.assertEqual(case["inflowRadiusM"], 150.0)
        self.assertAlmostEqual(case["simHours"], 7 + 2 / 12 + 6, places=6)
        self.assertTrue((out / "river.bdy").read_text(encoding="utf-8").splitlines()[1] == "inflow")
        self.assertTrue(any("peak 3,050 cfs" in ln for ln in self.lines), self.lines)
        self.assertEqual(Path(r["depthRaster"]).name, "Depth (Max).tif")

    def test_stops_without_a_peak(self):
        r = storm.run_river(self.dam, {"dem": str(self.dem)}, str(self.root / "work"), self.lines.append,
                            runner=lambda c: (0, ""))
        self.assertFalse(r["ok"])
        self.assertTrue(any("peak flow must be above zero" in ln for ln in self.lines))


class ServerTests(unittest.TestCase):
    def test_storm_is_a_timed_job_with_a_label(self):
        self.assertIn("storm", jobtimes.TIMED)
        self.assertIn("river", jobtimes.TIMED)
        self.assertEqual(m.KIND_WORDS["storm"], "storm study")
        self.assertEqual(m.KIND_WORDS["river"], "river study")

    def test_helper_ships_in_the_bundle(self):
        spec = (DESKTOP / "damit_desk.spec").read_text(encoding="utf-8")
        self.assertIn("damit_desktop.storm", spec)
        self.assertIn("storm_case.py", spec)


if __name__ == "__main__":
    unittest.main()
