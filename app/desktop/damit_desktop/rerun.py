"""Re-run the screening from a step (field test 2026-12-01).

A screening step that failed can leave outputs the chain then counts as done: 2_terrain clips that are all nodata,
3_stage_storage, 4_breach_points.gpkg, a 7_simulations.gpkg whose sim_status is FAILED. The chain resumes from the
first step whose output is missing, so it would stop on the same bad files again. "Re-run from step N" moves the
outputs of step N and every later chain step into <work>/_previous/<yyyymmdd-hhmmss>/ (nothing is deleted) and runs
the chain again.

Which file belongs to which step is the suite's one table, DamSafety Core damsuite/layout.py STEP_OUTPUTS (read by
DamSafety Screening core/workflow.py's LAYOUT and DONE_MARK); it is ported here, since the desk runs without QGIS.
The Dams folder (7b's DAMS_FOLDER: every dam folder) is never moved. Pure standard library.
"""

from __future__ import annotations

import shutil
import time
from pathlib import Path

#: DamSafety Core damsuite/layout.py STEP_OUTPUTS (damsuite 1.4.2), the steps the screening chain runs, in order.
STEP_OUTPUTS: dict[str, dict[str, str]] = {
    "1": {"OUT": "1_dams.gpkg"},
    "2": {"OUT": "2_terrain"},
    "3": {"CURVES": "3_stage_storage", "OUT": "3_dams_storage.gpkg"},
    "4": {"OUTP": "4_breach_points.gpkg", "OUTL": "4_flow_arrows.gpkg"},
    "5": {"OUTDIR": "5_hydrographs", "OUT": "5_dams_breach.gpkg"},
    "6": {"OUTDIR": "6_triage_envelopes", "OUT": "6_triage.gpkg"},
    "7": {"OUTDIR": "7_simulations", "OUT": "7_simulations.gpkg"},
    "7b": {"DAMS_FOLDER": "Dams", "OUT": "7b_runner_results.gpkg"},
    "8": {"OUT": "8_hazard.gpkg", "IMP": "8_impacted.gpkg"},
    "9": {"OUTDIR": "9_sensitivity", "OUT": "9_sensitivity.gpkg"},
    "10": {"OUTDIR": "10_reports"},
}
CHAIN_STEPS = tuple(STEP_OUTPUTS)
#: Never moved: the dam folders.
KEEP_PARAMS = ("DAMS_FOLDER",)
#: SQLite side files that go with a GeoPackage.
SIDE_SUFFIXES = ("-wal", "-shm", "-journal")
PREVIOUS = "_previous"
#: workflow.RUNNING_DIR / running_mark: "step_<n>.running" says a step was started and did not end well.
RUNNING_DIR = "_logs"


class RerunError(ValueError):
    """The step is not one the chain runs, or the work folder is not usable."""


def normalize_step(step) -> str:
    text = str(step if step is not None else "").strip().lower()
    if text not in STEP_OUTPUTS:
        raise RerunError(f"step {step!r} is not a screening chain step (one of {', '.join(CHAIN_STEPS)})")
    return text


def steps_from(step) -> tuple[str, ...]:
    """Step and every later chain step."""
    first = normalize_step(step)
    return CHAIN_STEPS[CHAIN_STEPS.index(first):]


def outputs_from(work: Path, step) -> list[Path]:
    """The outputs of `step` and the later chain steps that exist in `work` (with GeoPackage side files and the
    steps' running marks), in step order."""
    work = Path(work)
    out: list[Path] = []
    for s in steps_from(step):
        for param, rel in STEP_OUTPUTS[s].items():
            if param in KEEP_PARAMS:
                continue
            base = work / rel
            for p in (base, *(Path(str(base) + suf) for suf in SIDE_SUFFIXES)):
                if (p.exists() or p.is_symlink()) and p not in out:
                    out.append(p)
        mark = work / RUNNING_DIR / f"step_{s}.running"
        if mark.is_file():
            out.append(mark)
    return out


def move_outputs(work: Path, step, log=print, now: float | None = None) -> tuple[Path | None, list[Path]]:
    """Move the outputs of `step` onwards into <work>/_previous/<yyyymmdd-hhmmss>/ (same relative paths). Nothing is
    deleted. Returns (that folder or None when there was nothing to move, the moved paths' new locations)."""
    work = Path(work)
    if not work.is_dir():
        raise RerunError(f"the work folder {work} does not exist")
    found = outputs_from(work, step)
    if not found:
        log(f"Nothing from step {normalize_step(step)} onwards is in {work}; the chain simply runs.")
        return None, []
    stamp = time.strftime("%Y%m%d-%H%M%S", time.localtime(now if now is not None else time.time()))
    dest = work / PREVIOUS / stamp
    n = 1
    while dest.exists():
        n += 1
        dest = work / PREVIOUS / f"{stamp}-{n}"
    moved: list[Path] = []
    for src in found:
        target = dest / src.relative_to(work)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(src), str(target))
        moved.append(target)
        log(f"Moved {src.relative_to(work)} to {target.relative_to(work)}")
    log(f"Kept the earlier outputs of step {normalize_step(step)} onwards in {dest} (nothing was deleted).")
    return dest, moved


def run_rerun_from(work: Path, step, log, run_chain) -> dict:
    """Move the outputs of `step` onwards aside, then `run_chain()` (the screening job). The result is the
    screening's, with "previous" (the folder the old outputs went to) and "rerunFrom"."""
    first = normalize_step(step)
    log(f"Re-run from step {first}: moving the outputs of step {first} and later aside.")
    dest, moved = move_outputs(Path(work), first, log)
    result = dict(run_chain() or {})
    result["rerunFrom"] = first
    if dest is not None:
        result["previous"] = str(dest)
        result["moved"] = len(moved)
    return result
