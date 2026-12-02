"""How long jobs took on this computer, for the running job's time estimate (PierreD, installer test 2026-11-30:
"can it pre determine the estimated time").

A screening, a flood model run or a classify takes as long as the dam, the engine and the computer make it, so the
only estimate the desk gives is what the same kind of job took HERE before: this dam's last run of it, else the
median of the last runs of that kind in this profile. A job that failed or was cancelled is not counted. Nothing
here guesses from the dam's size.

Kept in job_times.json in the desk's settings folder (the last MAX_ROWS finished jobs)."""

from __future__ import annotations

import json
import statistics
import threading
import time
from pathlib import Path

MAX_ROWS = 300
#: Job kinds worth an estimate (the quick ones, check and folder, are not). A screening or flood model on Boann is
#: timed apart (timed_kind): install test 2026-11-30, Absaraka's screening took about 3 minutes on Boann and ran past
#: 2 hours on the built-in engine, so one estimate for both would be wrong for either.
TIMED = ("screen", "model", "classify", "data", "pmp", "finder", "layers", "screen-boann", "model-boann")
_lock = threading.Lock()


def timed_kind(kind: str, model: str = "boann", screen_engine: str = "boann") -> str:
    """The kind a job is timed under: "screen-boann" / "model-boann" when it runs Boann (the default since PierreD,
    2026-12-01), else the job's own kind."""
    if kind == "screen" and screen_engine == "boann":
        return "screen-boann"
    if kind == "model" and model == "boann":
        return "model-boann"
    return kind


def _read(path: Path) -> list[dict]:
    try:
        rows = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [r for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []


def record(path: Path | None, kind: str, profile: str, dam: str, secs: float, when: float | None = None) -> None:
    """Add one finished job. Never raises: a time record never fails a job."""
    if path is None or kind not in TIMED or not (secs > 0):
        return
    row = {"kind": kind, "profile": profile, "dam": dam or "", "secs": round(float(secs), 1),
           "at": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(when or time.time()))}
    with _lock:
        try:
            rows = (_read(path) + [row])[-MAX_ROWS:]
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_name(path.name + ".part")
            tmp.write_text(json.dumps(rows, indent=0), encoding="utf-8")
            tmp.replace(path)
        except OSError:
            pass


def estimate(path: Path | None, kind: str, profile: str, dam: str) -> dict | None:
    """{"secs", "basis"} from earlier runs on this computer, or None when there are none."""
    if path is None or kind not in TIMED:
        return None
    with _lock:
        rows = [r for r in _read(path) if r.get("kind") == kind and r.get("profile") == profile
                and isinstance(r.get("secs"), (int, float)) and r["secs"] > 0]
    if not rows:
        return None
    same = [r for r in rows if dam and r.get("dam") == dam]
    if same:
        n = len(same)
        return {"secs": float(same[-1]["secs"]),
                "basis": f"this dam's last run here ({same[-1].get('at', '')[:10]})" + (f"; {n} runs in all" if n > 1 else "")}
    recent = rows[-10:]
    return {"secs": float(statistics.median(r["secs"] for r in recent)),
            "basis": f"the median of the last {len(recent)} run(s) of this kind here, other dams"}
