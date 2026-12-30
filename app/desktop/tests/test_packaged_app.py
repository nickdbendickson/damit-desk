"""The packaged Mac app: what differs from a checkout (run.py, selftest.py, the suite's Python and gdalwarp, the build files)."""

from __future__ import annotations

import io
import os
import re
import shutil
import ssl
import subprocess
import sys
import tempfile
import types
import unittest
import urllib.error
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
DESKTOP = HERE.parent
ROOT = DESKTOP.parents[1]
sys.path.insert(0, str(DESKTOP))

import run  # noqa: E402
from damit_desktop import localdem, selftest  # noqa: E402
from damit_desktop import qgis_run as qr  # noqa: E402


def script(path: Path, text: str = "#!/bin/sh\n") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    path.chmod(0o755)
    return path


class StartTests(unittest.TestCase):
    def test_a_checkout_is_left_alone(self):
        with mock.patch.dict(sys.modules, {"truststore": None}), mock.patch.object(run.os, "chdir") as chdir:
            run.prepare_packaged_app()
        chdir.assert_not_called()

    def test_the_app_uses_the_systems_certificates_and_leaves_the_root_folder(self):
        store = types.SimpleNamespace(inject_into_ssl=mock.Mock())
        with mock.patch.dict(sys.modules, {"truststore": store}), mock.patch.object(run.os, "chdir") as chdir, \
                mock.patch.object(sys, "frozen", True, create=True):
            run.prepare_packaged_app()
        store.inject_into_ssl.assert_called_once_with()
        chdir.assert_called_once_with(os.path.expanduser("~"))


    def test_a_thread_waiting_on_the_closed_window_does_not_keep_the_desk_running(self):
        code = ("import sys, threading; sys.path.insert(0, sys.argv[1]); import run; "
                "threading.Thread(target=threading.Event().wait).start(); "
                "threading.Timer(0.3, print, ['written']).start(); run.leave(3, 1.5)")
        out = subprocess.run([sys.executable, "-c", code, str(DESKTOP)], capture_output=True, text=True, timeout=30)
        # the export under way is finished; the endless wait is not waited for
        self.assertEqual((out.returncode, out.stdout.strip()), (3, "written"), out.stderr)


@unittest.skipIf(os.name == "nt", "the suite's shell launchers")
class SuiteToolsTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.bin = self.root / "my envs" / "ndqgis" / "bin"
        self.exe = script(self.bin / "qgis_process")
        # as suite_install/install-all.sh writes it (printf %q)
        self.launcher = script(self.root / "qgis-process-damit.sh",
                               "#!/bin/bash\n# qgis_process (conda env ndqgis)\nexport QGIS_CUSTOM_CONFIG_PATH=/x/qgis-process/damit\n"
                               f"exec {str(self.exe).replace(' ', chr(92) + ' ')} \"$@\"\n")
        for patch in (mock.patch.dict(os.environ, {"QGIS_PROCESS": str(self.launcher), "DAMIT_PYTHON": ""}),
                      mock.patch.object(qr, "_env_has_qgis", return_value=False)):
            patch.start()
            self.addCleanup(patch.stop)

    def test_the_launcher_names_the_suites_folder(self):
        self.assertEqual(qr.qgis_bin_dir(), self.bin)

    def test_the_desks_own_nd_launcher_is_read_too(self):
        own = script(self.root / "qgis-process-dwr.sh", f"#!/bin/sh\n. /x/damsafety_env.sh\nexec '{self.exe}' \"$@\"\n")
        self.assertEqual(qr.qgis_bin_dir(str(own)), self.bin)

    def test_a_launcher_that_names_no_file_gives_its_own_folder(self):
        gone = script(self.root / "gone.sh", '#!/bin/sh\nexec /nowhere/qgis_process "$@"\n')
        self.assertEqual(qr.qgis_bin_dir(str(gone)), self.root)

    def test_the_suites_python_runs_the_helpers(self):
        python = script(self.bin / "python3")
        self.assertEqual(qr._python_for(""), str(python))

    def test_the_suites_gdalwarp_reads_a_local_dem(self):
        warp = script(self.bin / "gdalwarp")
        with mock.patch.object(localdem, "env_gdalwarp", return_value=None), \
                mock.patch.object(localdem.shutil, "which", return_value=None):
            self.assertEqual(localdem.find_gdalwarp(), str(warp))

    def test_the_app_never_runs_a_script_with_itself(self):
        python = script(self.bin / "python3")
        with mock.patch.object(sys, "frozen", True, create=True):
            self.assertEqual(qr._argv(["x.py", "run"]), [str(python), "x.py", "run"])
        self.assertEqual(qr._argv(["x.py", "run"]), [sys.executable, "x.py", "run"])


class SelfTestTests(unittest.TestCase):
    def report(self, check, *args, **kwargs):
        report, out = selftest.Report(), io.StringIO()
        with redirect_stdout(out):
            check(report, *args, **kwargs)
        return report.failed, out.getvalue()

    def test_files(self):
        failed, text = self.report(selftest.check_files)
        self.assertEqual((failed, text[:9]), (0, "ok    fil"), text)

    def test_https(self):
        bad_cert = urllib.error.URLError(ssl.SSLCertVerificationError("no local issuer"))
        refused = urllib.error.HTTPError("https://a", 403, "no", {}, None)
        for error, state, count in ((refused, "ok", 0), (bad_cert, "FAIL", 1), (urllib.error.URLError("offline"), "note", 0)):
            with mock.patch.object(selftest.urllib.request, "urlopen", side_effect=error):
                failed, text = self.report(selftest.check_https, urls=("https://a",))
            self.assertEqual((failed, text.split()[0]), (count, state), text)

    def test_it_never_clears_the_users_dams(self):
        # pywebview's private mode empties the app's whole store on a Mac
        source = Path(selftest.__file__).read_text(encoding="utf-8")
        self.assertEqual(re.findall(r"private_mode=(\w+)", source), ["False"])


    @unittest.skipUnless(shutil.which("node"), "needs Node")
    def test_the_page_script_returns_its_answer(self):
        # webview_csp.py runs a script as a function body: without a return the answer is None
        js = ("const document={getElementById:()=>({childElementCount:1})},sessionStorage={getItem:()=>'t'},"
              "window={pywebview:{api:{save_file(){}}}};class XMLHttpRequest{open(){}setRequestHeader(){}"
              "send(){this.status=200}};console.log((function(){" + selftest.PAGE_JS + "})())")
        out = subprocess.run(["node", "-e", js], capture_output=True, text=True, timeout=60)
        self.assertEqual(out.stdout.strip(), "1 " + selftest.PAGE_OK, out.stderr)


class BuildFilesTests(unittest.TestCase):
    def test_the_identifier_the_dams_are_kept_under_does_not_change(self):
        spec = (DESKTOP / "damit_desk.spec").read_text(encoding="utf-8")
        self.assertIn('bundle_identifier="org.damit.desk"', spec)

    def test_every_locked_package_has_a_hash(self):
        lock = (DESKTOP / "requirements-mac.txt").read_text(encoding="utf-8")
        blocks = [b for b in re.split(r"\n(?=\S)", lock) if "==" in b.splitlines()[0]]
        self.assertGreater(len(blocks), 8)
        for block in blocks:
            self.assertIn("--hash=sha256:", block)

    def test_the_release_carries_the_disk_image(self):
        release = (ROOT / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        for text in ("needs: [checks, mac-app]", "uses: ./.github/workflows/mac-app.yml", "dist/*.dmg"):
            self.assertIn(text, release)


if __name__ == "__main__":
    unittest.main()
