"""Boann as a choice (PierreD, 2026-11-30), then the default (PierreD, 2026-12-01: "default to boann"): the screening and the
flood model ask for Boann when the desk chooses it or names no engine, and the built-in engine and LISFLOOD-FP, when
chosen, write and send exactly what they did before. Both profiles, against a fake qgis_process and a fake runner CLI;
nothing real is ever started.

    python3 app/desktop/tests/test_boann_choice.py
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

DESKTOP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(DESKTOP))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import damit_desktop.qgis_run as qr  # noqa: E402
from damit_desktop import jobtimes, layers  # noqa: E402
from damit_desktop.algorithms import ENV_VARS, ND_ENV_VARS  # noqa: E402
from damit_desktop.profile import profile_scope  # noqa: E402
from fakeproc import pin_home, write_exe  # noqa: E402
# The flood model's engine gate (engines.py) finds a fake LISFLOOD-FP and ANUGA, never this computer's own.
from fakeproc import setup_fake_engines as setUpModule, teardown_fake_engines as tearDownModule  # noqa: E402,F401

# Both suites' parameter lists. FAKE_FLOOD_ENGINE gives rundam a Flood engine enum: "new" = DamSafety Runner 3.44.0+
# (algorithms.py FLOOD_ENGINES_TEXT), "old" = a Runner before 3.44.0, whose labels said "Apple GPU". FAKE_RUNDAM=bare
# takes LISFLOOD_EXE away too (an ND-style port behind the US profile). FAKE_CHAIN_OUT / FAKE_RUNDAM_OUT: what the
# chain / rundam prints before it fails (exit 1). FAKE_CHAIN_OK_OUT: what the chain prints before it exits 0, and
# FAKE_CHAIN_STEPS the steps.json it writes into FAKE_STEPS_DIR (DamIT Screener before 0.3.5 exits 0 after a failed
# flood). FAKE_CHAIN_SLEEP: seconds the chain sleeps (a time limit). FAKE_PREFLIGHT_READY=false: the preflight
# refuses. FAKE_HELP_BARE=1: rundam's help lists no parameters.
FAKE_QGIS = r"""#!/usr/bin/env python3
import os, sys
from pathlib import Path
args = sys.argv[1:]
Path(os.environ["CALLS"]).open("a").write(" ".join(args) + "\n")
nd = any(a.startswith(("nddam:", "ndbreach:", "ndhazard:")) for a in args)
SCREEN = ["WORK", "DAMS", "FIELD_MAP", "MODE", "PRESET", "SCENARIOS", "METHODS", "RECEPTORS", "TERRAIN",
          "APPLY_ADVISORIES", "SETTINGS"]
LISTS = {
    "preflight": ["WORK", "REPORT", "SETTINGS"] if nd else SCREEN + ["REPORT"],
    "runchain": ["WORK", "DAM_ID", "PREFLIGHT", "FAIL_ON_ERROR", "LOG", "SETTINGS"] if nd
                else SCREEN + ["PREFLIGHT", "FAIL_ON_ERROR"],
    "rundam": ["DAM_ID", "NID_ID", "DAMS_FOLDER", "DEM", "METHOD", "TIER", "LISFLOOD_EXE", "HEIGHT_FT",
               "STORAGE_ACFT", "TOP_FT", "AREA_AC", "DAM_LINES"] if nd
              else ["HANDOFF", "DAM_ID", "NID_ID", "X", "Y", "CRS", "HEIGHT_FT", "STORAGE_ACFT", "MODE", "TERRAIN",
                    "OUTPUT_FOLDER", "DRY_RUN", "DAMS_FOLDER", "DEM", "METHOD", "TIER", "CELL", "MAX_RUNS",
                    "DURATION_HR", "DURATION_MAX_HR", "LISFLOOD_EXE", "ENGINE", "DAM_LINES"],
}
FLOOD_ENGINES = {
    "new": ["LISFLOOD-FP (the standard engine)",
            "Boann, fast (LISFLOOD-FP's ACC scheme; Mac GPU or any CPU)",
            "Boann, shock-capturing (HLLC; sharp dam-break fronts and jumps)",
            "Advanced: Boann, shock-capturing 2nd order (MUSCL + SSP-RK2)",
            "Advanced: Boann, discontinuous Galerkin 2nd order (RKDG2)",
            "Boann, sub-grid channels (narrow rivers the grid cannot resolve)",
            "Advanced: Boann, sub-grid finite volume (coarse grid; research, can over-pond narrow channels)",
            "Recommended (auto): picks for this computer",
            "Advanced: Boann, sub-grid local inertial (coarse cells that keep the DEM's detail; new)"],
    # DamSafety Runner 3.199.0 and DamIT Runner 0.41.0 (2026-12-30): the bracket of "Boann, fast" was reworded, the
    # sub-grid channel option is "Retired: ...", and the quadtree solvers were appended.
    "current": ["LISFLOOD-FP (the standard engine)",
                "Boann, fast (ACC local inertial; Mac GPU, OpenCL GPU or any CPU)",
                "Boann, shock-capturing (HLLC; sharp dam-break fronts and jumps)",
                "Advanced: Boann, shock-capturing 2nd order (MUSCL + SSP-RK2)",
                "Advanced: Boann, discontinuous Galerkin 2nd order (RKDG2)",
                "Retired: Boann, sub-grid channels (use sub-grid local inertial instead)",
                "Advanced: Boann, sub-grid finite volume (coarse grid; research, can over-pond narrow channels)",
                "Recommended (auto): picks for this computer",
                "Advanced: Boann, sub-grid local inertial (coarse cells that keep the DEM's detail; new)",
                "Advanced: Boann, shock-capturing on a quadtree (fine cells where the ground needs them; new)",
                "Advanced: Boann, fast on a quadtree (ACC; floodplains, not steep fast fronts; new)"],
    # the quadtree option listed before the plain one: the plain one is still the one asked for
    "quadtree_first": ["LISFLOOD-FP (the standard engine)",
                       "Advanced: Boann, fast on a quadtree (ACC; floodplains, not steep fast fronts; new)",
                       "Boann, fast (ACC local inertial; Mac GPU, OpenCL GPU or any CPU)"],
    "old": ["LISFLOOD-FP (the standard engine)", "GPU engine (LISFLOOD-FP's ACC scheme on the Apple GPU)"],
}
ENUMS = {"MODE": ["preset", "custom"],
         "METHOD": ["Piping failure, Froehlich (2008) parameters, routed"],
         "TIER": ["LISFLOOD-FP only", "LISFLOOD-FP for the extent, then ANUGA (final results from ANUGA)"],
         "ENGINE": ["From Models (TIER)", "LISFLOOD-FP"]}
flood = os.environ.get("FAKE_FLOOD_ENGINE", "")
if flood:
    LISTS["rundam"] = LISTS["rundam"] + ["FLOOD_ENGINE"]
    ENUMS["FLOOD_ENGINE"] = FLOOD_ENGINES[flood]
if os.environ.get("FAKE_RUNDAM") == "bare":
    LISTS["rundam"] = [p for p in LISTS["rundam"] if p != "LISFLOOD_EXE"]
if os.environ.get("FAKE_RUNDAM_EXTRA"):
    LISTS["rundam"] = LISTS["rundam"] + os.environ["FAKE_RUNDAM_EXTRA"].split(",")
if args[:1] == ["help"] and os.environ.get("FAKE_HELP_BARE") and args[1].endswith(":rundam"):
    print("Runs one dam.")
    sys.exit(0)
if args[:1] == ["help"]:
    for p in LISTS.get(args[1].split(":", 1)[1], ["WORK"]):
        print(p + ": " + p.title())
        if p in ENUMS:
            print("\tArgument type:\tenum")
            print("\tAvailable values:")
            for i, o in enumerate(ENUMS[p]):
                print("\t\t- %d: %s" % (i, o))
    sys.exit(0)
if any(a.endswith(":preflight") for a in args):
    print("READY:\t" + (os.environ.get("FAKE_PREFLIGHT_READY") or "true"))
    sys.exit(0)
if any(a.endswith(":runchain") for a in args) and os.environ.get("FAKE_CHAIN_SLEEP"):
    import time
    time.sleep(float(os.environ["FAKE_CHAIN_SLEEP"]))
if any(a.endswith(":runchain") for a in args) and os.environ.get("FAKE_CHAIN_OUT"):
    print(os.environ["FAKE_CHAIN_OUT"])
    sys.exit(1)
if any(a.endswith(":runchain") for a in args) and os.environ.get("FAKE_CHAIN_STEPS"):
    folder = Path(os.environ["FAKE_STEPS_DIR"])
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "steps.json").write_text(os.environ["FAKE_CHAIN_STEPS"], encoding="utf-8")
if any(a.endswith(":runchain") for a in args) and os.environ.get("FAKE_CHAIN_OK_OUT"):
    print(os.environ["FAKE_CHAIN_OK_OUT"])
if any(a.endswith(":rundam") for a in args) and os.environ.get("FAKE_RUNDAM_OUT"):
    print(os.environ["FAKE_RUNDAM_OUT"])
    sys.exit(1)
sys.exit(0)
"""

# FAKE_CLI_OUT: what the runner CLI prints before it fails (exit 1).
FAKE_CLI = r"""#!/usr/bin/env python3
import os, sys
from pathlib import Path
Path(os.environ["CALLS"]).open("a").write("CLI " + " ".join(sys.argv[1:]) + "\n")
if os.environ.get("FAKE_CLI_OUT"):
    print(os.environ["FAKE_CLI_OUT"])
    sys.exit(1)
"""

DAM = {"nid": "ND00199", "name": "Absaraka", "heightFt": 27.5, "storageAcFt": 1615.5, "statedDatum": "NAVD88",
       "method": "froehlich", "lon": -97.4, "lat": 46.99}
ANALYSIS = {"datum": {"crestNavdFt": 1000.0}, "breach": {"series": []}, "screen": {"level": "Low"}}
BOANN_LABEL = "Boann, fast (LISFLOOD-FP's ACC scheme; Mac GPU or any CPU)"


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.home = self.root / "home"
        self.home.mkdir()
        self.calls = self.root / "calls.txt"
        self.qgis = write_exe(self.root / "qgis_process", FAKE_QGIS)
        self.cli = write_exe(self.root / "runner_cli.py", FAKE_CLI)
        clean = {k: "" for k in (*ENV_VARS.values(), *ND_ENV_VARS.values())}
        env = {
            **clean,
            "QGIS_PROCESS": str(self.qgis),
            "DAMIT_ND_QGIS_PROCESS": str(self.qgis),
            "CALLS": str(self.calls),
            "DAMIT_CLI": "",
            "DAMIT_ND_CLI": "",
            "DAMIT_HANDOFF_CONFIG": "",
            "DAMIT_DATA": "",
            "NDSUITE_DATA": "",
            "DAMIT_DEM": "",
            "APPDATA": "",
            "LISFLOOD_EXE": "",
            "DAMIT_LISFLOOD_EXE": "",
            "DAMIT_SCREENING_TIMEOUT_S": "",
            "FAKE_FLOOD_ENGINE": "",
            "FAKE_RUNDAM": "",
            "FAKE_CHAIN_OUT": "",
            "FAKE_RUNDAM_OUT": "",
            "FAKE_CHAIN_OK_OUT": "",
            "FAKE_CHAIN_STEPS": "",
            "FAKE_STEPS_DIR": "",
            "FAKE_CHAIN_SLEEP": "",
            "FAKE_PREFLIGHT_READY": "",
            "FAKE_HELP_BARE": "",
            "FAKE_CLI_OUT": "",
            "DAMIT_OFFLINE": "1",
            "DAMSUITE_PREFIX": str(self.root / "no-dam-suite"),
            "DAMSAFETY_PREFIX": str(self.root / "no-dwr-suite"),
        }
        pin_home(env, self.home)
        self.env = mock.patch.dict(os.environ, env)
        self.env.start()
        qr._ENUM_HELP.clear()
        self.saved_dir = qr.SETTINGS_DIR
        qr.SETTINGS_DIR = self.root / "settings"
        qr.SETTINGS_DIR.mkdir()
        self.lines: list[str] = []

    def tearDown(self):
        qr.SETTINGS_DIR = self.saved_dir
        qr._ENUM_HELP.clear()
        self.env.stop()
        self.tmp.cleanup()

    def log(self, line):
        self.lines.append(str(line))

    def text(self) -> str:
        return "\n".join(self.lines)

    def runs(self, alg: str = "") -> list[str]:
        if not self.calls.is_file():
            return []
        return [ln for ln in self.calls.read_text(encoding="utf-8").splitlines()
                if ln.startswith("run ") and alg in ln]

    def work_with_dem(self) -> Path:
        work = self.root / "work"
        work.mkdir(exist_ok=True)
        (work / "dem.tif").write_bytes(b"not a dem")
        return work

    def settings(self) -> dict:
        return json.loads((self.root / "work" / "damit_settings.json").read_text(encoding="utf-8"))


class WriteSettingsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.work = Path(self.tmp.name)
        self.addCleanup(self.tmp.cleanup)

    def write(self, **kw) -> str:
        path = layers.write_settings(self.work, "/data", None, "ND00199", {"mode": "preset", "preset": "ND"}, **kw)
        return path.read_text(encoding="utf-8")

    def test_the_default_writes_the_settings_file_byte_for_byte_as_before(self):
        # What write_settings wrote before the choice existed (origin/main 0bddda9): no engine key at all.
        before = (
            '{\n  "format": "damit/settings",\n  "format_version": 1,\n  "only_ids": "ND00199",\n  "dam_ids": [\n'
            '    "ND00199"\n  ],\n  "data_folder": "/data",\n  "suite_folder": "/data",\n  "classification": {\n'
            '    "mode": "preset",\n    "preset": "ND"\n  }\n}\n'
        )
        self.assertEqual(self.write(), before)
        for value in (None, "builtin", " Builtin "):
            self.assertEqual(self.write(screen_engine=value), before, value)
        # Since 2026-12-01 any other value (none chosen, an unknown word) is Boann, the desk's default.
        for value in ("", "boann", "gpu", "lisflood", 4):
            self.assertEqual(json.loads(self.write(screen_engine=value))["engine"], 4, value)

    def test_boann_adds_both_screeners_keys_and_nothing_else(self):
        default = json.loads(self.write())
        boann = json.loads(self.write(screen_engine="boann"))
        # DamSafety Screening: the integer index 4 ("gpu" in core/runner.py ENGINES); its preflight does int(...),
        # so a word would stop the chain. DamIT Screener: the word "gpu".
        self.assertIs(type(boann["engine"]), int)
        self.assertEqual(boann["engine"], 4)
        self.assertEqual(boann["engine2d"], "gpu")
        self.assertEqual({k: v for k, v in boann.items() if k not in ("engine", "engine2d")}, default)

    def test_screen_engine_choice_defaults_to_boann(self):
        # PierreD, 2026-12-01: "default to boann". The built-in engine only when the request names it.
        self.assertEqual(layers.screen_engine_choice("builtin"), "builtin")
        self.assertEqual(layers.screen_engine_choice(" Builtin "), "builtin")
        for value in (None, "", "boann", " Boann ", "gpu", "metal", 4, True):
            self.assertEqual(layers.screen_engine_choice(value), "boann", value)
        self.assertEqual(layers.SCREEN_ENGINES, ("boann", "builtin"))


class ModelsTests(unittest.TestCase):
    def test_boann_is_the_first_model_and_the_default(self):
        self.assertEqual(list(qr.MODELS), ["boann", "lisflood", "anuga", "hecras", "builtin"])
        self.assertEqual(qr.DEFAULT_MODEL, "boann")
        self.assertEqual(qr.model_choice("boann"), ("LISFLOOD-FP only", "lisflood", "gpu"))
        self.assertEqual(qr.model_choice("builtin"), ("LISFLOOD-FP only", "lisflood", "builtin"))
        for name in (None, "", "lisflood", "nonsense", "gpu"):
            self.assertEqual(qr.model_choice(name), ("LISFLOOD-FP only", "lisflood", None), name)
        self.assertIsNone(qr.model_choice("anuga")[2])
        self.assertIsNone(qr.model_choice("hecras")[2])


class JobTimeTests(unittest.TestCase):
    def test_boann_jobs_are_timed_apart_from_the_other_engines(self):
        # Boann is the default (2026-12-01): a job that names no engine is timed as a Boann one.
        self.assertEqual(jobtimes.timed_kind("screen"), "screen-boann")
        self.assertEqual(jobtimes.timed_kind("model"), "model-boann")
        self.assertEqual(jobtimes.timed_kind("screen", screen_engine="builtin"), "screen")
        self.assertEqual(jobtimes.timed_kind("screen", screen_engine="boann"), "screen-boann")
        self.assertEqual(jobtimes.timed_kind("model", model="lisflood"), "model")
        self.assertEqual(jobtimes.timed_kind("model", model="boann"), "model-boann")
        self.assertEqual(jobtimes.timed_kind("classify", model="boann", screen_engine="boann"), "classify")
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "job_times.json"
            jobtimes.record(path, "screen", "nd", "ND00199", 7200)
            jobtimes.record(path, "screen-boann", "nd", "ND00199", 180)
            self.assertEqual(jobtimes.estimate(path, "screen", "nd", "ND00199")["secs"], 7200)
            self.assertEqual(jobtimes.estimate(path, "screen-boann", "nd", "ND00199")["secs"], 180)
            self.assertIsNone(jobtimes.estimate(path, "model-boann", "nd", "ND00199"))


class UsFloodModelTests(Base):
    """DamIT Runner's damit_run:rundam: no FLOOD_ENGINE (0.19.0); LISFLOOD_EXE = gpu runs Boann (0.7.15+)."""

    def test_the_default_model_asks_for_no_engine(self):
        result = qr.run_model(DAM, ANALYSIS, str(self.work_with_dem()), self.log)
        self.assertTrue(result["ok"], self.lines)
        run = self.runs("damit_run:rundam")[-1]
        self.assertNotIn("--FLOOD_ENGINE=", run)
        self.assertNotIn("--LISFLOOD_EXE=", run)
        self.assertNotIn("Boann", self.text())

    def test_boann_sends_lisflood_exe_gpu(self):
        with mock.patch.dict(os.environ, {"LISFLOOD_EXE": "/opt/lisflood/lisflood"}):
            result = qr.run_model(DAM, ANALYSIS, str(self.work_with_dem()), self.log, model="boann")
        self.assertTrue(result["ok"], self.lines)
        run = self.runs("damit_run:rundam")[-1]
        self.assertIn("--LISFLOOD_EXE=gpu", run)
        self.assertNotIn("/opt/lisflood", run)          # the environment's LISFLOOD-FP is not sent with Boann
        self.assertIn("--TIER=0", run)                  # LISFLOOD-FP only: the one tier Boann replaces
        self.assertNotIn("--FLOOD_ENGINE=", run)
        self.assertIn("Flood model: Boann", self.text())
        self.assertIn("LISFLOOD_EXE=gpu: the Runner runs Boann", self.text())

    def test_boann_uses_a_flood_engine_choice_when_damit_rundam_has_one(self):
        with mock.patch.dict(os.environ, {"FAKE_FLOOD_ENGINE": "new"}):
            result = qr.run_model(DAM, ANALYSIS, str(self.work_with_dem()), self.log, model="boann")
            default = qr.run_model(DAM, ANALYSIS, str(self.work_with_dem()), self.log)
        self.assertTrue(result["ok"] and default["ok"], self.lines)
        boann_run, default_run = self.runs("damit_run:rundam")
        self.assertIn("--FLOOD_ENGINE=1", boann_run)
        self.assertNotIn("--LISFLOOD_EXE=", boann_run)
        self.assertNotIn("--FLOOD_ENGINE=", default_run)

    def test_a_rundam_without_any_engine_switch_is_not_started(self):
        with mock.patch.dict(os.environ, {"FAKE_RUNDAM": "bare"}):
            result = qr.run_model(DAM, ANALYSIS, str(self.work_with_dem()), self.log, model="boann")
        self.assertFalse(result["ok"])
        self.assertTrue(result["stopped"])
        self.assertEqual(self.runs("rundam"), [])
        self.assertIn("too old for Boann", self.text())
        self.assertIn("DamIT Runner 0.7.15 or later runs Boann", self.text())

    def test_an_old_damit_runner_refusing_gpu_is_explained(self):
        out = "LISFLOOD-FP executable not found: gpu. Nothing was run."
        with mock.patch.dict(os.environ, {"FAKE_RUNDAM_OUT": out}):
            result = qr.run_model(DAM, ANALYSIS, str(self.work_with_dem()), self.log, model="boann")
        self.assertFalse(result["ok"])
        self.assertIn("does not know Boann: LISFLOOD_EXE = gpu needs DamIT Runner 0.7.15 or later", self.text())

    def test_a_rundam_whose_parameters_cannot_be_read_is_not_started_for_boann(self):
        with mock.patch.dict(os.environ, {"FAKE_HELP_BARE": "1"}):
            result = qr.run_model(DAM, ANALYSIS, str(self.work_with_dem()), self.log, model="boann")
        self.assertFalse(result["ok"])
        self.assertTrue(result["stopped"])
        self.assertEqual(self.runs("rundam"), [])
        self.assertIn("Could not read the parameter list of damit_run:rundam", self.text())

    def test_boann_does_not_go_to_an_unpublished_damit_cli(self):
        dam = {**DAM, "lisflood": {"pointX": 500000, "pointY": 5200000}}
        with mock.patch.dict(os.environ, {"DAMIT_CLI": str(self.cli)}):
            result = qr.run_model(dam, ANALYSIS, str(self.work_with_dem()), self.log, model="boann")
            self.assertTrue(result["ok"], self.lines)
            self.assertNotIn("CLI ", self.calls.read_text(encoding="utf-8"))
            self.assertIn("--LISFLOOD_EXE=gpu", self.runs("damit_run:rundam")[-1])
            self.assertIn("is not used for Boann", self.text())
            # The other models still take the CLI.
            qr.run_model(dam, ANALYSIS, str(self.work_with_dem()), self.log, model="builtin")
        self.assertIn("CLI run ", self.calls.read_text(encoding="utf-8"))


class UsScreeningTests(Base):
    def test_the_default_screening_settings_name_no_engine(self):
        result = qr.run_screening(DAM, ANALYSIS, str(self.root / "work"), self.log)
        self.assertTrue(result["ok"], self.lines)
        settings = self.settings()
        self.assertNotIn("engine", settings)
        self.assertNotIn("engine2d", settings)
        self.assertIn("Screening flood engine: the screener's built-in engine", self.text())

    def test_boann_screening_writes_engine2d_gpu(self):
        result = qr.run_screening(DAM, ANALYSIS, str(self.root / "work"), self.log, screen_engine="boann")
        self.assertTrue(result["ok"], self.lines)
        settings = self.settings()
        self.assertEqual(settings["engine2d"], "gpu")
        self.assertEqual(settings["engine"], 4)         # DamSafety Screening's key; DamIT Screener ignores it
        self.assertIn('Screening flood engine: Boann, chosen in the desk (settings "engine2d": "gpu"', self.text())
        chain = self.runs("damit_screen:runchain")[-1]
        self.assertIn("--SETTINGS=", chain)

    def test_a_time_limited_builtin_screening_points_at_boann(self):
        partial = {"screening": {}, "flood": {}, "handoff": "/w/handoff.json", "otherGaps": []}
        qr._partial_result({}, partial, "ND00199", self.log)
        self.assertIn(qr.BOANN_SCREEN_HINT, self.lines)
        self.lines.clear()
        qr._partial_result({}, partial, "ND00199", self.log, screen_engine="boann")
        self.assertNotIn(qr.BOANN_SCREEN_HINT, self.lines)

    def test_a_screener_that_does_not_know_boann_is_named(self):
        out = "runchain: 1 dam(s) failed: ND00199: unknown engine2d setting 'gpu' (one of builtin, lisflood, off)"
        with mock.patch.dict(os.environ, {"FAKE_CHAIN_OUT": out}):
            result = qr.run_screening(DAM, ANALYSIS, str(self.root / "work"), self.log, screen_engine="boann")
        self.assertFalse(result["ok"])
        self.assertIn("needs DamIT Screener 0.3.9 or later", self.text())

    def test_an_older_damit_runner_under_the_screener_is_named_not_the_screener(self):
        # DamIT Runner's launcher (flood/screen.py choose_engine) says this when the Screener knows "gpu" but the
        # Runner that starts its flood is older than 0.7.15.
        out = "ND00199 engine2d FAIL unknown screening engine 'gpu' (one of builtin, lisflood)"
        with mock.patch.dict(os.environ, {"FAKE_CHAIN_OUT": out}):
            result = qr.run_screening(DAM, ANALYSIS, str(self.root / "work"), self.log, screen_engine="boann")
        self.assertFalse(result["ok"])
        self.assertIn("The installed DamIT Runner, which runs DamIT Screener's screening flood, does not know Boann: "
                      "it needs DamIT Runner 0.7.15 or later", self.text())
        self.assertNotIn("needs DamIT Screener 0.3.9", self.text())

    def old_screener_chain(self, status: str = "fail") -> dict:
        """DamIT Screener 0.3.0-0.3.4: an engine2d step that failed, yet the chain exits 0 (fixed in 0.3.5)."""
        detail = "unknown engine2d setting 'gpu' (one of builtin, lisflood, off)" if status == "fail" else "ok"
        return {"FAKE_STEPS_DIR": str(self.root / "work" / "dams" / "ND00199"),
                "FAKE_CHAIN_STEPS": json.dumps({"engine2d": {"status": status, "detail": detail}}),
                "FAKE_CHAIN_OK_OUT": f"  ND00199 engine2d         {status.upper()} {detail}"}

    def test_an_old_screener_that_reports_ok_after_a_failed_boann_flood_is_a_failure(self):
        with mock.patch.dict(os.environ, self.old_screener_chain()):
            result = qr.run_screening(DAM, ANALYSIS, str(self.root / "work"), self.log, screen_engine="boann")
        self.assertFalse(result["ok"], self.lines)
        self.assertTrue(result["stopped"])
        self.assertIn("The screening flood did not run on Boann: unknown engine2d setting 'gpu'", self.text())
        self.assertIn("needs DamIT Screener 0.3.9 or later", self.text())
        self.assertNotIn("Screening chain finished.", self.lines)

    def test_the_chain_output_alone_names_a_failed_boann_flood(self):
        # No steps.json (or an older one): the chain's own engine2d line says the same.
        env = {**self.old_screener_chain(), "FAKE_CHAIN_STEPS": ""}
        with mock.patch.dict(os.environ, env):
            result = qr.run_screening(DAM, ANALYSIS, str(self.root / "work"), self.log, screen_engine="boann")
        self.assertFalse(result["ok"], self.lines)
        self.assertIn("needs DamIT Screener 0.3.9 or later", self.text())

    def test_a_finished_boann_flood_is_ok(self):
        with mock.patch.dict(os.environ, self.old_screener_chain("ok")):
            result = qr.run_screening(DAM, ANALYSIS, str(self.root / "work"), self.log, screen_engine="boann")
        self.assertTrue(result["ok"], self.lines)
        self.assertIn("Screening chain finished.", self.lines)

    def test_the_default_engine_reads_a_zero_exit_chain_as_before(self):
        # The check is for Boann only: the built-in engine's screening reads the chain exactly as origin/main did.
        with mock.patch.dict(os.environ, self.old_screener_chain()):
            result = qr.run_screening(DAM, ANALYSIS, str(self.root / "work"), self.log)
        self.assertTrue(result["ok"], self.lines)
        self.assertNotIn("Boann:", self.text())

    def test_a_timed_out_screening_points_at_boann_only_on_the_builtin_engine(self):
        with mock.patch.dict(os.environ, {"FAKE_CHAIN_SLEEP": "30"}):
            result = qr.run_screening(DAM, ANALYSIS, str(self.root / "work"), self.log, timeout=1)
            self.assertTrue(result["timedOut"], self.lines)
            self.assertIn(qr.BOANN_SCREEN_HINT, self.lines)
            self.lines.clear()
            result = qr.run_screening(DAM, ANALYSIS, str(self.root / "work"), self.log, timeout=1,
                                      screen_engine="boann")
        self.assertTrue(result["timedOut"], self.lines)
        self.assertNotIn(qr.BOANN_SCREEN_HINT, self.lines)

    def test_a_preflight_that_refuses_a_boann_screening_says_how_to_screen_without_it(self):
        with mock.patch.dict(os.environ, {"FAKE_PREFLIGHT_READY": "false"}):
            result = qr.run_screening(DAM, ANALYSIS, str(self.root / "work"), self.log, screen_engine="boann")
            self.assertFalse(result["ok"])
            self.assertEqual(self.runs("runchain"), [])
            self.assertIn("Boann cannot run on this computer; choose the built-in screening engine", self.text())
            self.lines.clear()
            qr.run_screening(DAM, ANALYSIS, str(self.root / "work"), self.log)
        self.assertNotIn("Boann", self.text())


class NdFloodModelTests(Base):
    """DamSafety Runner's ndbreach:rundam: FLOOD_ENGINE, Boann's option matched by its text (3.44.0+)."""

    def model(self, model: str = "lisflood", dam: dict | None = None) -> dict:
        dem = self.root / "dem.tif"
        dem.write_bytes(b"x")
        with profile_scope("nd"):
            return qr.run_model({**(dam or DAM), "demPath": str(dem)}, ANALYSIS, str(self.root / "work"), self.log,
                                model=model)

    def test_boann_sends_the_flood_engine_index_read_from_help(self):
        with mock.patch.dict(os.environ, {"FAKE_FLOOD_ENGINE": "new", "LISFLOOD_EXE": "/opt/lisflood/lisflood"}):
            result = self.model("boann")
        self.assertTrue(result["ok"], self.lines)
        run = self.runs("ndbreach:rundam")[-1]
        self.assertIn("--FLOOD_ENGINE=1", run)
        self.assertIn("--TIER=0", run)
        self.assertNotIn("--LISFLOOD_EXE=", run)
        self.assertNotIn("/opt/lisflood", run)          # the environment's LISFLOOD-FP is not sent with Boann
        self.assertIn(f"FLOOD_ENGINE=1 ({BOANN_LABEL}): the Runner runs Boann", self.text())

    def test_the_default_sends_no_flood_engine(self):
        with mock.patch.dict(os.environ, {"FAKE_FLOOD_ENGINE": "new"}):
            for model in ("lisflood", "builtin", "anuga"):
                result = self.model(model)
                self.assertTrue(result["ok"], self.lines)
                self.assertNotIn("--FLOOD_ENGINE=", self.runs("ndbreach:rundam")[-1], model)

    def test_a_runner_without_flood_engine_is_not_started(self):
        result = self.model("boann")
        self.assertFalse(result["ok"])
        self.assertTrue(result["stopped"])
        self.assertEqual(self.runs("rundam"), [])
        self.assertIn("too old for Boann: it has no Flood engine choice. DamSafety Runner 3.44.0 or later",
                      self.text())

    def test_a_runner_before_the_boann_label_is_not_started(self):
        # 3.29.0-3.43.x had FLOOD_ENGINE with "Apple GPU" labels: no option is guessed by its index.
        with mock.patch.dict(os.environ, {"FAKE_FLOOD_ENGINE": "old"}):
            result = self.model("boann")
        self.assertFalse(result["ok"])
        self.assertEqual(self.runs("rundam"), [])
        self.assertIn('no option that starts "Boann, fast ("', self.text())

    def test_the_current_runners_reworded_option_is_found(self):
        # Test on the current plugins 2026-12-30: DamSafety Runner 3.199.0 says "Boann, fast (ACC local inertial; Mac
        # GPU, OpenCL GPU or any CPU)". The desk looked for the 3.44.0 wording whole and did not start the run.
        with mock.patch.dict(os.environ, {"FAKE_FLOOD_ENGINE": "current"}):
            result = self.model("boann")
        self.assertTrue(result["ok"], self.lines)
        self.assertIn("--FLOOD_ENGINE=1", self.runs("ndbreach:rundam")[-1])
        self.assertIn("FLOOD_ENGINE=1 (Boann, fast (ACC local inertial; Mac GPU, OpenCL GPU or any CPU)): the Runner "
                      "runs Boann", self.text())

    def test_every_solver_is_found_in_the_current_runners_list(self):
        with mock.patch.dict(os.environ, {"FAKE_FLOOD_ENGINE": "current"}):
            for solver, index in (("fast", "1"), ("shock", "2"), ("auto", "7")):
                result = self.model("boann", {**DAM, "boannSolver": solver})
                self.assertTrue(result["ok"], self.lines)
                self.assertIn(f"--FLOOD_ENGINE={index}", self.runs("ndbreach:rundam")[-1], solver)

    def test_fast_on_a_quadtree_is_never_taken_for_fast(self):
        with mock.patch.dict(os.environ, {"FAKE_FLOOD_ENGINE": "quadtree_first"}):
            result = self.model("boann")
        self.assertTrue(result["ok"], self.lines)
        self.assertIn("--FLOOD_ENGINE=2", self.runs("ndbreach:rundam")[-1])

    def test_the_runner_cli_gets_the_gpu_word(self):
        dam = {**DAM, "lisflood": {"pointX": 600000, "pointY": 5200000}}
        with mock.patch.dict(os.environ, {"DAMIT_ND_CLI": str(self.cli)}):
            result = self.model("boann", dam)
            self.assertTrue(result["ok"], self.lines)
            config = json.loads((Path(result["folder"]) / "runner_config.json").read_text(encoding="utf-8"))
            self.assertEqual(config["model"], {"tier": "lisflood", "lisflood_exe": "gpu", "elev_datum": "NAVD88"})
            self.assertIn('Boann: model.lisflood_exe "gpu"', self.text())
            result = self.model("lisflood", dam)
            config = json.loads((Path(result["folder"]) / "runner_config.json").read_text(encoding="utf-8"))
            # Field test 2026-12-01: LISFLOOD-FP goes by the path the engine gate checked (here the fake one).
            self.assertEqual(config["model"], {"tier": "lisflood", "elev_datum": "NAVD88",
                                               "lisflood_exe": os.environ["NDBREACH_LISFLOOD"]})
        self.assertEqual(self.runs("rundam"), [])

    def test_a_runner_cli_that_does_not_know_boann_is_named(self):
        # ndbreach_cli.py before 3.29.0 reads "gpu" as a path beside itself and stops.
        dam = {**DAM, "lisflood": {"pointX": 600000, "pointY": 5200000}}
        out = "no LISFLOOD-FP executable: model.lisflood_exe names no file. Found: '/x/gpu'"
        with mock.patch.dict(os.environ, {"DAMIT_ND_CLI": str(self.cli), "FAKE_CLI_OUT": out}):
            result = self.model("boann", dam)
        self.assertFalse(result["ok"])
        self.assertIn('This runner CLI does not know Boann: model.lisflood_exe "gpu" needs ndbreach_cli.py 3.29.0 or '
                      "later", self.text())


class SolverTests(Base):
    """Boann's solver (qgis_run.BOANN_SOLVERS; PierreD, 2026-11-30): fast stays the default, each other solver is asked
    for by its option text (ND) or engine word (DamIT rundam, the runner CLI), never guessed."""

    def nd_model(self, dam: dict) -> dict:
        dem = self.root / "dem.tif"
        dem.write_bytes(b"x")
        with mock.patch.dict(os.environ, {"FAKE_FLOOD_ENGINE": "new"}), profile_scope("nd"):
            return qr.run_model({**dam, "demPath": str(dem)}, ANALYSIS, str(self.root / "work"), self.log,
                                model="boann")

    def test_each_solver_sends_its_own_flood_engine_option(self):
        for solver, index in (("fast", "1"), ("shock", "2"), ("auto", "7")):
            result = self.nd_model({**DAM, "boannSolver": solver})
            self.assertTrue(result["ok"], self.lines)
            self.assertIn(f"--FLOOD_ENGINE={index}", self.runs("ndbreach:rundam")[-1], solver)

    def test_an_unknown_or_missing_solver_is_fast(self):
        self.assertEqual(qr.boann_solver({}), "fast")
        self.assertEqual(qr.boann_solver({"boannSolver": "dg2"}), "fast")
        self.assertEqual(qr.boann_solver({"boannSolver": " Shock "}), "shock")
        # the retired sub-grid channel solver (Boann 8.8.0) is no longer offered: a saved one runs fast
        self.assertEqual(qr.boann_solver({"boannSolver": "subgrid"}), "fast")
        result = self.nd_model({**DAM, "boannSolver": "dg2"})
        self.assertTrue(result["ok"], self.lines)
        self.assertIn("--FLOOD_ENGINE=1", self.runs("ndbreach:rundam")[-1])
        self.assertIn("Boann solver: fast (LISFLOOD-FP's ACC scheme) (the default).", self.text())

    def test_damit_rundam_gets_the_solver_word(self):
        result = qr.run_model({**DAM, "boannSolver": "shock"}, ANALYSIS, str(self.work_with_dem()), self.log,
                              model="boann")
        self.assertTrue(result["ok"], self.lines)
        self.assertIn("--LISFLOOD_EXE=gpu-fv", self.runs("damit_run:rundam")[-1])
        self.assertIn("LISFLOOD_EXE=gpu-fv: the Runner runs Boann", self.text())

    def test_the_runner_cli_gets_the_solver_word(self):
        dam = {**DAM, "boannSolver": "shock", "lisflood": {"pointX": 600000, "pointY": 5200000}}
        dem = self.root / "dem.tif"
        dem.write_bytes(b"x")
        with mock.patch.dict(os.environ, {"DAMIT_ND_CLI": str(self.cli)}), profile_scope("nd"):
            result = qr.run_model({**dam, "demPath": str(dem)}, ANALYSIS, str(self.root / "work"), self.log,
                                  model="boann")
        self.assertTrue(result["ok"], self.lines)
        config = json.loads((Path(result["folder"]) / "runner_config.json").read_text(encoding="utf-8"))
        self.assertEqual(config["model"], {"tier": "lisflood", "lisflood_exe": "gpu-fv", "elev_datum": "NAVD88"})

    def test_the_runner_cli_gets_the_run_settings_it_has_keys_for(self):
        # ndbreach_cli.py takes cell_size_m and max_iterations; it has no longest-duration key, so that one is
        # named in the log as not sent. Values equal to its defaults are not written.
        dem = self.root / "dem.tif"
        dem.write_bytes(b"x")
        cases = (({"cellSizeM": 5, "maxRuns": 3, "durationMaxHr": 48}, {"cell_size_m": 5.0, "max_iterations": 3}),
                 ({"cellSizeM": 4, "maxRuns": 6}, {}),
                 # the DWR Runner starts on 4 m cells (3.136.0), so a typed 10 m is sent
                 ({"cellSizeM": 10, "maxRuns": 6}, {"cell_size_m": 10.0}))
        for box, extra in cases:
            self.lines.clear()
            dam = {**DAM, "demPath": str(dem), "lisflood": {"pointX": 600000, "pointY": 5200000, **box}}
            with mock.patch.dict(os.environ, {"DAMIT_ND_CLI": str(self.cli)}), profile_scope("nd"):
                result = qr.run_model(dam, ANALYSIS, str(self.root / "work"), self.log, model="boann")
            self.assertTrue(result["ok"], self.lines)
            config = json.loads((Path(result["folder"]) / "runner_config.json").read_text(encoding="utf-8"))
            self.assertEqual(config["model"],
                             {"tier": "lisflood", "lisflood_exe": "gpu", "elev_datum": "NAVD88", **extra})
            self.assertEqual("Longest duration 48 h was not sent" in self.text(), "durationMaxHr" in box)

    def test_the_damit_runner_cli_gets_no_run_settings_and_says_so(self):
        dem = self.root / "dem.tif"
        dem.write_bytes(b"x")
        cli = self.root / "damit_cli.py"
        cli.write_text(self.cli.read_text(encoding="utf-8"), encoding="utf-8")
        dam = {**DAM, "demPath": str(dem), "lisflood": {"pointX": 600000, "pointY": 5200000, "maxRuns": 3}}
        with mock.patch.dict(os.environ, {"DAMIT_CLI": str(cli)}):
            result = qr.run_model(dam, ANALYSIS, str(self.root / "work"), self.log, model="lisflood")
        self.assertTrue(result["ok"], self.lines)
        config = json.loads((Path(result["folder"]) / "runner_config.json").read_text(encoding="utf-8"))
        self.assertNotIn("max_iterations", config["model"])
        self.assertIn("are not sent to the DamIT runner CLI", self.text())

    def test_a_solver_the_runner_does_not_list_is_not_started(self):
        # A Runner before 3.44.0's labels: the shock-capturing option is not found, so nothing runs in its place.
        dem = self.root / "dem.tif"
        dem.write_bytes(b"x")
        with mock.patch.dict(os.environ, {"FAKE_FLOOD_ENGINE": "old"}), profile_scope("nd"):
            result = qr.run_model({**DAM, "boannSolver": "shock", "demPath": str(dem)}, ANALYSIS,
                                  str(self.root / "work"), self.log, model="boann")
        self.assertFalse(result["ok"])
        self.assertEqual(self.runs("rundam"), [])
        self.assertIn('no option that starts "Boann, shock-capturing (HLLC"', self.text())

    def test_the_solver_is_ignored_for_the_other_models(self):
        result = qr.run_model({**DAM, "boannSolver": "shock"}, ANALYSIS, str(self.work_with_dem()), self.log)
        self.assertTrue(result["ok"], self.lines)
        run = self.runs("damit_run:rundam")[-1]
        self.assertNotIn("--LISFLOOD_EXE=", run)
        self.assertNotIn("Boann", self.text())

    def test_run_settings_from_the_panel_reach_the_runner(self):
        dam = {**DAM, "lisflood": {"maxRuns": 3, "durationMaxHr": 48}}
        result = qr.run_model(dam, ANALYSIS, str(self.work_with_dem()), self.log)
        self.assertTrue(result["ok"], self.lines)
        run = self.runs("damit_run:rundam")[-1]
        self.assertIn("--MAX_RUNS=3", run)
        self.assertIn("--DURATION_MAX_HR=48.0", run)


class NdScreeningTests(Base):
    def test_boann_screening_writes_engine_4(self):
        with profile_scope("nd"):
            result = qr.run_screening(DAM, ANALYSIS, str(self.root / "work"), self.log, screen_engine="boann")
        self.assertTrue(result["ok"], self.lines)
        self.assertTrue(self.runs("nddam:runchain"))
        settings = self.settings()
        self.assertEqual(settings["engine"], 4)
        self.assertEqual(settings["engine2d"], "gpu")   # DamIT Screener's key; DamSafety Screening ignores it
        self.assertIn('Screening flood engine: Boann, chosen in the desk (settings "engine": 4', self.text())

    def test_the_default_nd_screening_names_no_engine(self):
        with profile_scope("nd"):
            result = qr.run_screening(DAM, ANALYSIS, str(self.root / "work"), self.log)
        self.assertTrue(result["ok"], self.lines)
        self.assertFalse({"engine", "engine2d"} & set(self.settings()))

    def test_a_failed_boann_chain_says_how_to_screen_without_it(self):
        with mock.patch.dict(os.environ, {"FAKE_CHAIN_OUT": "step 7 failed: The GPU engine cannot run here"}):
            with profile_scope("nd"):
                result = qr.run_screening(DAM, ANALYSIS, str(self.root / "work"), self.log, screen_engine="boann")
        self.assertFalse(result["ok"])
        self.assertIn("DamSafety Screening 0.21.0 added it", self.text())
        self.assertIn("choose the built-in screening engine", self.text())


if __name__ == "__main__":
    unittest.main()
