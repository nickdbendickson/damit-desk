"""How long jobs took on this computer, for the running job's time estimate (PierreD, installer test 2026-11-30:
"can it pre determine the estimated time").

A screening, a flood model run or a classify takes as long as the dam, the engine and the computer make it, so the
only estimate the desk gives is what the same kind of job took HERE before: this dam's last run of it, else the
median of the last runs of that kind in this profile. A job that failed or was cancelled is not counted. Nothing
here guesses from the dam's size.

Kept in job_times.json in the desk's settings folder (the last MAX_ROWS finished jobs)."""

from __future__ import annotations

import json
import re
import statistics
import threading
import time
from pathlib import Path

MAX_ROWS = 300
#: Job kinds worth an estimate (the quick ones, check and folder, are not). A screening or flood model on Boann is
#: timed apart (timed_kind): install test 2026-11-30, Absaraka's screening took about 3 minutes on Boann and ran past
#: 2 hours on the built-in engine, so one estimate for both would be wrong for either.
TIMED = ("screen", "model", "classify", "data", "pmp", "finder", "layers", "screen-boann", "model-boann", "storm", "river")
_lock = threading.Lock()


def timed_kind(kind: str, model: str = "boann", screen_engine: str = "boann") -> str:
    """The kind a job is timed under: "screen-boann" / "model-boann" when it runs Boann (the default since PierreD,
    2026-12-01), else the job's own kind."""
    if kind == "screen" and screen_engine == "boann":
        return "screen-boann"
    if kind == "model" and model == "boann":
        return "model-boann"
    return kind


# A blank at an end of the NID box, to the desk server and to the page alike: what str.strip() takes off (\s), and the
# byte order mark, which only JavaScript's trim() does. run-jobs.ts adds U+001C to U+001F and U+0085, which only
# str.strip() does.
_KEY_BLANKS = re.compile(r"^[\s\ufeff]+|[\s\ufeff]+$")


def dam_key(dam: dict | None) -> str:
    """The key a dam's job times are kept under: what is in its NID box (trimmed), else the desk record's own id.

    Never the "NEW" placeholder (handoff.PLACEHOLDER_NID), which every dam added by hand on an older desk shares:
    under it a second new dam's estimate read "this dam's last run here" for the first dam's run (DWR_Plugins #811).
    A box that holds only spaces is blank, for the same reason.
    The page sends the same key with GET /api/estimate (src/lib/crest/run-jobs.ts runTimeKey), so both take the same
    blanks off the ends of the box (_KEY_BLANKS)."""
    from damit_desktop.handoff import is_placeholder_nid

    dam = dam or {}
    nid = _KEY_BLANKS.sub("", str(dam.get("nid") or ""))
    return str((None if is_placeholder_nid(nid) else nid) or dam.get("id") or "")


def _read(path: Path) -> list[dict]:
    try:
        rows = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [r for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []


def record(path: Path | None, kind: str, profile: str, dam: str, secs: float, when: float | None = None,
           variant: str | None = None) -> None:
    """Add one finished job. Never raises: a time record never fails a job. variant: the run's setting where it sets
    the time (model_variant: a Boann run's solver and cell size), so a 10 m screen and a 4 m final are not mixed."""
    if path is None or kind not in TIMED or not (secs > 0):
        return
    row = {"kind": kind, "profile": profile, "dam": dam or "", "secs": round(float(secs), 1),
           "at": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(when or time.time()))}
    if variant:
        row["variant"] = variant
    with _lock:
        try:
            rows = (_read(path) + [row])[-MAX_ROWS:]
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_name(path.name + ".part")
            tmp.write_text(json.dumps(rows, indent=0), encoding="utf-8")
            tmp.replace(path)
        except OSError:
            pass


def model_variant(solver: str | None, cell_m) -> str | None:
    """A Boann flood run's setting for its time row: "<solver>-<cell>m" (New study phase 2: the accuracy dial moves a
    run from 10 m ACC to 4 m FV1, minutes to hours), or None when neither is known."""
    word = str(solver or "").strip().lower()
    try:
        cell = float(cell_m)
    except (TypeError, ValueError):
        cell = 0.0
    if not word and not cell > 0:
        return None
    return f"{word or 'auto'}-{cell:g}m" if cell > 0 else word


def estimate(path: Path | None, kind: str, profile: str, dam: str, variant: str | None = None) -> dict | None:
    """{"secs", "basis"} from earlier runs on this computer, or None when there are none. With a variant, runs of
    that setting first; runs of other settings only when there are none, and the basis says so."""
    if path is None or kind not in TIMED:
        return None
    with _lock:
        rows = [r for r in _read(path) if r.get("kind") == kind and r.get("profile") == profile
                and isinstance(r.get("secs"), (int, float)) and r["secs"] > 0]
    if not rows:
        return None
    if variant:
        alike = [r for r in rows if r.get("variant") == variant]
        if alike:
            rows = alike
        else:
            got = estimate(path, kind, profile, dam)
            if got:
                got["basis"] += "; none at this setting yet, so other settings"
                got["otherSetting"] = True
            return got
    same = [r for r in rows if dam and r.get("dam") == dam]
    if same:
        n = len(same)
        return {"secs": float(same[-1]["secs"]),
                "basis": f"this dam's last run here ({same[-1].get('at', '')[:10]})" + (f"; {n} runs in all" if n > 1 else "")}
    recent = rows[-10:]
    return {"secs": float(statistics.median(r["secs"] for r in recent)),
            "basis": f"the median of the last {len(recent)} run(s) of this kind here, other dams"}
