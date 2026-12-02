"""The flood engines on this computer (engines.py; PierreD, 2026-12-01: "default to boann. build all recommendations"):
LISFLOOD-FP, ANUGA, Boann and HEC-RAS status, the Install / Locate jobs, the flood model's pre-run gate, and the
engines block of Check QGIS hand-off. Fake engines, a fake qgis_process and a fake suite package; nothing real is
installed or run.

    python3 app/desktop/tests/test_engines.py
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

DESKTOP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(DESKTOP))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import damit_desktop.__main__ as m  # noqa: E402
import damit_desktop.qgis_run as qr  # noqa: E402
from damit_desktop import engines  # noqa: E402
from damit_desktop.profile import profile_scope  # noqa: E402
from fakeproc import FAKE_ANUGA_PYTHON, FAKE_LISFLOOD, write_exe  # noqa: E402
from test_boann_choice import ANALYSIS, DAM, Base  # noqa: E402

NOT_LISFLOOD = """#!/usr/bin/env python3
print("LISFLOOD-FP 8.3")
"""
CONDA_BASES = engines.conda_bases             # the real one (the tests below replace it to hide this computer's)
BAD_ANUGA = """#!/usr/bin/env python3
import sys
sys.stderr.write("ModuleNotFoundError: No module named 'anuga'\\n")
sys.exit(1)
"""


class Isolated(unittest.TestCase):
    """No engine of this computer's is seen: no LISFLOOD-FP / ANUGA variables, no conda base, nothing on PATH."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.settings = self.root / "settings" / "damit-desk-settings.json"
        env = {k: "" for k in ("DAMIT_LISFLOOD_EXE", "LISFLOOD_EXE", "NDBREACH_LISFLOOD", "NDBREACH_ANUGA_PYTHON",
                               "DAMIT_RUN_ANUGA_PYTHON", "DAMIT_SUITE_PACKAGE", "DAMSUITE_PACKAGE", "DAMSUITE_SANDBOX")}
        env["DAMSUITE_PREFIX"] = str(self.root / "suite")
        env["HOME"] = env["USERPROFILE"] = str(self.root / "home")
        for patch in (mock.patch.dict(os.environ, env), mock.patch.object(engines, "conda_bases", return_value=[]),
                      mock.patch.object(engines.shutil, "which", return_value=None)):
            patch.start()
            self.addCleanup(patch.stop)
        with engines._LOCK:
            engines._VERIFIED.clear()
        self.addCleanup(self.tmp.cleanup)
        self.lines: list[str] = []

    def log(self, line):
        self.lines.append(str(line))

    def text(self) -> str:
        return "\n".join(self.lines)

    def exe(self, name: str, text: str) -> str:
        return str(write_exe(self.root / name, text))


class LisfloodStatusTests(Isolated):
    def test_none_is_missing_with_the_install_fix(self):
        st = engines.lisflood_status(self.settings)
        self.assertEqual((st["found"], st["ok"], st["fix"]), (False, False, "install_lisflood"))
        self.assertIn("not installed", st["problem"])

    def test_a_patched_build_runs_and_is_reported(self):
        path = self.exe("lisflood", FAKE_LISFLOOD)
        with mock.patch.dict(os.environ, {"NDBREACH_LISFLOOD": path}):
            st = engines.lisflood_status(self.settings)
        self.assertTrue(st["ok"], st)
        self.assertEqual((st["path"], st["where"], st["version"]),
                         (path, "NDBREACH_LISFLOOD", "LISFLOOD-FP 8.3 (fake)"))
        self.assertIsNone(st["fix"])

    def test_a_build_without_the_runner_patch_is_named(self):
        path = self.exe("lisflood", NOT_LISFLOOD)
        with mock.patch.dict(os.environ, {"LISFLOOD_EXE": path}):
            st = engines.lisflood_status(self.settings)
        self.assertFalse(st["ok"])
        self.assertTrue(st["found"])
        self.assertEqual(st["fix"], "locate_lisflood")
        self.assertIn("no inittm_depth marker", st["problem"])

    def test_the_desk_setting_comes_first_and_missing_files_are_passed_over(self):
        good = self.exe("lisflood", FAKE_LISFLOOD)
        engines.save_setting(self.settings, "lisflood", good)
        gone = {"DAMIT_LISFLOOD_EXE": str(self.root / "gone.exe"), "LISFLOOD_EXE": "builtin"}
        with mock.patch.dict(os.environ, gone):
            cands = engines.lisflood_candidates(self.settings)
            st = engines.lisflood_status(self.settings)
        self.assertEqual(cands[0], (good, "the desk's setting (Locate / Install)"))
        self.assertNotIn("builtin", [p for p, _ in cands])          # an engine word is not a path
        self.assertEqual(st["path"], good)
        engines.save_setting(self.settings, "lisflood", None)
        with mock.patch.dict(os.environ, {"DAMIT_LISFLOOD_EXE": str(self.root / "gone.exe")}):
            st = engines.lisflood_status(self.settings)
        self.assertFalse(st["found"])
        self.assertTrue(any("gone.exe" in t for t in st["tried"]), st)

    def test_the_suite_bin_folder_and_the_qgis_profile_setting(self):
        bin_dir = self.root / "suite" / "bin"
        bin_dir.mkdir(parents=True)
        cands = engines.lisflood_candidates(self.settings)
        self.assertIn((str(bin_dir / engines.lisflood_name()), "the suite's bin folder"), cands)
        profile = self.root / "profile"
        (profile / "QGIS").mkdir(parents=True)
        (profile / "QGIS" / "QGIS3.ini").write_text(
            "[Processing]\nConfiguration\\NDBREACH_LISFLOOD_EXE=C:\\\\ds\\\\s\\\\bin\\\\lisflood.exe\n"
            "[ndsuite]\nlisflood_exe=C:\\\\x\\\\lisflood.exe\n", encoding="utf-8")
        cands = engines.lisflood_candidates(self.settings, profile_dir=profile)
        profile_rows = [p for p, w in cands if w == "the QGIS profile's Runner setting"]
        self.assertEqual(profile_rows, ["C:\\x\\lisflood.exe", "C:\\ds\\s\\bin\\lisflood.exe"])

    def test_a_changed_file_is_tested_again(self):
        path = self.exe("lisflood", NOT_LISFLOOD)
        self.assertFalse(engines.verify_lisflood(path)["ok"])
        Path(path).write_text(Path(self.exe("lisflood2", FAKE_LISFLOOD)).read_text(encoding="utf-8") + "\n# longer\n",
                              encoding="utf-8")
        self.assertTrue(engines.verify_lisflood(path)["ok"])


class AnugaStatusTests(Isolated):
    def test_none_is_missing_with_the_install_fix(self):
        st = engines.anuga_status(self.settings)
        self.assertEqual((st["found"], st["ok"], st["fix"]), (False, False, "install_anuga"))

    def test_an_interpreter_that_imports_anuga(self):
        py = self.exe("anuga_python", FAKE_ANUGA_PYTHON)
        with mock.patch.dict(os.environ, {"DAMIT_RUN_ANUGA_PYTHON": py}):
            st = engines.anuga_status(self.settings)
        self.assertTrue(st["ok"], st)
        self.assertEqual(st["where"], "DAMIT_RUN_ANUGA_PYTHON")

    def test_one_that_does_not_is_named_with_the_locate_fix(self):
        py = self.exe("anuga_python", BAD_ANUGA)
        with mock.patch.dict(os.environ, {"NDBREACH_ANUGA_PYTHON": py}):
            st = engines.anuga_status(self.settings)
        self.assertFalse(st["ok"])
        self.assertEqual(st["fix"], "locate_anuga")
        self.assertIn("No module named 'anuga'", st["problem"])

    def test_the_fast_status_checks_in_the_background_then_answers_from_the_cache(self):
        py = self.exe("anuga_python", FAKE_ANUGA_PYTHON)
        with mock.patch.dict(os.environ, {"NDBREACH_ANUGA_PYTHON": py}):
            first = engines.anuga_status(self.settings, wait=False)
            engines.wait_idle(30)
            second = engines.anuga_status(self.settings, wait=False)
        self.assertIsNone(first["ok"])
        self.assertTrue(first["checking"])
        self.assertTrue(second["ok"])
        self.assertNotIn("checking", second)

    def test_the_conda_base_of_this_python_and_the_sandbox(self):
        base = self.root / "miniforge3"
        (base / "envs" / "ndqgis").mkdir(parents=True)
        sandbox = self.root / "suite" / "miniforge3"
        sandbox.mkdir(parents=True)
        bases = CONDA_BASES({"DAMSUITE_PREFIX": str(self.root / "suite")}, str(base / "envs" / "ndqgis"))
        self.assertEqual(bases, [base, sandbox])
        self.assertEqual(CONDA_BASES({}, str(self.root / "no-env")), [])


class BoannAndHecrasTests(Isolated):
    def plugins(self, versions: dict, boann_in: str | None) -> Path:
        profile = self.root / "profile"
        for name, version in versions.items():
            folder = profile / "python" / "plugins" / name
            folder.mkdir(parents=True, exist_ok=True)
            (folder / "metadata.txt").write_text(f"[general]\nname={name}\nversion={version}\n", encoding="utf-8")
        if boann_in:
            (profile / "python" / "plugins" / boann_in / "boann").mkdir(parents=True)
        return profile

    def test_the_nd_plugins_carry_boann(self):
        profile = self.plugins({"DamSafety_Runner": "3.105.0", "DamSafety_Screening": "0.65.0",
                                "DamSafety_Core": "1.16.0"}, "DamSafety_Core")
        st = engines.boann_status("nd", profile, platform="darwin")
        self.assertTrue(st["ok"], st)
        self.assertEqual(st["plugins"], {"DamSafety Runner": "3.105.0", "DamSafety Screening": "0.65.0"})

    def test_boann_that_cannot_run_here_is_not_ready(self):
        # e2e 2026-12-01: a Windows PC whose plugins came from git (no prebuilt/ CPU build) and with no C++ compiler.
        # The desk said "Boann ready"; the screening's preflight then refused it. Now the desk says so first.
        profile = self.plugins({"DamSafety_Runner": "3.105.0", "DamSafety_Screening": "0.65.0"}, "DamSafety_Core")
        st = engines.boann_status("nd", profile, platform="win32", machine="AMD64", environ={"PATH": ""})
        self.assertFalse(st["ok"], st)
        self.assertTrue(st["carried"])
        self.assertIn("no CPU build of Boann in the plugins for windows-x64", st["problem"])
        self.assertIn("LISFLOOD-FP", st["problem"])

    def test_boann_with_a_shipped_cpu_build_or_a_compiler_is_ready(self):
        profile = self.plugins({"DamSafety_Runner": "3.105.0", "DamSafety_Screening": "0.65.0"}, "DamSafety_Core")
        prebuilt = profile / "python" / "plugins" / "DamSafety_Core" / "boann" / "hydro" / "prebuilt" / "windows-x64"
        prebuilt.mkdir(parents=True)
        (prebuilt / "boann_flood_cpu_0123abcd_omp.dll").write_bytes(b"MZ")
        st = engines.boann_status("nd", profile, platform="win32", machine="AMD64", environ={"PATH": ""})
        self.assertTrue(st["ok"], st)
        self.assertIn("windows-x64", st["device"])
        linux = engines.boann_status("nd", profile, platform="linux", machine="x86_64", environ={"PATH": ""})
        self.assertFalse(linux["ok"], linux)  # the Windows build does not run on Linux
        with mock.patch.object(engines.shutil, "which", side_effect=lambda c, path=None: "/usr/bin/g++" if c == "g++"
                               else None):
            self.assertTrue(engines.boann_status("nd", profile, platform="linux", machine="x86_64")["ok"])

    def test_the_flood_model_gate_stops_boann_that_cannot_run(self):
        profile = self.plugins({"DamSafety_Runner": "3.105.0", "DamSafety_Screening": "0.65.0"}, "DamSafety_Core")
        lines: list[str] = []
        with mock.patch.object(engines.sys, "platform", "win32"):
            stop = qr._boann_gate("nd", lines.append, profile_dir=profile)
        self.assertEqual(stop["fix"], engines.FIX_CHOOSE_LISFLOOD)
        self.assertIn("Boann cannot run here", stop["engineProblem"])
        self.assertIn("The flood model was not started", lines[-1])
        with mock.patch.object(engines.sys, "platform", "darwin"):
            self.assertIsNone(qr._boann_gate("nd", lines.append, profile_dir=profile))

    def test_an_old_runner_is_named(self):
        profile = self.plugins({"damit_runner": "0.7.2", "damit_screener": "0.3.9"}, "damit_runner")
        st = engines.boann_status("us", profile)
        self.assertFalse(st["ok"])
        self.assertIn("DamIT Runner 0.7.15 or later (installed: 0.7.2)", st["problem"])

    def test_the_boann_versions_match_the_hand_off_messages(self):
        def first(profile: str) -> str:
            return ".".join(map(str, engines.BOANN_PLUGINS[profile][0][1]))

        self.assertEqual(qr.ND_RUNNER_BOANN, "DamSafety Runner " + first("nd"))
        self.assertEqual(qr.US_RUNNER_BOANN, "DamIT Runner " + first("us"))

    def test_unknown_plugins_folder(self):
        self.assertIsNone(engines.boann_status("nd", None)["ok"])

    def test_hecras_on_windows_is_found_but_off(self):
        ras = self.root / "pf86" / "HEC" / "HEC-RAS" / "6.6"
        ras.mkdir(parents=True)
        (ras / "Ras.exe").write_bytes(b"MZ")
        st = engines.hecras_status({}, "win32", [str(self.root / "pf86"), str(self.root / "pf")])
        self.assertEqual([v["version"] for v in st["versions"]], ["6.6"])
        self.assertFalse(st["usable"])
        self.assertIn(engines.HECRAS_LINUX_ONLY, st["reason"])
        self.assertIn("HEC-RAS 6.6 is installed", st["reason"])

    def test_hecras_on_linux_reads_the_runner_variables(self):
        st = engines.hecras_status({"NDBREACH_HECRAS_WINEPREFIX": "/w"}, "linux")
        self.assertEqual(st["env"], {"NDBREACH_HECRAS_WINEPREFIX": True, "NDBREACH_HECRAS_WINDOWS_DIR": False,
                                     "NDBREACH_HECRAS_LINUX_DIR": False})
        self.assertFalse(st["usable"])
        self.assertIn("NDBREACH_HECRAS_LINUX_DIR", st["reason"])
        self.assertTrue(engines.hecras_status({"NDBREACH_HECRAS_WINEPREFIX": "/w", "NDBREACH_HECRAS_LINUX_DIR": "/l"},
                                              "linux")["usable"])
        self.assertIn("no macOS build", engines.hecras_status({}, "darwin")["reason"])


class LocateTests(Isolated):
    def test_locate_keeps_a_working_lisflood_and_every_run_sends_it(self):
        path = self.exe("lisflood", FAKE_LISFLOOD)
        r = engines.locate_lisflood(path, self.settings, self.log)
        self.assertTrue(r["ok"], self.lines)
        self.assertEqual(engines.read_setting(self.settings, "lisflood"), path)
        self.assertEqual(r["engine"]["path"], path)
        with mock.patch.object(qr, "DESK_SETTINGS_FILE", self.settings):
            run = qr.runner_settings({})
            self.assertEqual(run["LISFLOOD_EXE"], path)
            self.assertIn("Locate / Install LISFLOOD-FP", run["exe_how"])
            # A dam record's own exe still wins.
            self.assertEqual(qr.runner_settings({"lisflood": {"exe": "/x/lf"}})["LISFLOOD_EXE"], "/x/lf")
        self.assertEqual(engines.run_env(self.settings, None, {})["NDBREACH_LISFLOOD"], path)
        self.assertIsNone(engines.run_env(None, None, {}))

    def test_locate_keeps_the_other_settings(self):
        self.settings.parent.mkdir(parents=True)
        self.settings.write_text(json.dumps({"export_dir": "/e", "dem_path": "/d.tif"}), encoding="utf-8")
        engines.locate_lisflood(self.exe("lisflood", FAKE_LISFLOOD), self.settings, self.log)
        data = json.loads(self.settings.read_text(encoding="utf-8"))
        self.assertEqual((data["export_dir"], data["dem_path"]), ("/e", "/d.tif"))

    def test_locate_refuses_what_is_not_lisflood(self):
        r = engines.locate_lisflood(self.exe("lisflood", NOT_LISFLOOD), self.settings, self.log)
        self.assertFalse(r["ok"])
        self.assertEqual(r["fix"], "install_lisflood")
        self.assertIsNone(engines.read_setting(self.settings, "lisflood"))
        self.assertFalse(engines.locate_lisflood("relative/lisflood", self.settings, self.log)["ok"])

    def test_locate_anuga(self):
        py = self.exe("anuga_python", FAKE_ANUGA_PYTHON)
        self.assertTrue(engines.locate_anuga(py, self.settings, self.log)["ok"], self.lines)
        self.assertEqual(engines.read_setting(self.settings, "anuga"), py)
        self.assertEqual(engines.anuga_candidates(self.settings)[0], (py, "the desk's setting (Locate / Install)"))
        r = engines.locate_anuga(self.exe("bad_python", BAD_ANUGA), self.settings, self.log)
        self.assertEqual((r["ok"], r["fix"]), (False, "install_anuga"))
        self.assertEqual(engines.read_setting(self.settings, "anuga"), py)


class PackageTests(Isolated):
    def package(self, lisflood_text: str = FAKE_LISFLOOD, sums: bool = True) -> Path:
        pkg = self.root / "pkg with space"
        folder = pkg / "lisflood" / engines.lisflood_platform()
        folder.mkdir(parents=True)
        src = folder / engines.lisflood_name()
        src.write_text(lisflood_text, encoding="utf-8")
        if sums:
            digest = engines._sha256(src)
            (pkg / "lisflood" / "SHA256SUMS").write_text(
                f"{digest}  {engines.lisflood_platform()}/{engines.lisflood_name()}\n", encoding="utf-8")
        return pkg

    def test_the_install_log_names_the_package(self):
        pkg = self.root / "p"
        pkg.mkdir()
        logs = self.root / "suite" / "logs"
        logs.mkdir(parents=True)
        (logs / "install_20261130_152841.log").write_bytes(
            ("\ufeff**********************\nWindows PowerShell transcript start\nHost Application: powershell "
             f"-NoProfile -ExecutionPolicy Bypass -File {pkg}\\install-all-windows.ps1 -Sandbox C:\\ds\\s -NoAI\n"
             ).encode("utf-8"))
        if os.name != "nt":
            (logs / "install_20261130_152841.log").write_text(f"+ bash {pkg}/install-all.sh --sandbox /s\n")
        self.assertEqual(engines.package_folder(None)[0], pkg)
        self.assertEqual(engines.package_folder(None)[1], "the install log")
        other = self.root / "given"
        other.mkdir()
        self.assertEqual(engines.package_folder(str(other)), (other, "the folder given"))

    @unittest.skipIf(engines.lisflood_platform() is None, "macOS packages carry no LISFLOOD-FP build")
    def test_install_copies_checks_and_keeps_the_package_build(self):
        with mock.patch.object(engines, "lisflood_name", return_value="lisflood.py"):
            pkg = self.package()
            r = engines.install_lisflood({"package": str(pkg)}, self.settings, self.log)
            dest = self.root / "suite" / "bin" / "lisflood.py"
        self.assertTrue(r["ok"], self.lines)
        self.assertTrue(dest.is_file())
        self.assertEqual(engines.read_setting(self.settings, "lisflood"), str(dest))
        self.assertIn("matches its SHA256SUMS", self.text())

    @unittest.skipIf(engines.lisflood_platform() is None, "macOS packages carry no LISFLOOD-FP build")
    def test_install_refuses_a_damaged_copy(self):
        with mock.patch.object(engines, "lisflood_name", return_value="lisflood.py"):
            pkg = self.package()
            (pkg / "lisflood" / "SHA256SUMS").write_text(f"{'0' * 64}  {engines.lisflood_platform()}/lisflood.py\n",
                                                          encoding="utf-8")
            r = engines.install_lisflood({"package": str(pkg)}, self.settings, self.log)
        self.assertFalse(r["ok"])
        self.assertIn("does not match the package's SHA256SUMS", self.text())
        self.assertFalse((self.root / "suite" / "bin").exists())

    def test_install_without_a_package_asks_for_one(self):
        with mock.patch.object(engines, "lisflood_platform", return_value="windows-x64"):
            r = engines.install_lisflood({}, self.settings, self.log)
        self.assertEqual((r["ok"], r["needs"]), (False, "package"))
        self.assertIn("Give the package folder", self.text())

    def test_on_a_mac_install_points_at_the_suite_installer(self):
        pkg = self.root / "pkg"
        pkg.mkdir()
        with mock.patch.object(engines, "lisflood_platform", return_value=None):
            r = engines.install_lisflood({"package": str(pkg)}, self.settings, self.log)
        self.assertFalse(r["ok"])
        self.assertIn("builds LISFLOOD-FP 8.3 with the Runner patch from source", self.text())
        self.assertIn(str(pkg / "install-all.sh"), self.text())

    def anuga_package(self) -> Path:
        pkg = self.root / "pkg"
        plat = engines.conda_platform()
        files = pkg / "offline" / "conda" / plat
        (files / plat).mkdir(parents=True)
        (files / "noarch").mkdir()
        lines = ["# ndanuga test lock"]
        for sub, name in ((plat, "anuga-4.1.0-0.conda"), ("noarch", "gmsh-4.15-0.conda")):
            (files / sub / name).write_bytes(name.encode())
            lines.append(f"https://conda.anaconda.org/conda-forge/{sub}/{name} {engines._sha256(files / sub / name)} "
                         "0123abcd")
        (pkg / "locks" / plat).mkdir(parents=True)
        (pkg / "locks" / plat / "ndanuga.lock").write_text("\n".join(lines) + "\n", encoding="utf-8")
        return pkg

    def test_install_anuga_refuses_without_the_downloaded_packages(self):
        pkg = self.root / "pkg"
        pkg.mkdir()
        r = engines.install_anuga({"package": str(pkg)}, self.settings, self.log, run=None)
        self.assertEqual((r["ok"], r["needs"]), (False, "download"))
        self.assertIn("needs the suite downloader first", self.text())

    def test_install_anuga_runs_the_installers_offline_step(self):
        pkg = self.anuga_package()
        base = self.root / "suite" / "miniforge3"
        base.mkdir(parents=True)
        (self.root / "suite" / "conda-pkgs").mkdir()
        mamba = base / "mamba"
        mamba.write_text("", encoding="utf-8")
        seen = {}

        def fake_run(cmd, log, timeout=None, cancel=None, env=None):
            seen.update(cmd=cmd, env=env, spec=Path(cmd[-1]).read_text(encoding="utf-8"))
            target = Path(cmd[cmd.index("-p") + 1])
            (target / "conda-meta").mkdir(parents=True)
            write_exe(target / "python.py", FAKE_ANUGA_PYTHON)
            log("Transaction finished")
            return 0, ""

        with mock.patch.object(engines, "conda_bases", return_value=[base]), \
                mock.patch.object(engines, "find_mamba", return_value=mamba), \
                mock.patch.object(engines, "env_python", side_effect=lambda d: d / "python.py"):
            r = engines.install_anuga({"package": str(pkg)}, self.settings, self.log, run=fake_run)
        self.assertTrue(r["ok"], self.lines)
        self.assertEqual(seen["cmd"][:6], [str(mamba), "create", "-y", "--offline", "-p", str(base / "envs" / "ndanuga")])
        self.assertTrue(seen["spec"].startswith("@EXPLICIT\n"))
        self.assertIn("anuga-4.1.0-0.conda#0123abcd", seen["spec"])
        self.assertIn("file:", seen["spec"])
        self.assertEqual(seen["env"]["CONDA_PKGS_DIRS"], str(self.root / "suite" / "conda-pkgs"))
        self.assertIn("about 355 MB", self.text())
        self.assertEqual(engines.read_setting(self.settings, "anuga"), str(base / "envs" / "ndanuga" / "python.py"))
        self.assertFalse(Path(seen["cmd"][-1]).exists())            # the spec file is removed

    def test_a_cancelled_anuga_install_removes_its_half_made_env(self):
        pkg = self.anuga_package()
        base = self.root / "base"
        base.mkdir()
        cancel = threading.Event()

        def fake_run(cmd, log, timeout=None, cancel=None, env=None):
            (Path(cmd[cmd.index("-p") + 1]) / "conda-meta").mkdir(parents=True)
            cancel.set()
            return qr.STOPPED_CANCEL, ""

        with mock.patch.object(engines, "conda_bases", return_value=[base]), \
                mock.patch.object(engines, "find_mamba", return_value=base / "mamba"):
            r = engines.install_anuga({"package": str(pkg)}, self.settings, self.log, cancel=cancel, run=fake_run)
        self.assertEqual((r["ok"], r["cancelled"]), (False, True))
        self.assertFalse((base / "envs" / "ndanuga").exists())

    def test_install_anuga_refuses_a_damaged_package(self):
        pkg = self.anuga_package()
        plat = engines.conda_platform()
        (pkg / "offline" / "conda" / plat / "noarch" / "gmsh-4.15-0.conda").write_bytes(b"changed")
        base = self.root / "base"
        base.mkdir()
        with mock.patch.object(engines, "conda_bases", return_value=[base]), \
                mock.patch.object(engines, "find_mamba", return_value=base / "mamba"):
            r = engines.install_anuga({"package": str(pkg)}, self.settings, self.log, run=None)
        self.assertFalse(r["ok"])
        self.assertIn("Package damaged (sha256 differs): gmsh-4.15-0.conda", self.text())

    def test_the_package_installer_has_no_only_anuga_switch_yet(self):
        pkg = self.root / "pkg"
        pkg.mkdir()
        (pkg / "install-all-windows.ps1").write_text("param([switch]$Offline)\n", encoding="utf-8")
        self.assertIsNone(engines._only_anuga(pkg))


class GateTests(Base):
    """The flood model's pre-run gate (qgis_run._engine_gate): an engine that is not here stops the run before
    qgis_process starts, with the job that fixes it."""

    def setUp(self):
        super().setUp()
        self.engines_dir = self.root / "engines"
        for patch in (mock.patch.dict(os.environ, {"NDBREACH_LISFLOOD": "", "NDBREACH_ANUGA_PYTHON": "",
                                                   "DAMIT_RUN_ANUGA_PYTHON": ""}),
                      mock.patch.object(engines, "conda_bases", return_value=[]),
                      mock.patch.object(engines.shutil, "which", return_value=None)):
            patch.start()
            self.addCleanup(patch.stop)

    def fake(self, var: str, text: str) -> str:
        path = str(write_exe(self.root / var.lower(), text))
        os.environ[var] = path
        return path

    def model(self, model: str, profile: str = "nd") -> dict:
        dem = self.root / "dem.tif"
        dem.write_bytes(b"x")
        with profile_scope(profile):
            return qr.run_model({**DAM, "demPath": str(dem)}, ANALYSIS, str(self.root / "work"), self.log, model=model)

    def test_nd_without_lisflood_stops_before_qgis_process(self):
        result = self.model("lisflood")
        self.assertFalse(result["ok"])
        self.assertEqual(result["fix"], "install_lisflood")
        self.assertFalse(self.calls.exists(), "qgis_process was called")
        self.assertIn("LISFLOOD-FP is not installed on this computer: use Install LISFLOOD-FP or Locate…, or choose "
                      "Boann", self.text())

    def test_nd_with_a_broken_lisflood_offers_locate(self):
        self.fake("NDBREACH_LISFLOOD", NOT_LISFLOOD)
        result = self.model("lisflood")
        self.assertEqual(result["fix"], "locate_lisflood")
        self.assertIn("does not run here", result["engineProblem"])

    def test_nd_with_lisflood_runs_and_says_the_runner_stops_without_one(self):
        path = self.fake("NDBREACH_LISFLOOD", FAKE_LISFLOOD)
        result = self.model("lisflood")
        self.assertTrue(result["ok"], self.lines)
        self.assertIn(f"LISFLOOD-FP: {path} (LISFLOOD-FP 8.3 (fake); NDBREACH_LISFLOOD).", self.lines)
        self.assertIn("the DamSafety Runner looks for an installed LISFLOOD-FP", self.text())
        self.assertIn("stops with an error when there is none", self.text())
        self.assertNotIn("built-in engine with a warning", self.text())

    def test_us_without_lisflood_runs_with_the_fallback_named(self):
        result = self.model("lisflood", profile="us")
        self.assertTrue(result["ok"], self.lines)
        self.assertIn("falls back to its built-in engine with a warning", self.text())
        self.assertNotIn("stops with an error", self.text())

    def test_boann_and_builtin_need_no_lisflood(self):
        with mock.patch.dict(os.environ, {"FAKE_FLOOD_ENGINE": "new"}):
            self.assertTrue(self.model("boann")["ok"], self.lines)
        self.assertTrue(self.model("builtin")["ok"], self.lines)
        self.assertNotIn("not installed", self.text())

    def test_the_anuga_tier_without_anuga_stops(self):
        self.fake("NDBREACH_LISFLOOD", FAKE_LISFLOOD)
        result = self.model("anuga")
        self.assertEqual(result["fix"], "install_anuga")
        self.assertEqual(self.runs("rundam"), [])
        self.assertIn("ANUGA is not installed on this computer", self.text())

    def test_the_anuga_tier_sends_the_checked_interpreter(self):
        self.fake("NDBREACH_LISFLOOD", FAKE_LISFLOOD)
        py = self.fake("DAMIT_RUN_ANUGA_PYTHON", FAKE_ANUGA_PYTHON)
        with mock.patch.dict(os.environ, {"FAKE_RUNDAM_EXTRA": "ANUGA_PYTHON"}):
            self.assertTrue(self.model("anuga")["ok"], self.lines)
            self.assertIn(f"--ANUGA_PYTHON={py}", self.runs("rundam")[-1])
            self.assertTrue(self.model("lisflood")["ok"], self.lines)
            self.assertNotIn("--ANUGA_PYTHON=", self.runs("rundam")[-1])
        # A rundam whose help lists no ANUGA_PYTHON is not sent one.
        qr._ENUM_HELP.clear()
        self.assertTrue(self.model("anuga")["ok"], self.lines)
        self.assertNotIn("--ANUGA_PYTHON=", self.runs("rundam")[-1])

    def test_the_desk_lisflood_goes_to_rundam(self):
        path = self.fake("LISFLOOD_PROBE", FAKE_LISFLOOD)
        settings = self.root / "desk.json"
        engines.save_setting(settings, "lisflood", path)
        with mock.patch.object(qr, "DESK_SETTINGS_FILE", settings):
            self.assertTrue(self.model("lisflood")["ok"], self.lines)
        self.assertIn(f"--LISFLOOD_EXE={path}", self.runs("rundam")[-1])

    def test_hecras_keeps_its_refusal_and_cites_the_engine_status(self):
        self.fake("NDBREACH_LISFLOOD", FAKE_LISFLOOD)
        result = self.model("hecras")
        self.assertFalse(result["ok"])
        self.assertIn("HEC-RAS 2D is not run by", self.text())
        self.assertIn("Engine status: ", self.text())


class CheckEnginesTests(Base):
    def test_check_reports_the_engines_and_the_lists(self):
        with mock.patch.object(engines, "conda_bases", return_value=[]), \
                mock.patch.dict(os.environ, {"NDBREACH_LISFLOOD": "", "NDBREACH_ANUGA_PYTHON": ""}), \
                mock.patch.object(engines.shutil, "which", return_value=None):
            r = qr.run_check(self.log)
        # The fake qgis_process's help never names the algorithm, so every one reads as missing; none timed out.
        self.assertEqual(r["missing"], [row["algorithm"] for row in r["check"]])
        self.assertIn("damit_run:rundam", r["missing"])
        self.assertEqual(r["timedOut"], [])
        self.assertEqual(set(r["engines"]), {"profile", "boann", "lisflood", "anuga", "hecras"})
        self.assertFalse(r["engines"]["lisflood"]["ok"])
        self.assertIn("Flood engines on this computer:", self.lines)
        self.assertTrue(any(ln.startswith("MISSING LISFLOOD-FP") for ln in self.lines), self.lines)


class ApiTests(Isolated):
    def test_start_job_runs_a_locate_and_keeps_its_result(self):
        path = self.exe("lisflood", FAKE_LISFLOOD)
        with mock.patch.object(m, "SETTINGS_FILE", self.settings):
            job = m.start_job("locate_lisflood", {}, {}, None, options={"path": path})
            snap = self.wait(job["id"])
        self.assertTrue(snap["ok"], snap["log"])
        self.assertEqual(snap["engine"]["path"], path)
        self.assertEqual(engines.read_setting(self.settings, "lisflood"), path)

    def test_a_failed_job_carries_the_fix(self):
        with mock.patch.object(m, "SETTINGS_FILE", self.settings):
            snap = self.wait(m.start_job("locate_anuga", {}, {}, None, options={"path": self.exe("bad", BAD_ANUGA)})["id"])
        self.assertFalse(snap["ok"])
        self.assertEqual(snap["fix"], "install_anuga")

    def test_the_engine_jobs_have_post_paths_and_defaults_are_boann(self):
        self.assertEqual(set(m.ENGINE_JOBS), {"locate_lisflood", "install_lisflood", "locate_anuga", "install_anuga"})
        self.assertTrue(all(p.startswith("/api/engines/") for p in m.ENGINE_JOBS.values()))
        import inspect
        params = inspect.signature(m.start_job).parameters
        self.assertEqual((params["model"].default, params["screen_engine"].default), ("boann", "boann"))

    def wait(self, job_id: str) -> dict:
        import time
        for _ in range(500):
            snap = m.job_snapshot(job_id)
            if snap and snap["done"]:
                return snap
            time.sleep(0.02)
        self.fail("the job did not finish")


if __name__ == "__main__":
    unittest.main()
