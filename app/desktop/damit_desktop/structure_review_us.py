"""Structure Review for the DamIT profile (US): the engineer's habitability decisions on the wet structures
damit:classify found, saved where DamIT Hazard keeps them.

- The list: <dam folder>/classify/damit_hazard_receptors.gpkg, table "structures" (damit:classify 0.7.0+): wet
  structures that need a look, worst first: unverified ones with a class hit or one of DamIT Hazard's own review flags
  (needs_review: footprint_offset, footprint_offset_class, address_no_footprint, occupancy_unrecorded), then 911
  points with a flag, then the other unverified ones, then everything already reviewed. Read-only (sqlite3).
- The decisions: <dam folder>/habitable_review.json (schema damit-habitable-review-v1), keyed by the structure's
  struct_key (else its receptor id). Only DamIT Hazard's habitable_review.sign_off writes it (damit:reviewhabitable
  calls the same function): write_decisions runs a small Processing script under the same qgis_process as classify
  that imports damit_hazard.engine.habitable_review and calls sign_off once per decision. The desk never writes the
  file itself. Classify then reads it through its HABITABLE_REVIEW parameter (qgis_run.run_classify).
- Habitable yes / no plus an occupancy (overnight, regular, daytime, regular_daytime, occasional, unoccupied, vacant)
  and a note; DamIT Hazard has no house / mobile home type or persons in its review, so the screen hides those.
"""

from __future__ import annotations

import json
import math
import sqlite3
import tempfile
import threading
import time
from pathlib import Path

from damit_desktop import classify_receptors as cr

GPKG = cr.GPKG_NAME
REVIEW_FILE = "habitable_review.json"
SCHEMA = "damit-habitable-review-v1"
#: habitable_review.OCCUPANCY_LIVED / OCCUPANCY_NOT (DamIT Hazard 0.7.0).
OCCUPANCY_LIVED = ("overnight", "regular", "daytime", "regular_daytime")
OCCUPANCY_NOT = ("occasional", "unoccupied", "vacant")
GROUP_TEXT = {
    1: "Unverified, with a class hit or a DamIT Hazard flag",
    2: "911 address point flagged for a look",
    3: "Unverified",
    4: "Already reviewed",
}
REASONS = {
    "unverified": "Habitability unverified (not a 911 point)",
    "hit": "Has a class hit",
    "footprint_offset": "Point is off its building footprint",
    "footprint_offset_class": "Footprint depth changes the class",
    "address_no_footprint": "911 point with no building footprint",
    "occupancy_unrecorded": "Mobile home or campground, no occupancy",
}
MAX_NOTE = 240


def _text(v) -> str:
    return str(v).strip() if v is not None else ""


def dam_folder(gpkg: Path) -> Path:
    """<dam folder> from <dam folder>/classify/damit_hazard_receptors.gpkg."""
    return gpkg.parent.parent


def review_path(gpkg: Path) -> Path:
    return dam_folder(gpkg) / REVIEW_FILE


def read_reviews(path: Path) -> tuple[dict, str | None]:
    """{key: entry} from habitable_review.json (read only), and a problem text when it cannot be read."""
    if not path.is_file():
        return {}, None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        return {}, str(exc)
    if not isinstance(data, dict) or data.get("schema") != SCHEMA:
        return {}, f"not a {SCHEMA} file"
    reviews = data.get("reviews") if isinstance(data.get("reviews"), dict) else {}
    return {str(k): v for k, v in reviews.items() if isinstance(v, dict)}, None


def _decision_of(entry: dict) -> dict:
    rv = entry.get("reviewed_habitable")
    return {"habitable": "yes" if rv is True else "no" if rv is False else "", "kind": "", "persons": None,
            "note": _text(entry.get("note")), "reviewer": _text(entry.get("decided_by")),
            "date": _text(entry.get("decided_on")), "occupancy": _text(entry.get("occupancy")),
            "vintage": _text(entry.get("vintage")), "category": "", "acerType": "", "savedBy": None}


def _sources(key: str, is_911: bool) -> list[str]:
    if is_911:
        return ["911"]
    field = key.split(":", 1)[0].lower() if ":" in key else ""
    if field in ("fd_id", "bid", "nsi"):
        return ["NSI"]
    if field in ("build_id", "usa_struct_id", "osm_id"):
        return ["footprint"]
    return [field] if field else []


def _num(v):
    return round(float(v), 2) if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) else None


def review_list(gpkg: Path) -> dict:
    """The structures to review in one damit:classify result, worst first, each with its saved decision (if any)."""
    from damit_desktop.structure_review import ReviewError

    try:
        con = sqlite3.connect(f"file:{gpkg.as_posix()}?mode=ro", uri=True)
        try:
            have = {r[0] for r in con.execute("select table_name from gpkg_contents")}
            if "structures" not in have:
                raise ReviewError(f"{gpkg.name} has no structures table (damit:classify judged no structures)")
            cols = {r[1] for r in con.execute('pragma table_info("structures")')}
            if "struct_key" not in cols:
                raise ReviewError(f"{gpkg.name} is from a DamIT Hazard older than 0.4.0 (no struct_key): run "
                                  "Classify again with the current DamIT Hazard")
            pick = [c for c in ("rid", "src_fid", "type", "class", "label", "adv_class", "depth_ft", "vel_fps",
                                "occtype", "suggested_type", "struct_key", "is_911", "reviewed_habitable",
                                "habitable_status", "habitable_basis", "occupancy", "vintage", "needs_review", "geom")
                    if c in cols]
            raw = [dict(zip(pick, v)) for v in con.execute(
                f'select {", ".join(chr(34) + c + chr(34) for c in pick)} from "structures"')]
        finally:
            con.close()
    except sqlite3.Error as exc:
        raise ReviewError(f"could not read {gpkg.name}: {exc}") from exc
    props = cr._inputs(dam_folder(gpkg) / "classify_inputs", "structures.geojson")
    path = review_path(gpkg)
    reviews, problem = read_reviews(path)
    keys_seen: set[str] = set()
    rows: list[dict] = []
    wet = unverified = 0
    for r in raw:
        key = _text(r.get("struct_key")) or _text(r.get("rid"))
        keys_seen.add(key)
        depth = r.get("depth_ft")
        if not (isinstance(depth, (int, float)) and depth > 0):
            continue
        wet += 1
        status = _text(r.get("habitable_status")).lower()
        if status == "unverified":
            unverified += 1
        flags = [c for c in _text(r.get("needs_review")).split(",") if c.strip()]
        hit = isinstance(r.get("class"), int) and r["class"] >= 0
        reviewed = r.get("reviewed_habitable") is not None or key in reviews
        reasons = (["unverified"] if status == "unverified" else []) + (["hit"] if hit and status == "unverified" else []) \
            + [c for c in flags if c in REASONS]
        if reviewed:
            group = 4
        elif status == "unverified":
            group = 1 if hit or flags else 3
        elif flags:
            group = 2
        else:
            continue
        sfid = r.get("src_fid")
        p = props[sfid] if isinstance(sfid, int) and 0 <= sfid < len(props) else {}
        at, bbox = cr.gpkg_geometry(r.get("geom"))
        typ = _text(r.get("type")) or _text(r.get("suggested_type"))
        rows.append({
            "id": key,
            "name": cr._name("STRUCTURES", p, _text(r.get("rid"))),
            "group": group,
            "groupText": GROUP_TEXT[group],
            "habitable": {"yes": "Yes", "no": "No", "unverified": "Unverified"}.get(status, status),
            "acerType": typ.replace("_", " "),
            "zone": "",
            "dangerZone": "",
            "outcome": _text(r.get("label")) if hit else "wet, no class hit",
            "occupancy": (_text(r.get("occupancy")) or _text(r.get("occtype")))[:120],
            "sources": _sources(key, bool(r.get("is_911"))),
            "is911": bool(r.get("is_911")),
            "persons": None,
            "depthFt": _num(depth),
            "velFps": _num(r.get("vel_fps")),
            "reviewed": "yes" if reviewed else "",
            "notes": _text(r.get("habitable_basis")).replace("_", " "),
            "reasons": reasons,
            "at": at,
            "bbox": bbox,
            "decision": _decision_of(reviews[key]) if key in reviews else None,
            "classRank": r["class"] if hit else -1,
        })
    rows.sort(key=lambda x: (x["group"], -x.pop("classRank"), -(x["depthFt"] or 0)))
    orphans = [{"key": k, "at": None, "structId": k, "decision": _decision_of(v), "expected": False, "sources": []}
               for k, v in reviews.items() if k not in keys_seen]
    out_dir = gpkg.parent
    return {
        "profile": "us",
        "gpkg": str(gpkg),
        "outputs": str(out_dir),
        "reasonText": REASONS,
        "groupText": GROUP_TEXT,
        "orphans": orphans,
        "decisionsFile": str(path),
        "decisionsSaved": len(reviews),
        "decisionsProblem": problem,
        "wet": wet,
        "unverified": unverified,
        "rows": rows,
        "reviewer": _reviewer(),
        "summary": run_summary(gpkg),
    }


def _reviewer() -> str:
    from damit_desktop.structure_review import default_reviewer

    return default_reviewer()


def run_summary(gpkg: Path) -> dict:
    """The class damit:classify suggested (damit_hazard_report.json) and the wet structures by habitability."""
    nd = None
    try:
        rep = json.loads((gpkg.parent / "damit_hazard_report.json").read_text(encoding="utf-8"))
        nd = _text(rep.get("suggested_label")) or None if isinstance(rep, dict) else None
    except (OSError, ValueError):
        nd = None
    counts = {"wet": 0, "habitable": 0, "unverified": 0, "notHabitable": 0, "reviewed": 0, "high": 0, "judgment": 0,
              "persons": 0}
    try:
        con = sqlite3.connect(f"file:{gpkg.as_posix()}?mode=ro", uri=True)
        try:
            for depth, status, rv, cls in con.execute(
                    'select depth_ft, habitable_status, reviewed_habitable, class from "structures"'):
                if not (isinstance(depth, (int, float)) and depth > 0):
                    continue
                counts["wet"] += 1
                key = {"yes": "habitable", "unverified": "unverified", "no": "notHabitable"}.get(_text(status).lower())
                if key:
                    counts[key] += 1
                if rv is not None:
                    counts["reviewed"] += 1
                if isinstance(cls, int) and cls >= 3 and _text(status).lower() == "yes":
                    counts["high"] += 1
        finally:
            con.close()
    except sqlite3.Error:
        pass
    return {"nd": nd, "tm11": None, "lij": None, "time": None, "counts": counts}


def clean_decisions(items) -> list[dict]:
    """The screen's decisions for DamIT Hazard: a structure key, habitable yes / no (or clear), an occupancy that agrees
    with it, a short note and vintage. Raises ReviewError on anything else."""
    from damit_desktop.structure_review import MAX_DECISIONS, ReviewError

    if not isinstance(items, list) or not items:
        raise ReviewError("no decisions to save")
    if len(items) > MAX_DECISIONS:
        raise ReviewError(f"at most {MAX_DECISIONS} decisions at a time")
    out = []
    for i, d in enumerate(items):
        if not isinstance(d, dict):
            raise ReviewError(f"decision {i + 1} is not an object")
        key = d.get("id")
        if not isinstance(key, str) or not key.strip() or len(key) > 200 or "\n" in key:
            raise ReviewError(f"decision {i + 1} has no structure key")
        key = key.strip()
        if d.get("clear") is True:
            out.append({"id": key, "clear": True})
            continue
        hab = _text(d.get("habitable")).lower()
        if hab not in ("yes", "no"):
            raise ReviewError(f"structure {key}: choose habitable yes or no")
        occ = _text(d.get("occupancy")).lower()
        if occ and occ not in OCCUPANCY_LIVED + OCCUPANCY_NOT:
            raise ReviewError(f"structure {key}: unknown occupancy {occ}")
        if occ and (hab == "yes") != (occ in OCCUPANCY_LIVED):
            raise ReviewError(f"structure {key}: occupancy {occ} contradicts habitable {hab}")
        out.append({"id": key, "habitable": hab == "yes", "occupancy": occ or None,
                    "note": " ".join(_text(d.get("note")).split())[:MAX_NOTE],
                    "vintage": " ".join(_text(d.get("vintage")).split())[:80]})
    return out


#: Processing script: DamIT Hazard's own habitable_review.sign_off writes the file (the function damit:reviewhabitable
#: calls). Written to a temporary .py at run time, like structure_review.SCRIPT.
SCRIPT = r'''
import json
import os

from qgis.core import (QgsProcessingAlgorithm, QgsProcessingParameterFile, QgsProcessingParameterString,
                       QgsProcessingOutputString, QgsProcessingException)


class DeskHabitableReview(QgsProcessingAlgorithm):
    def name(self):
        return "deskhabitablereview"

    def displayName(self):
        return "DamIT Desk: save habitability review decisions (DamIT Hazard habitable_review.json)"

    def createInstance(self):
        return DeskHabitableReview()

    def initAlgorithm(self, config=None):
        self.addParameter(QgsProcessingParameterString("REVIEW_FILE", "habitable_review.json"))
        self.addParameter(QgsProcessingParameterFile("DECISIONS", "Decisions (JSON from DamIT Desk)", extension="json"))
        self.addParameter(QgsProcessingParameterString("REVIEWER", "Reviewer"))
        self.addOutput(QgsProcessingOutputString("WRITTEN", "Decisions written"))
        self.addOutput(QgsProcessingOutputString("CLEARED", "Decisions removed"))
        self.addOutput(QgsProcessingOutputString("SKIPPED", "Not saved"))

    def processAlgorithm(self, parameters, context, feedback):
        try:
            from damit_hazard.engine import habitable_review as HR
        except Exception as e:
            raise QgsProcessingException("DamIT Hazard is not installed in this QGIS profile ({})".format(e))
        path = self.parameterAsString(parameters, "REVIEW_FILE", context).strip()
        who = self.parameterAsString(parameters, "REVIEWER", context).strip()
        if not who:
            raise QgsProcessingException("The reviewer's name is required")
        with open(self.parameterAsFile(parameters, "DECISIONS", context), encoding="utf-8") as fh:
            items = json.load(fh)
        written = cleared = 0
        skipped = []
        for d in items:
            try:
                if d.get("clear"):
                    HR.sign_off(path, [d["id"]], None, who, "desk: review removed")
                    cleared += 1
                    continue
                HR.sign_off(path, [d["id"]], bool(d["habitable"]), who, d.get("note") or "",
                            occupancy=d.get("occupancy") or None, vintage=d.get("vintage") or None)
                written += 1
            except (ValueError, OSError) as e:
                feedback.pushInfo("Structure {} not saved: {}".format(d.get("id"), e))
                skipped.append(str(d.get("id")))
        return {"WRITTEN": str(written), "CLEARED": str(cleared), "SKIPPED": ",".join(skipped)}
'''


def write_decisions(gpkg: Path, decisions: list[dict], reviewer: str, log,
                    cancel: threading.Event | None = None) -> dict:
    """Hand the decisions to DamIT Hazard's habitable_review.sign_off under qgis_process (SCRIPT)."""
    from damit_desktop import qgis_run as qr

    exe = qr.find_qgis_process()
    if not exe:
        return {"ok": False, "error": "qgis_process was not found. " + qr._no_qgis_hint()}
    path = review_path(gpkg)
    with tempfile.TemporaryDirectory(prefix="damit-review-") as tmp:
        script = Path(tmp) / "desk_habitable_review.py"
        script.write_text(SCRIPT, encoding="utf-8")
        data = Path(tmp) / "decisions.json"
        data.write_text(json.dumps(decisions), encoding="utf-8")
        cmd = [exe, "run", qr.script_arg(script), "--", f"REVIEW_FILE={path}", f"DECISIONS={data}", f"REVIEWER={reviewer}"]
        log(f"Saving {len(decisions)} decision(s) with DamIT Hazard's habitable_review code into {path}.")
        code, text = qr._run_logged(cmd, log, timeout=600, cancel=cancel, env=qr.classify_env())
    if code == qr.STOPPED_CANCEL:
        return {"ok": False, "cancelled": True, "error": "cancelled"}
    out = qr._outputs(text)
    if code != 0 or "WRITTEN" not in out:
        why = "DamIT Hazard is not installed in this QGIS profile" if "DamIT Hazard is not installed" in text \
            else "the review script failed (see the log)"
        return {"ok": False, "error": why}
    num = lambda k: int(out.get(k) or 0) if (out.get(k) or "0").isdigit() else 0  # noqa: E731
    skipped = [s for s in (out.get("SKIPPED") or "").split(",") if s.strip()]
    return {"ok": True, "written": num("WRITTEN"), "cleared": num("CLEARED"), "skipped": skipped, "file": str(path)}


def stamp() -> str:
    return time.strftime("%Y-%m-%d %H:%M")
