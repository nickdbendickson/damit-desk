"""'Check QGIS hand-off' (qgis_run.run_check): qgis_process found, the profile it reads, and each tool the Report
step's buttons call registered there. Fake qgis_process only; nothing is written."""

from __future__ import annotations

import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from damit_desktop import qgis_run  # noqa: E402
from damit_desktop.algorithms import DEFAULT_ALGORITHMS  # noqa: E402

ALGS = [(DEFAULT_ALGORITHMS[r], r) for r in qgis_run.CHECK_ROLES]

FAKE = """#!/usr/bin/env python3
import os, sys, time
known = os.environ.get("KNOWN_ALGS", "").split(",")
if len(sys.argv) > 2 and sys.argv[1] == "help" and os.environ.get("HELP_LOG"):
    with open(os.environ["HELP_LOG"], "a") as f:
        f.write(sys.argv[2] + "\\n")
if len(sys.argv) > 2 and sys.argv[1] == "help" and sys.argv[2] in os.environ.get("SLOW_ALGS", "").split(","):
    time.sleep(float(os.environ.get("SLOW_SECONDS") or 30))
if len(sys.argv) > 2 and sys.argv[1] == "help":
    if sys.argv[2] in known:
        print("----------------\\nAlgorithm\\n----------------\\n" + sys.argv[2])
        sys.exit(0)
    print("Algorithm " + sys.argv[2] + " not found!")
    sys.exit(1)
sys.exit(2)
"""


@unittest.skipIf(os.name == "nt", "the fake qgis_process is a shebang script (POSIX only)")
class CheckTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.exe = Path(self.tmp.name) / "qgis_process"
        self.exe.write_text(FAKE, encoding="utf-8")
        self.exe.chmod(0o755)
        self.lines: list[str] = []
        self.env = mock.patch.dict(os.environ, {"QGIS_PROCESS": str(self.exe)})
        self.env.start()
        os.environ.pop("QGIS_CUSTOM_CONFIG_PATH", None)
        for k in list(os.environ):
            if k.startswith("DAMIT_ALG_") or k == "DAMIT_HANDOFF_CONFIG":
                os.environ.pop(k)
        self.cfg = qgis_run.load_config(Path(self.tmp.name) / "settings")
        # The engines block (engines.py) is tested in test_engines.py; here it reports nothing of this computer's.
        self.engines = mock.patch.object(qgis_run, "_check_engines", return_value={})
        self.engines.start()

    def tearDown(self):
        self.engines.stop()
        self.env.stop()
        self.tmp.cleanup()

    def test_all_tools_found_is_ok(self):
        os.environ["KNOWN_ALGS"] = ",".join(a for a, _ in ALGS)
        r = qgis_run.run_check(self.lines.append, config=self.cfg)
        self.assertTrue(r["ok"], self.lines)
        self.assertEqual([x["algorithm"] for x in r["check"]], [a for a, _ in ALGS])
        self.assertTrue(any("hand-off is ready" in ln for ln in self.lines))

    def test_a_missing_plugin_is_named(self):
        os.environ["KNOWN_ALGS"] = "damit_screen:preflight,damit_screen:runchain,damit:classify"
        r = qgis_run.run_check(self.lines.append, config=self.cfg)
        self.assertFalse(r["ok"])
        missing = [x["algorithm"] for x in r["check"] if not x["found"]]
        self.assertEqual(missing, ["damit_run:rundam"])
        self.assertEqual((r["missing"], r["timedOut"]), (["damit_run:rundam"], []))
        self.assertTrue(any(ln.startswith("MISSING damit_run:rundam") for ln in self.lines), self.lines)
        self.assertTrue(any("not found" in ln for ln in self.lines))

    def test_no_answer_in_time_is_not_called_missing(self):
        # Install test 2026-11-30: qgis_process took up to 516 s on a PC busy with HEC-RAS, and the 180 s limit then
        # reported an installed DamIT Screener as missing ("install the plugins").
        os.environ["KNOWN_ALGS"] = ",".join(a for a, _ in ALGS)
        os.environ["SLOW_ALGS"] = "damit_screen:preflight"
        with mock.patch.dict(os.environ, {"DAMIT_HELP_TIMEOUT_S": "1"}):
            r = qgis_run.run_check(self.lines.append, config=self.cfg)
        os.environ.pop("SLOW_ALGS")
        self.assertFalse(r["ok"])
        row = r["check"][0]
        self.assertEqual((row["algorithm"], row["found"], row.get("timedOut")), ("damit_screen:preflight", False, True))
        self.assertTrue(all(x["found"] for x in r["check"][1:]), r["check"])
        text = "\n".join(self.lines)
        self.assertIn("NO ANSWER damit_screen:preflight", text)
        self.assertIn("timed out after 1 s — qgis_process is slow on this computer; check again or raise "
                      "DAMIT_HELP_TIMEOUT_S", text)
        self.assertEqual((r["missing"], r["timedOut"]), ([], ["damit_screen:preflight"]))
        self.assertIn("Nothing is reported missing", text)
        self.assertNotIn("MISSING", text)
        self.assertNotIn("install or enable", text.lower())

    def test_the_default_limit_allows_a_slow_qgis(self):
        self.assertGreaterEqual(qgis_run.help_timeout(), 516)
        with mock.patch.dict(os.environ, {"DAMIT_HELP_TIMEOUT_S": "900"}):
            self.assertEqual(qgis_run.help_timeout(), 900)
        with mock.patch.dict(os.environ, {"DAMIT_HELP_TIMEOUT_S": "soon"}):
            self.assertEqual(qgis_run.help_timeout(), qgis_run.HELP_TIMEOUT_S)

    def test_a_help_timeout_is_retried_not_kept(self):
        exe = str(self.exe)
        os.environ["KNOWN_ALGS"] = "damit_run:rundam"
        os.environ["SLOW_ALGS"] = "damit_run:rundam"
        qgis_run._ENUM_HELP.pop((exe, "damit_run:rundam"), None)
        try:
            with mock.patch.dict(os.environ, {"DAMIT_HELP_TIMEOUT_S": "1"}):
                self.assertFalse(qgis_run.algorithm_available(exe, "damit_run:rundam"))
            self.assertTrue(qgis_run.help_timed_out(exe, "damit_run:rundam"))
            self.assertIn("may well be installed", qgis_run.help_failure(exe, "damit_run:rundam"))
            os.environ.pop("SLOW_ALGS")
            # Within HELP_RETRY_S the answer is kept; after it, help is asked again and now succeeds.
            self.assertFalse(qgis_run.algorithm_available(exe, "damit_run:rundam"))
            with mock.patch.object(qgis_run, "HELP_RETRY_S", 0.0):
                self.assertTrue(qgis_run.algorithm_available(exe, "damit_run:rundam"))
            self.assertFalse(qgis_run.help_timed_out(exe, "damit_run:rundam"))
        finally:
            os.environ.pop("SLOW_ALGS", None)
            qgis_run._ENUM_HELP.pop((exe, "damit_run:rundam"), None)
            qgis_run._HELP_TIMED_OUT.pop((exe, "damit_run:rundam"), None)

    def test_a_help_timeout_gives_no_install_advice(self):
        # A button's job (screening, flood model, classify) stops on the same help: "no answer in time" must not read
        # as "install the plugin".
        exe = str(self.exe)
        os.environ["KNOWN_ALGS"] = "damit_run:rundam"
        os.environ["SLOW_ALGS"] = "damit_run:rundam"
        try:
            with mock.patch.dict(os.environ, {"DAMIT_HELP_TIMEOUT_S": "1"}):
                qgis_run._missing_alg(self.lines.append, exe, self.cfg, "rundam", "The flood model")
        finally:
            os.environ.pop("SLOW_ALGS", None)
            qgis_run._ENUM_HELP.pop((exe, "damit_run:rundam"), None)
            qgis_run._HELP_TIMED_OUT.pop((exe, "damit_run:rundam"), None)
        text = " ".join(self.lines)
        self.assertIn("did not answer within 1 s", text)
        self.assertIn("may well be installed", text)
        self.assertIn("The flood model was not started.", text)
        self.assertNotIn("Install", text)
        self.assertNotIn("not installed", text)

    def helps(self, wait: float = 0.0) -> list[str]:
        """The helps the fake qgis_process was started for (waits up to `wait` s for the first one to log itself)."""
        log = Path(self.tmp.name) / "help.log"
        end = time.monotonic() + wait
        while not log.is_file() and time.monotonic() < end:
            time.sleep(0.05)
        return log.read_text(encoding="utf-8").split() if log.is_file() else []

    def forget(self, exe: str, alg: str) -> None:
        for cache in (qgis_run._ENUM_HELP, qgis_run._HELP_FAIL, qgis_run._HELP_TIMED_OUT):
            cache.pop((exe, alg), None)

    def test_a_retry_in_progress_still_reads_as_no_answer(self):
        # While one job asks qgis_process again after a timeout, another job must see "no answer", not a missing
        # plugin, and must not start a second help of its own on the busy computer, however long the retry runs
        # (past HELP_RETRY_S too). A cancelled retry leaves the cache as it found it.
        exe, alg = str(self.exe), "damit_run:rundam"
        cancel = threading.Event()
        old_mark = time.monotonic() - 1.0
        env = {"KNOWN_ALGS": alg, "SLOW_ALGS": alg, "HELP_LOG": str(Path(self.tmp.name) / "help.log")}
        try:
            with mock.patch.dict(os.environ, env), mock.patch.object(qgis_run, "HELP_RETRY_S", 0.2):
                qgis_run._ENUM_HELP[(exe, alg)] = None
                qgis_run._HELP_FAIL[(exe, alg)] = "qgis_process help did not answer"
                qgis_run._HELP_TIMED_OUT[(exe, alg)] = old_mark
                first = threading.Thread(target=qgis_run.algorithm_available, args=(exe, alg, cancel))
                first.start()
                time.sleep(1.0)                          # the retry runs on, past HELP_RETRY_S (help sleeps 30 s)
                for _ in range(2):
                    start = time.monotonic()
                    self.assertFalse(qgis_run.algorithm_available(exe, alg))
                    self.assertLess(time.monotonic() - start, 1)
                    self.assertTrue(qgis_run.help_timed_out(exe, alg))
                    time.sleep(0.3)
                self.assertEqual(self.helps(wait=10), [alg])    # one help, not one per job
                cancel.set()
                first.join(10)
                self.assertFalse(first.is_alive())
                self.assertEqual(qgis_run._HELP_TIMED_OUT.get((exe, alg)), old_mark)
                self.assertIsNone(qgis_run._ENUM_HELP[(exe, alg)])
                self.assertNotIn((exe, alg), qgis_run._HELP_RUNNING)
        finally:
            cancel.set()
            self.forget(exe, alg)

    def test_jobs_asking_at_once_share_one_help(self):
        # The first help of a session: a second job waits for the running one instead of loading QGIS again, and its
        # own Cancel still stops its wait.
        exe, alg = str(self.exe), "damit_run:rundam"
        env = {"KNOWN_ALGS": alg, "SLOW_ALGS": alg, "SLOW_SECONDS": "2", "HELP_LOG": str(Path(self.tmp.name) / "help.log")}
        got: dict[str, object] = {}
        self.forget(exe, alg)
        try:
            with mock.patch.dict(os.environ, env):
                first = threading.Thread(target=lambda: got.setdefault("a", qgis_run.algorithm_available(exe, alg)))
                first.start()
                time.sleep(0.3)
                cancel = threading.Event()
                cancel.set()
                start = time.monotonic()
                self.assertFalse(qgis_run.algorithm_available(exe, alg, cancel))     # cancelled while waiting
                self.assertLess(time.monotonic() - start, 1)
                self.assertTrue(qgis_run.algorithm_available(exe, alg))              # waits for the first one
                first.join(10)
            self.assertIs(got.get("a"), True)
            self.assertEqual(self.helps(), [alg])
            self.assertFalse(qgis_run.help_timed_out(exe, alg))
        finally:
            self.forget(exe, alg)

    def test_a_cancel_during_help_adds_no_missing_row(self):
        os.environ["KNOWN_ALGS"] = ",".join(a for a, _ in ALGS)
        os.environ["SLOW_ALGS"] = "damit_screen:preflight"
        cancel = threading.Event()
        timer = threading.Timer(0.5, cancel.set)
        start = time.monotonic()
        timer.start()
        try:
            r = qgis_run.run_check(self.lines.append, cancel=cancel, config=self.cfg)
        finally:
            timer.cancel()
            os.environ.pop("SLOW_ALGS", None)
        self.assertLess(time.monotonic() - start, 15)
        self.assertTrue(r.get("cancelled"), r)
        self.assertEqual(r["check"], [])
        self.assertIn("Cancelled.", self.lines)
        self.assertNotIn("MISSING", " ".join(self.lines))

    def test_the_profile_link_is_reported(self):
        os.environ["KNOWN_ALGS"] = ""
        root = Path(self.tmp.name) / "qp"
        real = Path(self.tmp.name) / "damsafety"
        (root / "profiles").mkdir(parents=True)
        real.mkdir()
        (root / "profiles" / "default").symlink_to(real)
        os.environ["QGIS_CUSTOM_CONFIG_PATH"] = str(root)
        qgis_run.run_check(self.lines.append, config=self.cfg)
        self.assertTrue(any(str(real) in ln for ln in self.lines), self.lines)

    def test_no_qgis_process(self):
        with mock.patch.object(qgis_run, "find_qgis_process", lambda: None):
            r = qgis_run.run_check(self.lines.append, config=self.cfg)
        self.assertFalse(r["ok"])
        self.assertIn("qgis_process was not found", self.lines[0])


if __name__ == "__main__":
    unittest.main()
