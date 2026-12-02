"""What the 2026-11-30 / 12-01 field tests (ND00199, Absaraka; a Mac and this PC) found the desk did not pass the
DamSafety plugins, though it knew it:

* the drawn dam line and the dam point: DAM_LINES, a crest DAM_POINT (breach point, else the line's middle, else
  lon/lat; Point X / Point Y in the DEM's CRS when the runner CLI is not used), DAM_NAME, and dam.json's location;
* the datum: a top of dam with no stated datum sends no ELEV_DATUM and warns (job log and the result's `warnings`)
  that the Runner will take it as NGVD29; dam.json does not claim NAVD88 for it;
* dam.json in the ND profile is a record DamSafety Core's dam_record.load accepts (its checks are ported below as
  a fixture; QGIS is not imported) and the Runner's damjson reads the location, height, storage, name and NID ID;
* the runner CLI comes only from the QGIS profile qgis_process's launcher sets, and every qgis_process / CLI child
  gets that QGIS_CUSTOM_CONFIG_PATH;
* the runner CLI's config carries what rundam gets: the surface area, the simulated time, the dam line
  (layers.dam_lines), the checked LISFLOOD-FP and ANUGA, and a warning for the longest duration it cannot take.

Runs against a fake qgis_process and runner CLI; nothing real is started.

    python3 app/desktop/tests/test_field_test_handoff.py
"""

from __future__ import annotations

import collections
import json
import math
import os
import sys
import unittest
from pathlib import Path
from unittest import mock

DESKTOP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(DESKTOP))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import damit_desktop.qgis_run as qr  # noqa: E402
from damit_desktop.handoff import ND_FORMAT, line_midpoint, write_dam_folder  # noqa: E402
from damit_desktop.profile import profile_scope  # noqa: E402
from fakeproc import write_exe  # noqa: E402
from fakeproc import setup_fake_engines as setUpModule, teardown_fake_engines as tearDownModule  # noqa: E402,F401
from test_nd_flood_handoff import ABSARAKA, BREACH, FAKE_CLI, FAKE_QGIS, LINE, NdFloodBase  # noqa: E402
from test_nd_profile import ANALYSIS  # noqa: E402

try:
    from osgeo import gdal, osr
except ImportError:  # the desk's QGIS Python has GDAL; a bare Python skips the CRS tests
    gdal = osr = None

UNSTATED = {**ABSARAKA, "statedDatum": ""}


# ------------------------------------------------------------------------------------------------------------------
# DamSafety Core 1.x damsuite/dam_record.py: the checks load() applies to a dam.json (_from_dict, FORMAT, FIELDS and
# _coerce), and DamSafety Runner core/damjson.py's point_from_record / fill. Ported, not imported: the plugins need
# QGIS's Python. Keep in step with C:/ds/s/qgis_profile/profiles/damsafety/python/plugins/DamSafety_Core.
# ------------------------------------------------------------------------------------------------------------------
DR_FORMAT = "nd_dam_suite/dam_record"
DR_FORMAT_VERSION = 1
DR_FIELDS = collections.OrderedDict([
    ("dam_id", str), ("name", str), ("nid_id", str), ("dwr_structure_id", str), ("county", str),
    ("lon", float), ("lat", float), ("x", float), ("y", float), ("crs", str),
    ("height_ft", float), ("storage_acft", float), ("surface_area_ac", float), ("top_of_dam_ft", float),
    ("normal_pool_ft", float), ("dam_length_ft", float), ("top_of_dam_datum", str),
    ("existing_hazard_class", str),
])
#: What the Runner fills from dam.json (damjson.PARAM_FIELDS) and Hazard reads (pipeline._read_dam_record).
DR_RUNNER_READS = ("height_ft", "storage_acft", "surface_area_ac", "top_of_dam_ft", "name", "nid_id")


def dam_record_problem(data, path="dam.json") -> str | None:
    """None when DamSafety's dam_record.load would accept `data`, else its ValueError text (_from_dict)."""
    if not isinstance(data, dict):
        return f"{path} is not a JSON object"
    if data.get("format") != DR_FORMAT:
        return f"{path} is not a dam record (format {data.get('format')!r}, expected {DR_FORMAT!r})"
    fv = data.get("format_version")
    if not isinstance(fv, int) or isinstance(fv, bool) or fv < 1:
        return f"{path}: bad format_version {fv!r}"
    if fv > DR_FORMAT_VERSION:
        return f"{path} was written in dam record format {fv} by a newer tool"
    for key, kind in (("fields", dict), ("sources", dict), ("status", list), ("conflicts", list)):
        if not isinstance(data.get(key, kind()), kind):
            return f"{path}: '{key}' is not a JSON {'object' if kind is dict else 'list'}"
    for i, e in enumerate(data.get("status", [])):
        if not isinstance(e, dict) or not isinstance(e.get("step"), str):
            return f"{path}: status entry {i + 1} is not a status object with a 'step'"
        if e.get("result") is not None and not isinstance(e.get("result"), dict):
            return f"{path}: the result of status entry {i + 1} is not a JSON object"
        if e.get("when") is not None and not isinstance(e.get("when"), str):
            return f"{path}: status entry {i + 1} has a non-text 'when'"
    for name, src in data.get("sources", {}).items():
        if not isinstance(src, dict):
            return f"{path}: the source of field '{name}' is not a JSON object"
    for i, c in enumerate(data.get("conflicts", [])):
        if not isinstance(c, dict):
            return f"{path}: conflict entry {i + 1} is not a JSON object"
    # Known fields must hold their type (DamRecord._coerce): a later set() of the same field compares against them.
    for name, kind in DR_FIELDS.items():
        v = data["fields"].get(name)
        if v is None:
            continue
        if kind is float and (isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v)):
            return f"{path}: {name}: {v!r} is not a number"
        if kind is str and not isinstance(v, str):
            return f"{path}: {name}: {v!r} is not text"
    return None


def runner_point(fields: dict):
    """DamSafety Runner damjson.point_from_record: ("xy", x, y, crs) / ("lonlat", lon, lat, "EPSG:4326") / None."""
    x, y, crs = fields.get("x"), fields.get("y"), fields.get("crs")
    if isinstance(x, (int, float)) and isinstance(y, (int, float)) and crs:
        return ("xy", float(x), float(y), str(crs))
    lon, lat = fields.get("lon"), fields.get("lat")
    if isinstance(lon, (int, float)) and isinstance(lat, (int, float)) and -180 <= lon <= 180 and -90 <= lat <= 90:
        return ("lonlat", float(lon), float(lat), "EPSG:4326")
    return None


def make_dem(path: Path, epsg: int = 26914, x0: float = 620000.0, y0: float = 5207000.0) -> Path:
    """A small real GeoTIFF in a projected CRS (UTM 14N: Absaraka), for the CRS tests."""
    import warnings

    qr._own_proj(osr)      # this Python's proj.db, whatever PROJ_LIB names (as the desk does)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", FutureWarning)   # GDAL's note on UseExceptions(); not this test's business
        ds = gdal.GetDriverByName("GTiff").Create(str(path), 50, 50, 1, gdal.GDT_Float32)
    ds.SetGeoTransform((x0, 100.0, 0.0, y0, 0.0, -100.0))
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(epsg)
    ds.SetProjection(srs.ExportToWkt())
    ds.GetRasterBand(1).Fill(300.0)
    ds = None
    return path


class DamPointAndLineTests(NdFloodBase):
    def test_the_name_and_the_dam_line_are_sent(self):
        run = self.rundam({**ABSARAKA, "geometry": {"damLine": LINE}})
        self.assertIn("--DAM_NAME=Absaraka", run)
        self.assertIn("--DAM_LINES=", run)
        self.assertIn("dam_line.geojson", run)

    def test_without_a_breach_point_the_middle_of_the_dam_line_is_the_dam_point(self):
        far = {**ABSARAKA, "lon": -97.3, "lat": 46.9, "geometry": {"damLine": LINE}}
        run = self.rundam(far)
        self.assertIn("--DAM_POINT=-97.4000000,46.9900000 [EPSG:4326]", run)

    def test_the_breach_point_still_wins(self):
        run = self.rundam({**ABSARAKA, "geometry": {"breachPoint": BREACH, "damLine": LINE}})
        self.assertIn("--DAM_POINT=-97.4005000,46.9901000 [EPSG:4326]", run)

    def test_line_midpoint_is_halfway_along_the_line(self):
        self.assertEqual(line_midpoint([[0.0, 0.0], [2.0, 0.0]]), (1.0, 0.0))
        mid = line_midpoint([[0.0, 0.0], [1.0, 0.0], [1.0, 3.0]])   # 4 long: halfway is 1 up the second leg
        self.assertAlmostEqual(mid[0], 1.0, places=3)
        self.assertAlmostEqual(mid[1], 1.0, places=2)
        self.assertIsNone(line_midpoint(None))

    def test_a_typed_point_goes_as_dam_point_when_the_cli_is_not_used(self):
        dam = {**ABSARAKA, "lisflood": {"pointX": 622352.12, "pointY": 5204572.24}}
        run = self.rundam(dam)
        # The fake DEM has no CRS GDAL can read, so the point goes untagged: Processing takes it in the DEM's CRS.
        self.assertIn("--DAM_POINT=622352.12,5204572.24 ", run + " ")
        text = "\n".join(self.lines)
        self.assertIn("sets no QGIS_CUSTOM_CONFIG_PATH", text)
        self.assertIn("runs through ndbreach:rundam instead", text)

    @unittest.skipIf(gdal is None, "GDAL's Python bindings are not installed")
    def test_a_typed_point_is_tagged_with_the_dems_crs(self):
        self.dem = make_dem(self.root / "dem_26914.tif")
        dam = {**ABSARAKA, "lisflood": {"pointX": 622352.12, "pointY": 5204572.24}}
        run = self.rundam(dam)
        self.assertIn("--DAM_POINT=622352.12,5204572.24 [EPSG:26914]", run)


class DatumTests(NdFloodBase):
    def run_unstated(self, shift=1.09):
        with mock.patch.object(qr, "vertcon_shift_ft", return_value=shift), profile_scope("nd"):
            result = qr.run_model({**UNSTATED, "demPath": str(self.dem)}, ANALYSIS, str(self.root / "work"), self.log)
        self.assertTrue(result["ok"], self.lines)
        return result

    def test_an_unstated_datum_is_not_sent_and_warns(self):
        result = self.run_unstated()
        run = self.runs()[0]
        self.assertNotIn("--ELEV_DATUM=", run)
        self.assertIn("--TOP_FT=1000.0", run)
        self.assertEqual(len(result["warnings"]), 1, result)
        warning = result["warnings"][0]
        self.assertIn("datum is not stated; the Runner will assume NGVD29 and add the VERTCON shift (~+1.1 ft here)",
                      warning)
        self.assertIn("Set the datum on the Record step.", warning)
        self.assertTrue(any(ln.startswith("WARNING: ") and "not stated" in ln for ln in self.lines), self.lines)

    def test_without_a_shift_the_warning_says_about_a_foot(self):
        result = self.run_unstated(shift=None)
        self.assertIn("about +1 ft in North Dakota", result["warnings"][0])

    def test_a_stated_datum_warns_nothing(self):
        with profile_scope("nd"):
            result = qr.run_model({**ABSARAKA, "demPath": str(self.dem)}, ANALYSIS, str(self.root / "work"), self.log)
        self.assertEqual(result["warnings"], [])
        self.assertIn("--ELEV_DATUM=1", self.runs()[0])

    def test_no_top_of_dam_warns_nothing(self):
        with profile_scope("nd"):
            result = qr.run_model({**UNSTATED, "demPath": str(self.dem)}, {**ANALYSIS, "datum": {}},
                                  str(self.root / "work"), self.log)
        self.assertEqual(result["warnings"], [])

    def test_dam_json_does_not_claim_a_datum_that_was_not_stated(self):
        with profile_scope("nd"):
            folder, _notes = write_dam_folder(self.root / "work", UNSTATED, ANALYSIS)
        fields = json.loads((folder / "dam.json").read_text(encoding="utf-8"))["fields"]
        self.assertEqual(fields["top_of_dam_ft"], 1000.0)
        self.assertNotIn("top_of_dam_datum", fields)

    def test_a_blank_datum_local_crest_tied_to_the_dem_is_navd88(self):
        tied = {**ANALYSIS, "datum": {"crestNavdFt": 1550.0, "offsetFt": 1450.0, "warnings": []}}
        with profile_scope("nd"):
            folder, _notes = write_dam_folder(self.root / "work", {**UNSTATED, "crestFt": 100}, tied)
        fields = json.loads((folder / "dam.json").read_text(encoding="utf-8"))["fields"]
        self.assertEqual(fields["top_of_dam_datum"], "NAVD88 ft")


class NdDamRecordTests(NdFloodBase):
    def write(self, dam=ABSARAKA, analysis=ANALYSIS) -> dict:
        with profile_scope("nd"):
            folder, _notes = write_dam_folder(self.root / "work", dam, analysis)
        return json.loads((folder / "dam.json").read_text(encoding="utf-8"))

    def test_the_nd_record_is_one_damsafety_core_loads(self):
        record = self.write({**ABSARAKA, "surfaceAreaAc": 120.0, "geometry": {"damLine": LINE}})
        self.assertIsNone(dam_record_problem(record))
        self.assertEqual(record["format"], ND_FORMAT)

    def test_the_runner_finds_its_values_and_the_dam_point_in_it(self):
        fields = self.write({**ABSARAKA, "surfaceAreaAc": 120.0})["fields"]
        self.assertEqual(runner_point(fields), ("lonlat", -97.4, 46.99, "EPSG:4326"))
        for name in DR_RUNNER_READS:
            self.assertIn(name, fields)
        self.assertEqual((fields["name"], fields["nid_id"], fields["dam_id"]), ("Absaraka", "ND00199", "ND00199"))

    def test_the_dam_lines_middle_is_the_location_without_a_breach_point(self):
        fields = self.write({**ABSARAKA, "lon": -97.3, "lat": 46.9, "geometry": {"damLine": LINE}})["fields"]
        self.assertAlmostEqual(fields["lon"], -97.4, places=6)
        self.assertAlmostEqual(fields["lat"], 46.99, places=6)

    def test_the_desk_record_written_earlier_still_loads_after_a_second_run(self):
        self.write()
        record = self.write()    # merged in place, a second screened status appended
        self.assertIsNone(dam_record_problem(record))
        self.assertEqual(len(record["status"]), 2)

    def test_the_damit_format_is_refused_by_the_ported_check(self):
        # The fixture itself: the message the field test saw.
        problem = dam_record_problem({"format": "damit/dam_record", "format_version": 1})
        self.assertIn("expected 'nd_dam_suite/dam_record'", problem)



class DeskValuesWinTests(NdFloodBase):
    """Code audit 2026-12-01: a value fixed in the desk reaches the plugins on the next run; a plugin value the desk
    replaces is kept in `conflicts`; what the desk does not own stays as the plugin wrote it."""

    def write(self, dam=ABSARAKA, analysis=ANALYSIS) -> tuple[dict, list[str]]:
        with profile_scope("nd"):
            folder, notes = write_dam_folder(self.root / "work", dam, analysis)
        return json.loads((folder / "dam.json").read_text(encoding="utf-8")), notes

    def edit_as_plugin(self, change) -> None:
        path = self.root / "work" / "dams" / "ND00199" / "dam.json"
        record = json.loads(path.read_text(encoding="utf-8"))
        change(record)
        path.write_text(json.dumps(record), encoding="utf-8")

    def test_first_write_fills_and_records_no_conflict(self):
        record, notes = self.write()
        self.assertEqual(record["fields"]["height_ft"], 20.0)
        self.assertEqual(record["sources"]["height_ft"]["tool"], "damit_crest")
        self.assertEqual(record["conflicts"], [])
        self.assertFalse(any("→" in n for n in notes), notes)

    def test_an_edited_field_wins_and_is_logged(self):
        self.write()
        record, notes = self.write({**ABSARAKA, "heightFt": 28.0}, {**ANALYSIS, "datum": {"crestNavdFt": 1001.5}})
        self.assertEqual(record["fields"]["height_ft"], 28.0)
        self.assertEqual(record["fields"]["top_of_dam_ft"], 1001.5)
        self.assertIn("height_ft 20.0 → 28.0 (desk)", notes)
        self.assertIn("top_of_dam_ft 1000.0 → 1001.5 (desk)", notes)
        self.assertEqual(record["conflicts"], [])      # the desk's own earlier value: no conflict
        self.assertIsNone(dam_record_problem(record))

    def test_a_plugin_value_the_desk_replaces_goes_in_conflicts(self):
        self.write()

        def runner_wrote(rec):
            rec["fields"]["storage_acft"] = 310.0
            rec["sources"]["storage_acft"] = {"tool": "ndbreach", "version": "3.112", "when": "2026-12-01T10:00:00",
                                              "note": ""}
        self.edit_as_plugin(runner_wrote)
        record, notes = self.write()
        self.assertEqual(record["fields"]["storage_acft"], 300.0)
        conflict = record["conflicts"][-1]
        self.assertEqual((conflict["field"], conflict["old"], conflict["new"], conflict["applied"]),
                         ("storage_acft", 310.0, 300.0, True))
        self.assertEqual(conflict["old_source"]["tool"], "ndbreach")
        self.assertEqual(conflict["new_source"]["tool"], "damit_crest")
        self.assertIn("storage_acft 310.0 → 300.0 (desk; was ndbreach's)", notes)
        self.assertIsNone(dam_record_problem(record))

    def test_plugin_owned_values_are_kept(self):
        self.write({**ABSARAKA, "lengthFt": 900})

        def plugins_wrote(rec):
            rec["fields"]["dam_length_ft"] = 950.0      # the desk gives 900 but does not own the length
            rec["fields"]["existing_hazard_class"] = "High"
            rec["sources"]["dam_length_ft"] = {"tool": "ndbreach", "version": "3.112", "when": "", "note": ""}
            rec["status"].append({"step": "modelled", "tool": "ndbreach", "version": "3.112",
                                  "when": "2026-12-01T10:00:00", "result": {"final_model": "lisflood"}})
            rec["vertical_datum"] = {"applied": True}
        self.edit_as_plugin(plugins_wrote)
        record, _notes = self.write({**ABSARAKA, "lengthFt": 900})
        self.assertEqual(record["fields"]["dam_length_ft"], 950.0)
        self.assertEqual(record["fields"]["existing_hazard_class"], "High")
        self.assertEqual(record["vertical_datum"], {"applied": True})
        self.assertEqual([s["step"] for s in record["status"]], ["screened", "modelled", "screened"])
        self.assertEqual(record["status"][1]["result"], {"final_model": "lisflood"})
        self.assertEqual(record["conflicts"], [])

    def test_a_datum_no_longer_stated_is_taken_out(self):
        record, _notes = self.write()
        self.assertEqual(record["fields"]["top_of_dam_datum"], "NAVD88 ft")
        record, notes = self.write(UNSTATED)
        self.assertNotIn("top_of_dam_datum", record["fields"])
        self.assertTrue(any(n.startswith("top_of_dam_datum NAVD88 ft removed") for n in notes), notes)

class CliConfigTests(NdFloodBase):
    def run_cli(self, dam: dict, model: str = "lisflood", env: dict | None = None) -> tuple[dict, dict]:
        cli = write_exe(self.root / "ndbreach_cli.py", FAKE_CLI)
        point = {"lisflood": {**(dam.get("lisflood") or {}), "pointX": 622352.12, "pointY": 5204572.24}}
        with mock.patch.dict(os.environ, {"DAMIT_ND_CLI": str(cli), "DAMIT_PYTHON": sys.executable, **(env or {})}), \
                profile_scope("nd"):
            result = qr.run_model({**dam, **point, "demPath": str(self.dem)}, ANALYSIS, str(self.root / "work"),
                                  self.log, model=model)
        self.assertTrue(result["ok"], self.lines)
        return json.loads((Path(result["folder"]) / "runner_config.json").read_text(encoding="utf-8")), result

    def test_the_surface_area_and_the_checked_engines_go_along(self):
        cfg, result = self.run_cli({**ABSARAKA, "surfaceAreaAc": 120.0}, model="anuga")
        self.assertEqual(cfg["dam"]["surface_area_top_ac"], 120.0)
        self.assertEqual(cfg["model"]["lisflood_exe"], os.environ["NDBREACH_LISFLOOD"])
        self.assertEqual(cfg["model"]["anuga_python"], os.environ["NDBREACH_ANUGA_PYTHON"])
        self.assertEqual(result["warnings"], [])

    def test_the_simulated_time_goes_and_the_longest_duration_warns(self):
        env = {"DAMIT_RUN_DURATION_HR": "24", "DAMIT_RUN_DURATION_MAX_HR": "48"}
        cfg, result = self.run_cli(ABSARAKA, env=env)
        self.assertEqual(cfg["model"]["sim_time_hr"], 24.0)
        self.assertNotIn("sim_max_hr", cfg["model"])
        self.assertEqual(len(result["warnings"]), 1)
        self.assertIn("Longest duration 48 h was not sent", result["warnings"][0])

    def test_no_area_no_key(self):
        cfg, _result = self.run_cli(ABSARAKA)
        self.assertNotIn("surface_area_top_ac", cfg["dam"])
        self.assertNotIn("sim_time_hr", cfg["model"])

    def test_an_unstated_datum_warns_on_the_cli_route_too(self):
        with mock.patch.object(qr, "vertcon_shift_ft", return_value=1.09):
            cfg, result = self.run_cli(UNSTATED)
        self.assertNotIn("elev_datum", cfg["model"])
        self.assertTrue(any("not stated" in w for w in result["warnings"]), result)

    @unittest.skipIf(gdal is None, "GDAL's Python bindings are not installed")
    def test_a_point_far_from_the_dam_warns(self):
        self.dem = make_dem(self.root / "dem_26914.tif")
        xy, epsg = qr.lonlat_to_dem(str(self.dem), -97.4, 46.99)
        self.assertEqual(epsg, "EPSG:26914")
        self.assertTrue(600000 < xy[0] < 650000 and 5180000 < xy[1] < 5230000, xy)
        _cfg, result = self.run_cli(ABSARAKA)      # 622352, 5204572 is within a kilometre of it
        self.assertEqual(result["warnings"], [], result)
        cli = write_exe(self.root / "ndbreach_cli.py", FAKE_CLI)
        with mock.patch.dict(os.environ, {"DAMIT_ND_CLI": str(cli), "DAMIT_PYTHON": sys.executable}), \
                profile_scope("nd"):
            result = qr.run_model({**ABSARAKA, "lisflood": {"pointX": -97.4, "pointY": 46.99},
                                   "demPath": str(self.dem)}, ANALYSIS, str(self.root / "work"), self.log)
        self.assertTrue(any("Check that the point is in the DEM's coordinates" in w for w in result["warnings"]), result)


class SandboxProfileTests(NdFloodBase):
    def sandbox(self) -> tuple[Path, Path]:
        """A qgis_process 'launcher' that sets QGIS_CUSTOM_CONFIG_PATH (a line launcher_config_path reads) and
        records the value it was started with."""
        sandbox = self.root / "sb" / "qgis-process" / "damsafety"
        (sandbox / "profiles").mkdir(parents=True)
        body = FAKE_QGIS.replace(
            "args = sys.argv[1:]\n",
            "args = sys.argv[1:]\n"
            f"QGIS_CUSTOM_CONFIG_PATH='{sandbox.as_posix()}'\n"
            "Path(os.environ['CALLS']).open('a').write('ENV ' + os.environ.get('QGIS_CUSTOM_CONFIG_PATH', '') + '\\n')\n",
            1)
        launcher = write_exe(self.root / "qgis_process_sandbox", body)
        os.environ["DAMIT_ND_QGIS_PROCESS"] = str(launcher)
        return launcher, sandbox

    def plugin_cli(self, profiles: Path) -> Path:
        path = profiles / "damsafety/python/plugins/DamSafety_Runner/scripts/ndbreach_cli.py"
        path.parent.mkdir(parents=True)
        path.write_text(FAKE_CLI, encoding="utf-8")
        return path

    def envs(self) -> list[str]:
        return [ln[4:] for ln in self.calls.read_text(encoding="utf-8").splitlines() if ln.startswith("ENV ")]

    def test_every_qgis_process_child_gets_the_launchers_profile(self):
        launcher, sandbox = self.sandbox()
        self.assertEqual(qr.sandbox_env({}, str(launcher)), {"QGIS_CUSTOM_CONFIG_PATH": sandbox.as_posix()})
        with mock.patch.dict(os.environ, {"QGIS_CUSTOM_CONFIG_PATH": "/somewhere/else"}):
            self.rundam(ABSARAKA)
        envs = self.envs()
        self.assertTrue(envs, "the fake qgis_process was not started")
        self.assertEqual(set(envs), {sandbox.as_posix()})      # help and run alike

    def test_a_plain_qgis_process_leaves_the_environment_alone(self):
        self.assertIsNone(qr.sandbox_env(None, str(self.qgis)))
        self.assertEqual(qr.sandbox_env({"A": "1"}, str(self.qgis)), {"A": "1"})

    def test_the_cli_in_the_users_own_qgis_profile_is_never_used(self):
        self.plugin_cli(self.home / "Library/Application Support/QGIS/QGIS3/profiles")
        self.plugin_cli(self.home / ".local/share/QGIS/QGIS3/profiles")
        dam = {**ABSARAKA, "lisflood": {"pointX": 622352.12, "pointY": 5204572.24}}
        self.rundam(dam)                                         # rundam, not the CLI
        self.assertFalse(any(ln.startswith("CLI ") for ln in self.calls.read_text(encoding="utf-8").splitlines()))
        self.assertTrue(any("from the computer's own QGIS profiles" in ln for ln in self.lines), self.lines)

    def test_the_cli_in_the_launchers_profile_is_used_with_its_profile(self):
        _launcher, sandbox = self.sandbox()
        self.plugin_cli(self.home / "Library/Application Support/QGIS/QGIS3/profiles")
        cli = self.plugin_cli(sandbox / "profiles")
        dam = {**ABSARAKA, "lisflood": {"pointX": 622352.12, "pointY": 5204572.24}}
        with mock.patch.dict(os.environ, {"DAMIT_PYTHON": sys.executable}), profile_scope("nd"):
            result = qr.run_model({**dam, "demPath": str(self.dem)}, ANALYSIS, str(self.root / "work"), self.log)
        self.assertTrue(result["ok"], self.lines)
        self.assertTrue(any(f"One dam, no QGIS window: {cli}" in ln for ln in self.lines), self.lines)

    def test_a_sandbox_without_the_cli_says_why_and_runs_rundam(self):
        _launcher, sandbox = self.sandbox()
        self.plugin_cli(self.home / "Library/Application Support/QGIS/QGIS3/profiles")
        self.rundam({**ABSARAKA, "lisflood": {"pointX": 622352.12, "pointY": 5204572.24}})
        text = "\n".join(self.lines)
        self.assertIn(f"there is no ndbreach_cli.py in the QGIS profiles qgis_process reads ({sandbox / 'profiles'})",
                      text.replace(sandbox.as_posix(), str(sandbox)))


if __name__ == "__main__":
    unittest.main()
