"""Live progress of a plugin job (installer test 2026-11-30, Absaraka on the Mac: the screening chain ran for minutes
with nothing on the desk but "running").

    python3 app/desktop/tests/test_progress.py
"""

from __future__ import annotations

import sys
import tempfile
import time
import unittest
from pathlib import Path

DESKTOP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(DESKTOP))

from damit_desktop import jobtimes  # noqa: E402
from damit_desktop import qgis_run as qr  # noqa: E402
from damit_desktop.progress import Tracker, strip_progress  # noqa: E402


class StripTests(unittest.TestCase):
    def test_progress_dots_leave_the_message(self):
        self.assertEqual(strip_progress("0...10...20..step 1"), "step 1")
        self.assertEqual(strip_progress(".30...40...50>>> Step 2 - Cache terrain per dam"), ">>> Step 2 - Cache terrain per dam")
        self.assertEqual(strip_progress("...90...100 - done."), "")
        self.assertEqual(strip_progress("0...10...100    step 1 done"), "    step 1 done")  # the indent stays

    def test_ordinary_text_is_kept(self):
        for line in ("3.5 ft deep", "Plan: 1, 2, 3", "Cache the terrain…", "Version 1.2.3", "Preflight: ready, 2 warning(s)"):
            self.assertEqual(strip_progress(line), line)


class TrackerTests(unittest.TestCase):
    def test_dwr_chain_steps_and_percent(self):
        seen = []
        t = Tracker(on_change=seen.append)
        t.feed("Plan: 1, 2, 3, 4, 5, 7, 8, 9\n>>> Step 1 - Build the data package\n0...1")
        t.feed("0...20..")  # a progress run split anywhere still counts before its line ends
        snap = t.snapshot()
        self.assertEqual((snap["step"], snap["steps"], snap["title"], snap["pct"]), (1, 8, "Build the data package", 20))
        t.feed(".100 - done.\n    step 1 done\n>>> Step 7 - Run breach flood simulations\n0...10...")
        snap = t.snapshot()
        self.assertEqual((snap["step"], snap["stepId"], snap["steps"], snap["pct"]), (6, "7", 8, 10))  # id 7 is 6th
        self.assertAlmostEqual(snap["fraction"], (1 + 0.10) / 8, places=4)
        self.assertTrue(seen, "on_change is called as the output arrives")

    def test_percent_alone_is_the_fraction(self):
        t = Tracker()
        t.feed("0...10...20...30...40...")
        self.assertEqual(t.snapshot()["fraction"], 0.4)

    def test_nothing_reported_gives_no_bar(self):
        t = Tracker()
        t.feed("Loading plugins\nInputs\n")
        snap = t.snapshot()
        self.assertNotIn("fraction", snap)
        self.assertNotIn("step", snap)
        self.assertIn("lastOutput", snap)


class RunLoggedTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def script(self, body: str) -> list[str]:
        path = self.root / "plugin.py"
        path.write_text(body, encoding="utf-8")
        return [sys.executable, "-u", str(path)]

    def logger(self):
        lines: list[str] = []
        snaps: list[dict] = []

        def log(line):
            lines.append(str(line))

        log.progress = snaps.append
        log.text = lambda: "\n".join(lines)
        return log, lines, snaps

    def test_progress_dots_reach_the_bar_before_a_newline(self):
        # qgis_process prints 0...10...20 with no newline while one algorithm runs
        cmd = self.script(
            "import sys, time\n"
            "print('>>> Step 1 - Build', flush=True)\n"
            "sys.stdout.write('0...10...20...'); sys.stdout.flush()\n"
            "time.sleep(2.5)\n"
            "print('30...100 - done.')\n"
            "print('    step 1 done')\n")
        log, lines, snaps = self.logger()
        start = time.monotonic()
        at = {}
        log.progress = lambda s: (snaps.append(s), at.setdefault(s.get("pct"), time.monotonic() - start))
        code, _ = qr._run_logged(cmd, log, timeout=30)
        self.assertEqual(code, 0)
        self.assertIn(20, at)
        self.assertLess(at[20], 2.2, "the percent must arrive while the program is still running")
        self.assertIn(">>> Step 1 - Build", lines)
        self.assertIn("    step 1 done", lines)
        self.assertFalse(any("..." in ln for ln in lines), lines)

    def test_followed_log_file_shows_steps_once(self):
        # the DWR chain writes its LOG line by line; where stdout is held back (macOS) the file still shows the steps
        log_file = self.root / "chain_log.txt"
        cmd = self.script(
            "import time\n"
            f"f = open({str(log_file)!r}, 'w')\n"
            "for ln in ('Plan: 1, 2', '>>> Step 1 - Build', '    step 1 done', '>>> Step 2 - Flood'):\n"
            "    f.write(ln + '\\n'); f.flush()\n"
            "time.sleep(2.5)\n"
            "import sys\n"
            "print('Plan: 1, 2'); print('>>> Step 1 - Build'); sys.stdout.write('0...50...100')\n"
            "print('    step 1 done'); print('>>> Step 2 - Flood')\n")
        log, lines, snaps = self.logger()
        code, _ = qr._run_logged(cmd, log, timeout=30, follow=log_file)
        self.assertEqual(code, 0)
        self.assertEqual(lines.count(">>> Step 1 - Build"), 1, lines)
        self.assertEqual(lines.count(">>> Step 2 - Flood"), 1, lines)
        self.assertEqual(sum(1 for ln in lines if ln.strip() == "step 1 done"), 1, lines)
        mid = [s for s in snaps if s.get("step") == 2]
        self.assertTrue(mid and mid[0]["steps"] == 2)

    def test_a_stale_chain_log_is_not_read_as_this_run(self):
        log_file = self.root / "chain_log.txt"
        log_file.write_text(">>> Step 9 - Old run\n", encoding="utf-8")
        cmd = self.script("print('hello')\n")
        log, lines, _ = self.logger()
        qr._run_logged(cmd, log, timeout=30, follow=log_file)
        self.assertNotIn(">>> Step 9 - Old run", lines)
        self.assertIn("hello", lines)


class JobTimesTests(unittest.TestCase):
    def test_estimate_is_this_dams_last_run_else_the_median_here(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "job_times.json"
            self.assertIsNone(jobtimes.estimate(path, "screen", "nd", "ND00199"))
            jobtimes.record(path, "screen", "nd", "ND00200", 100)
            jobtimes.record(path, "screen", "nd", "ND00201", 300)
            jobtimes.record(path, "screen", "nd", "ND00202", 200)
            jobtimes.record(path, "screen", "us", "ND00199", 9999)  # the other profile is not counted
            other = jobtimes.estimate(path, "screen", "nd", "ND00199")
            self.assertEqual(other["secs"], 200)
            self.assertIn("median", other["basis"])
            jobtimes.record(path, "screen", "nd", "ND00199", 720)
            same = jobtimes.estimate(path, "screen", "nd", "ND00199")
            self.assertEqual(same["secs"], 720)
            self.assertIn("this dam", same["basis"])
            self.assertIsNone(jobtimes.estimate(path, "check", "nd", "ND00199"))

    def test_record_never_raises_and_keeps_the_last_rows(self):
        jobtimes.record(None, "screen", "nd", "X", 5)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "job_times.json"
            path.write_text("not json", encoding="utf-8")
            for i in range(jobtimes.MAX_ROWS + 5):
                jobtimes.record(path, "model", "us", f"D{i}", 1 + i)
            import json
            rows = json.loads(path.read_text(encoding="utf-8"))
            self.assertEqual(len(rows), jobtimes.MAX_ROWS)
            self.assertEqual(rows[-1]["dam"], f"D{jobtimes.MAX_ROWS + 4}")


if __name__ == "__main__":
    unittest.main()
