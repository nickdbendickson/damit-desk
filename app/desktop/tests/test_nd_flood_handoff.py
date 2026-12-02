"""North Dakota profile flood model hand-off, from the 2026-11-30 install test (Absaraka, ND00199): the desk's
"Run the flood model" could not run ndbreach:rundam by either route. Covered here:

* dam.json is an "nd_dam_suite/dam_record" in the ND profile (the DWR plugins load no other format);
* ndbreach:rundam gets DAM_POINT, ELEV_DATUM (the datum of the crest the desk sends) and DEM_Z (the DEM's units);
* the DWR runner CLI's config has no dam.dam_line, and carries model.elev_datum and dem.z_units;
* the runner CLI is searched in the QGIS profiles qgis_process reads, not the user's own;
* ndhazard:classify gets SUBJECT_NID and the flood model's arrival raster.

Runs against a fake qgis_process; nothing real is started.

    python3 app/desktop/tests/test_nd_flood_handoff.py
"""

from __future__ import annotations

import json
import os
import sys
import unittest
from pathlib import Path
from unittest import mock

DESKTOP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(DESKTOP))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import damit_desktop.qgis_run as qr  # noqa: E402
from damit_desktop.algorithms import find_damit_cli, load_config  # noqa: E402
from damit_desktop.handoff import FORMAT, ND_FORMAT, write_dam_folder  # noqa: E402
from damit_desktop.profile import profile_scope  # noqa: E402
from fakeproc import write_exe  # noqa: E402
# The flood model's engine gate (engines.py) finds a fake LISFLOOD-FP and ANUGA, never this computer's own.
from fakeproc import setup_fake_engines as setUpModule, teardown_fake_engines as tearDownModule  # noqa: E402,F401
from test_nd_profile import ANALYSIS, DAM, Base  # noqa: E402

#: ndbreach:rundam and ndhazard:classify as DamSafety Runner 3.112 / Hazard 2.25 publish them (the parameters and
#: option texts the desk reads; DamSafety_Runner/algorithms.py ZUNITS, ELEV_DATUMS).
FAKE_QGIS = r"""#!/usr/bin/env python3
import os, sys
from pathlib import Path
args = sys.argv[1:]
Path(os.environ["CALLS"]).open("a").write(" ".join(args) + "\n")
LISTS = {
    "rundam": ["DAM_ID", "DAM_NAME", "NID_ID", "DAMS_FOLDER", "DEM", "DEM_Z", "DAM_POINT", "ELEV_DATUM", "METHOD",
               "TIER", "LISFLOOD_EXE", "HEIGHT_FT", "STORAGE_ACFT", "TOP_FT", "AREA_AC", "DAM_LINES"],
    "classify": ["DAM_FOLDER", "DEPTH", "VELOCITY", "ARRIVAL", "DXV", "BASE_DEPTH", "SUBJECT_NID"],
}
ENUMS = {
    "METHOD": ["Piping failure, Froehlich (2008) parameters, routed"],
    "TIER": ["LISFLOOD-FP only"],
    "DEM_Z": ["Detect from the raster", "Feet", "US survey feet", "Meters", "Feet (the raster's unit tag is wrong)"],
    "ELEV_DATUM": ["Auto: as stated in dam.json / the inventory (NGVD29 when not stated, with a warning)",
                   "NAVD88 (the DEM's datum): used as given", "NGVD29: converted to NAVD88 with VERTCON at the dam",
                   "Local (use DEM): top of dam from the DEM, the other elevations kept relative to it"],
}
if args[:1] == ["help"]:
    name = args[1].split(":", 1)[1]
    for p in LISTS.get(name, []):
        print(p + ": " + p.title())
        if p in ENUMS:
            print("\tArgument type:\tenum")
            print("\tAvailable values:")
            for i, o in enumerate(ENUMS[p]):
                print("\t\t- %d: %s" % (i, o))
    print(args[1])
    sys.exit(0)
if any(a.endswith(":rundam") for a in args) and os.environ.get("FAKE_NO_UNIT"):
    print("'DEM elevation units' is 'Detect from the raster', but the DEM has no unit tag. Set to Meters or Feet.")
    sys.exit(1)
if any(a.endswith(":classify") for a in args):
    print("ND_CLASS:\tHigh")
sys.exit(0)
"""

FAKE_CLI = r"""#!/usr/bin/env python3
import os, sys
from pathlib import Path
Path(os.environ["CALLS"]).open("a").write("CLI " + " ".join(sys.argv[1:]) + "\n")
"""

ABSARAKA = {**DAM, "lon": -97.4, "lat": 46.99}
LINE = {"type": "Feature", "properties": {},
        "geometry": {"type": "LineString", "coordinates": [[-97.401, 46.99], [-97.399, 46.99]]}}
BREACH = {"type": "Feature", "properties": {}, "geometry": {"type": "Point", "coordinates": [-97.4005, 46.9901]}}


class NdFloodBase(Base):
    def setUp(self):
        super().setUp()
        self.qgis = write_exe(self.root / "qgis_process_nd", FAKE_QGIS)
        os.environ["DAMIT_ND_QGIS_PROCESS"] = str(self.qgis)
        self.dem = self.root / "ND_1m_26914.vrt"
        self.dem.write_text("<VRTDataset/>", encoding="utf-8")

    def rundam(self, dam: dict, analysis: dict = ANALYSIS) -> str:
        with profile_scope("nd"):
            result = qr.run_model({**dam, "demPath": str(self.dem)}, analysis, str(self.root / "work"), self.log)
        self.assertTrue(result["ok"], self.lines)
        run = self.runs()[0]
        self.assertTrue(run.startswith("run ndbreach:rundam "), run)
        return run


class RundamTests(NdFloodBase):
    def test_sends_the_dam_point_datum_and_dem_units(self):
        run = self.rundam({**ABSARAKA, "demUnits": "meters"})
        self.assertIn("--DAM_POINT=-97.4000000,46.9900000 [EPSG:4326]", run)
        self.assertIn("--ELEV_DATUM=1", run)        # NAVD88: the desk's crestNavdFt
        self.assertIn("--DEM_Z=3", run)             # Meters
        self.assertIn("--TOP_FT=1000.0", run)
        self.assertTrue(any("ELEV_DATUM NAVD88" in ln for ln in self.lines), self.lines)

    def test_the_drawn_breach_point_is_the_dam_point(self):
        dam = {**ABSARAKA, "geometry": {"breachPoint": BREACH, "damLine": LINE}}
        run = self.rundam(dam)
        self.assertIn("--DAM_POINT=-97.4005000,46.9901000 [EPSG:4326]", run)
        self.assertIn("--DAM_LINES=", run)

    def test_auto_units_send_no_dem_z(self):
        run = self.rundam(ABSARAKA)
        self.assertNotIn("--DEM_Z=", run)
        self.assertTrue(any("reads the raster's unit tag" in ln for ln in self.lines), self.lines)

    def test_an_unshifted_ngvd29_crest_says_ngvd29(self):
        run = self.rundam({**ABSARAKA, "statedDatum": "NGVD29"})
        self.assertIn("--ELEV_DATUM=2", run)

    def test_no_crest_sends_no_datum(self):
        run = self.rundam(ABSARAKA, {**ANALYSIS, "datum": {}})
        self.assertNotIn("--ELEV_DATUM=", run)
        self.assertNotIn("--TOP_FT=", run)

    def test_a_dem_without_a_unit_tag_gets_a_hint(self):
        with mock.patch.dict(os.environ, {"FAKE_NO_UNIT": "1"}), profile_scope("nd"):
            result = qr.run_model({**ABSARAKA, "demPath": str(self.dem)}, ANALYSIS, str(self.root / "work"), self.log)
        self.assertFalse(result["ok"])
        self.assertTrue(any("Choose its elevation units under the DEM field" in ln for ln in self.lines), self.lines)


class DamJsonTests(NdFloodBase):
    def test_nd_profile_writes_the_nd_record_format(self):
        with profile_scope("nd"):
            folder, _notes = write_dam_folder(self.root / "work", ABSARAKA, ANALYSIS)
        record = json.loads((folder / "dam.json").read_text(encoding="utf-8"))
        self.assertEqual(record["format"], ND_FORMAT)
        self.assertEqual((record["fields"]["lon"], record["fields"]["lat"]), (-97.4, 46.99))
        self.assertEqual(record["fields"]["top_of_dam_datum"], "NAVD88 ft")

    def test_us_profile_writes_the_nd_format_too(self):
        # The installed DamIT Runner 0.14.0 (damit_runner/compat/dam_record.py) loads only nd_dam_suite/dam_record.
        with profile_scope("us"):
            folder, _notes = write_dam_folder(self.root / "work", ABSARAKA, ANALYSIS)
        self.assertEqual(json.loads((folder / "dam.json").read_text(encoding="utf-8"))["format"], ND_FORMAT)

    def test_an_earlier_damit_record_is_relabelled_in_either_profile(self):
        for prof in ("nd", "us"):
            with self.subTest(prof):
                with profile_scope("us"):
                    folder, _notes = write_dam_folder(self.root / prof, ABSARAKA, ANALYSIS)
                old = json.loads((folder / "dam.json").read_text(encoding="utf-8"))
                old["format"] = FORMAT   # what the desk wrote in the US profile before 2026-12-01
                (folder / "dam.json").write_text(json.dumps(old), encoding="utf-8")
                with profile_scope(prof):
                    _folder, notes = write_dam_folder(self.root / prof, ABSARAKA, ANALYSIS)
                after = json.loads((folder / "dam.json").read_text(encoding="utf-8"))
                self.assertEqual(after["format"], ND_FORMAT)
                self.assertEqual(after["fields"], old["fields"])
                self.assertTrue(any("relabelled" in n for n in notes), notes)

    def test_an_nd_record_stays_nd_in_the_us_profile(self):
        with profile_scope("nd"):
            folder, _notes = write_dam_folder(self.root / "work", ABSARAKA, ANALYSIS)
        with profile_scope("us"):
            write_dam_folder(self.root / "work", ABSARAKA, ANALYSIS)
        self.assertEqual(json.loads((folder / "dam.json").read_text(encoding="utf-8"))["format"], ND_FORMAT)


class CliRouteTests(NdFloodBase):
    def run_cli(self, dam: dict) -> dict:
        cli = write_exe(self.root / "ndbreach_cli.py", FAKE_CLI)
        point = {"lisflood": {"pointX": 622352.12, "pointY": 5204572.24}}
        with mock.patch.dict(os.environ, {"DAMIT_ND_CLI": str(cli), "DAMIT_PYTHON": sys.executable}), \
                profile_scope("nd"):
            result = qr.run_model({**dam, **point, "demPath": str(self.dem)}, ANALYSIS, str(self.root / "work"),
                                  self.log)
        self.assertTrue(result["ok"], self.lines)
        return json.loads((Path(result["folder"]) / "runner_config.json").read_text(encoding="utf-8"))

    def test_no_dam_line_key_and_the_datum_and_units_are_sent(self):
        cfg = self.run_cli({**ABSARAKA, "demUnits": "meters", "geometry": {"damLine": LINE}})
        self.assertNotIn("dam_line", cfg["dam"])
        self.assertEqual(cfg["dam"]["point"], [622352.12, 5204572.24])
        self.assertEqual(cfg["model"]["elev_datum"], "NAVD88")
        self.assertEqual(cfg["dem"]["z_units"], "meters")
        self.assertNotIn("failure_mode", cfg["breach"])
        # Field test 2026-12-01: the line goes where ndbreach_cli.py takes DWR dam lines (layers.dam_lines).
        self.assertEqual(Path(cfg["layers"]["dam_lines"]).name, "dam_line.geojson")
        self.assertEqual(cfg["layers"]["vector_crs"], "EPSG:4326")
        self.assertTrue(any("layers.dam_lines" in ln for ln in self.lines), self.lines)

    def test_auto_units_stay_auto(self):
        self.assertEqual(self.run_cli(ABSARAKA)["dem"]["z_units"], "auto")


class CliSearchTests(NdFloodBase):
    def plugin_cli(self, profiles: Path) -> Path:
        path = profiles / "default/python/plugins/DamSafety_Runner/scripts/ndbreach_cli.py"
        path.parent.mkdir(parents=True)
        path.write_text(FAKE_CLI, encoding="utf-8")
        return path

    def test_the_cli_comes_from_the_profiles_qgis_process_reads(self):
        old = self.plugin_cli(self.home / ".local/share/QGIS/QGIS3/profiles")
        sandbox = self.root / "sb" / "qgis-process" / "damsafety"
        new = self.plugin_cli(sandbox / "profiles")
        launcher = self.root / "qgis-process-damsafety.sh"
        # Single quotes keep a Windows path's backslashes, as they would in bash.
        launcher.write_text(f"#!/bin/bash\nexport QGIS_CUSTOM_CONFIG_PATH='{sandbox}'\nexec qgis_process \"$@\"\n",
                            encoding="utf-8")
        profiles = qr.plugin_profiles(str(launcher))
        self.assertEqual(profiles, [sandbox / "profiles"])
        cfg = load_config(profile="nd")
        self.assertEqual(Path(find_damit_cli(cfg, self.home, profiles=profiles)).resolve(), new.resolve())
        # Without qgis_process's own folder, the user's QGIS profiles are searched as before.
        self.assertEqual(Path(find_damit_cli(cfg, self.home)).resolve(), old.resolve())

    def test_a_sandbox_without_the_cli_does_not_fall_back_to_the_users_profile(self):
        self.plugin_cli(self.home / ".local/share/QGIS/QGIS3/profiles")
        empty = self.root / "sb" / "profiles"
        empty.mkdir(parents=True)
        self.assertIsNone(find_damit_cli(load_config(profile="nd"), self.home, profiles=[empty]))

    def test_a_plain_qgis_process_names_no_profiles_folder(self):
        with mock.patch.dict(os.environ, {"QGIS_CUSTOM_CONFIG_PATH": ""}):
            self.assertIsNone(qr.plugin_profiles(str(self.qgis)))
        self.assertIsNone(qr.plugin_profiles(None))

    def test_a_run_with_no_sandbox_profile_does_not_use_the_users_cli(self):
        old = self.plugin_cli(self.home / ".local/share/QGIS/QGIS3/profiles")
        point = {"lisflood": {"pointX": 622352.12, "pointY": 5204572.24}}
        with mock.patch.object(qr, "plugin_profiles", return_value=None), profile_scope("nd"):
            result = qr.run_model(
                {**ABSARAKA, **point, "demPath": str(self.dem)},
                ANALYSIS,
                str(self.root / "work"),
                self.log,
            )
        self.assertTrue(result["ok"], self.lines)
        calls = Path(os.environ["CALLS"]).read_text(encoding="utf-8")
        self.assertNotIn("CLI ", calls)
        self.assertNotIn(old.name, calls)
        self.assertIn("run ndbreach:rundam", calls)
        self.assertTrue(any("own QGIS profiles" in ln for ln in self.lines), self.lines)

    def test_the_cli_runs_with_the_desks_own_qgis_env_python(self):
        env = self.root / "ndqgis"
        (env / "bin").mkdir(parents=True)
        (env / "bin" / "qgis_process").write_text("", encoding="utf-8")
        with mock.patch.dict(os.environ, {"DAMIT_PYTHON": ""}), mock.patch.object(qr.sys, "prefix", str(env)):
            self.assertEqual(qr._python_for("ndbreach_cli.py"), qr.sys.executable)


class ClassifyTests(NdFloodBase):
    def test_classify_names_the_subject_dam_and_takes_the_arrival_raster(self):
        work = self.root / "work"
        folder = work / "dams" / "ND00199"
        folder.mkdir(parents=True)
        for name in ("Depth (Max).tif", "Velocity (Max).tif", "Arrival Time.tif"):
            (folder / name).write_bytes(b"x")
        with profile_scope("nd"):
            result = qr.run_classify(ABSARAKA, ANALYSIS, str(work), self.log)
        self.assertTrue(result["ok"], self.lines)
        run = self.runs()[0]
        self.assertTrue(run.startswith("run ndhazard:classify "), run)
        self.assertIn("--SUBJECT_NID=ND00199", run)
        self.assertIn("Arrival Time.tif", run)
        self.assertIn("Velocity (Max).tif", run)


if __name__ == "__main__":
    unittest.main()
