"""Live progress of a running plugin job (installer test 2026-11-30: the screening chain ran for minutes with
nothing on the desk but "running").

Two things a plugin already prints are read here, as they arrive:

* qgis_process's own progress: ``0...10...20...30`` (each algorithm's setProgress, printed with no newline, so a
  line reader saw nothing until the next message), ending ``100 - done.``
* a chain's step lines: the DWR DamSafety screening chain prints ``Plan: 1, 2, 3, ...`` and then
  ``>>> Step 3 - Cache the terrain`` / ``    step 3 done`` (DamSafety_Screening core/workflow.py Chain).

:class:`Tracker` turns them into a small dict the page shows as a bar: the step (k of n) and its title when the
plugin names steps, the current algorithm's percent, and an overall fraction. With neither, there is no bar, only
the elapsed time and how long ago the plugin last printed something.

:func:`strip_progress` removes the progress dots from a log line, so ``0...10...20..step 1`` is logged as
``step 1``.
"""

from __future__ import annotations

import re
import threading
import time

#: qgis_process's progress numbers: a number followed by dots (``10...``) or by `` - done`` (``100 - done.``).
_PCT = re.compile(r"(\d{1,3})(?=\.\.|\s*-\s*done)")
#: The progress run at the start of a line: digits and dots holding at least one "..", then an optional "- done.".
_LEAD = re.compile(r"^[\d.]*\.\.[\d.]*(?:\s*-\s*done\.?\s*)?")
_PLAN = re.compile(r"^\s*Plan:\s*(.+?)\s*$")
_STEP = re.compile(r"^\s*>>>\s*Step\s+(\S+)\s+-\s+(.+?)\s*$")
_DONE = re.compile(r"^\s*step\s+(\S+)\s+done\s*$", re.I)
_PROGRESS_ONLY = re.compile(r"^[\d.\s]*(?:-\s*done\.?)?\s*$")


def strip_progress(line: str) -> str:
    """The line without qgis_process's progress dots in front ('' when that was all it held)."""
    if ".." not in line and "done" not in line:
        return line
    if _PROGRESS_ONLY.match(line) and (".." in line or "done" in line):
        return ""
    return _LEAD.sub("", line, count=1) if _LEAD.match(line) else line


class Tracker:
    """Reads a job's output as it arrives and keeps its progress. Thread safe; on_change(snapshot) is called when
    the shown progress changes."""

    def __init__(self, on_change=None, clock=time.time):
        self._lock = threading.Lock()
        self._on_change = on_change
        self._clock = clock
        self._partial = ""
        self.plan: list[str] = []
        self.step: str | None = None
        self.title = ""
        self.done: list[str] = []
        self.pct: int | None = None
        self.last_output = clock()
        #: When the current step began, and when its percent was last seen (both from this clock).
        self.step_started = clock()
        self.pct_at: float | None = None

    # ---- input ---------------------------------------------------------------------------------------------------
    def feed(self, text: str) -> None:
        """Any chunk of output, split anywhere (a progress run may come one dot at a time)."""
        if not text:
            return
        with self._lock:
            self.last_output = self._clock()
            buf = self._partial + text
            lines = buf.split("\n")
            self._partial = lines.pop()
            for line in lines:
                self._line(line)
            # progress numbers in the unfinished line (no newline yet) count now, not when the line ends
            self._percent(self._partial, final=False)
        self._notify()

    def feed_line(self, line: str) -> None:
        """One whole line from another source (the chain's own log file)."""
        with self._lock:
            self.last_output = self._clock()
            self._line(line)
        self._notify()

    def _percent(self, text: str, final: bool = True) -> None:  # noqa: ARG002
        nums = [int(n) for n in _PCT.findall(text) if int(n) <= 100]
        if nums:
            if self.pct is None and self.step is None:
                self.step_started = self._clock()  # no named steps: the percent's own start
            elif self.pct is not None and nums[-1] < self.pct - 20:
                self.step_started = self._clock()  # the next algorithm's percent starts again from 0
            self.pct = nums[-1]
            self.pct_at = self._clock()

    def _line(self, line: str) -> None:
        self._percent(line)
        body = strip_progress(line)
        m = _PLAN.match(body)
        if m and not self.plan:
            items = [x.strip() for x in m.group(1).split(",") if x.strip()]
            if items and "nothing to run" not in m.group(1):
                self.plan = items
            return
        m = _STEP.match(body)
        if m:
            self.step, self.title, self.pct, self.pct_at = m.group(1), m.group(2), None, None
            self.step_started = self._clock()
            return
        m = _DONE.match(body)
        if m and m.group(1) not in self.done:
            self.done.append(m.group(1))
            if m.group(1) == self.step:
                self.pct = 100

    # ---- output --------------------------------------------------------------------------------------------------
    def snapshot(self) -> dict:
        with self._lock:
            return self._snapshot()

    def _snapshot(self) -> dict:
        out: dict = {"lastOutput": self.last_output, "stepStarted": self.step_started}
        if self.pct_at is not None:
            out["pctAt"] = self.pct_at
        n = len(self.plan)
        if self.step is not None:
            index = self.plan.index(self.step) + 1 if self.step in self.plan else len(self.done) + 1
            out["step"] = index
            out["stepId"] = self.step
            out["title"] = self.title
            if n:
                out["steps"] = max(n, index)
        if self.pct is not None:
            out["pct"] = self.pct
        if n and self.step is not None:
            finished = len([s for s in self.done if s in self.plan])
            within = (self.pct or 0) / 100.0 if self.step not in self.done else 0.0
            out["fraction"] = round(min(1.0, (finished + within) / max(n, out["step"])), 4)
        elif self.pct is not None and self.step is None:
            out["fraction"] = round(self.pct / 100.0, 4)
        return out

    def _notify(self) -> None:
        if self._on_change is None:
            return
        try:
            self._on_change(self.snapshot())
        except Exception:
            pass  # progress never stops a run
