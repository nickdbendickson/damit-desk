"""Structure Review (North Dakota profile): the engineer's habitability decisions on the wet structures a
DamSafety Hazard classify run found, made in the desk and saved where Hazard keeps them.

- The list: outputs/Classification/Habitable_Structures.gpkg (ndhazard:classify), wet structures that need a look, worst
  first: unverified ones in a high-danger or judgment zone, then habitable by Hazard's existing rule but not an ND 911
  address point and not reviewed (the "habitable_rule_differs" structures of dvchart.py), then the other unverified
  ones, then everything already reviewed. Read-only here (sqlite3, like classify_receptors.read_nd).
- The decisions: <dam folder>/outputs/Structure_Review_Decisions.csv, the file Hazard's Review tab writes and every
  ndhazard:classify run applies (DamSafety_Hazard/review.py: rows matched by location within 10 ft). The desk never
  writes that file itself: write_decisions runs a small Processing script under the same qgis_process as classify,
  and the script calls Hazard's own review.ReviewStore.set_decision / remove_decision / save on the structure's
  geometry read from Habitable_Structures.gpkg. So the desk and QGIS share one file, one format and one matching rule.
- Save and re-run (run_review): the class, LIJ and structure counts before (outputs/QA/Last_Run_Snapshot.json, which
  every Hazard classify run writes), the decisions written, Classify again, and the same figures after.

DamIT Hazard (the US profile) does not read this file: it keeps habitable_review.json (damit:reviewhabitable), so the
screen is offered for the ND profile only.
"""

from __future__ import annotations

import csv
import getpass
import json
import math
import sqlite3
import tempfile
import threading
import time
from pathlib import Path

from damit_desktop import classify_receptors as cr
from damit_desktop.browser_io import BrowserIOError
from damit_desktop.real_receptors import to_lonlat

REVIEW_FILE = "Structure_Review_Decisions.csv"
SNAPSHOT = ("QA", "Last_Run_Snapshot.json")
STRUCTURES_GPKG = "Habitable_Structures.gpkg"
#: Hazard's review.MATCH_FT: a saved decision belongs to the structure within this distance.
MATCH_FT = 10.0
#: Hazard's structure categories (structures.CAT_*) and ACER types (structures.TYPE_*), as review.py stores them.
CAT_DWELLING = "Dwelling"
CAT_OCCUPIED = "Occupied non-residential"
CAT_NOT_HABITABLE = "Not habitable"
TYPE_HOUSE = "House on foundation"
TYPE_MOBILE = "Mobile home"
#: The desk's choices -> (Category, ACER_Type). "Not a dwelling" with people in it is Hazard's occupied
#: non-residential (its ACER type stays the automatic one); not habitable needs no type.
DECISION_CATEGORY = {
    ("yes", "house"): (CAT_DWELLING, TYPE_HOUSE),
    ("yes", "mobile"): (CAT_DWELLING, TYPE_MOBILE),
    ("yes", "other"): (CAT_OCCUPIED, ""),
    ("no", ""): (CAT_NOT_HABITABLE, ""),
}
#: Source families in Hazard's Sources column -> the words the screen shows.
SOURCE_WORDS = {"NSI": "NSI", "NDGISHUB": "911", "FEMA_STRUCTURES": "footprint", "MS_BUILDINGS": "footprint",
                "OSM_CAMPS": "campground"}
#: dvchart.SOURCES_911 (lower case), plus Hazard's ND GIS Hub family.
SOURCES_911 = ("nd911", "nd_911", "911", "e911", "ng911", "address_point_911", "ndgishub")
GROUP_TEXT = {
    1: "Unverified, in a high-danger or judgment zone",
    2: "Habitable by the existing rule only (not a 911 point, not reviewed)",
    3: "Unverified",
    4: "Already reviewed",
}
MAX_DECISIONS = 2000
MAX_NOTE = 240


class ReviewError(BrowserIOError):
    pass


def _text(v) -> str:
    return str(v).strip() if v is not None else ""


def outputs_of(gpkg: Path) -> Path:
    """<dam folder>/outputs from <dam folder>/outputs/Classification/Habitable_Structures.gpkg."""
    return gpkg.parent.parent


def structures_gpkg(requested: str) -> Path:
    """The ND structures layer asked for, only inside an allowed work folder (classify_receptors.gpkg_path)."""
    path = cr.gpkg_path(requested)
    if path.name != STRUCTURES_GPKG:
        raise ReviewError(f"the structure review reads {STRUCTURES_GPKG} (ndhazard:classify), not {path.name}")
    return path


def sources_of(text: str) -> list[str]:
    """Hazard's Sources column ("NDGISHUB;NSI") in the screen's words, each once: 911, NSI, footprint, ..."""
    out: list[str] = []
    for bit in _text(text).replace(",", ";").split(";"):
        bit = bit.strip()
        if not bit:
            continue
        word = SOURCE_WORDS.get(bit.upper(), bit)
        if word not in out:
            out.append(word)
    return out


def is_911(sources: str) -> bool:
    bits = [b.strip().lower().replace("-", "_").replace(" ", "_") for b in _text(sources).replace(";", ",").split(",")]
    return any(b in SOURCES_911 for b in bits)


def _zone(r: dict) -> str:
    """HIGH / JUDGMENT / LOW / DRY from ACER_Zone_Label, else from the ND outcome."""
    z = _text(r.get("ACER_Zone_Label")).upper()
    if z:
        return z
    out = _text(r.get("ND_Outcome")).lower()
    return "HIGH" if out.startswith("probable") else "JUDGMENT" if out.startswith("judgment") else ""


def group_of(r: dict) -> int | None:
    """The review group of one wet structure (GROUP_TEXT), or None when it needs no look."""
    hab = _text(r.get("Habitable")).lower()
    reviewed = bool(_text(r.get("Reviewed")))
    if reviewed:
        return 4
    if hab == "unverified":
        return 1 if _zone(r) in ("HIGH", "JUDGMENT") else 3
    if hab == "yes" and not is_911(r.get("Sources")):
        return 2
    return None


def _center(blob, epsg) -> tuple[list[float] | None, list[float] | None]:
    """(lon/lat of the bounding-box centre, [w, s, e, n]) of a structure's polygon. The centre of a point structure's
    buffer circle is the point itself; a footprint's is inside it for ordinary house shapes."""
    _at, bbox = cr.gpkg_geometry(blob, epsg)
    if not bbox:
        return None, None
    return [round((bbox[0] + bbox[2]) / 2, 7), round((bbox[1] + bbox[3]) / 2, 7)], bbox


def _num(v):
    return round(float(v), 2) if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) else None


def _feet_between(a: list[float], b: list[float]) -> float:
    """Ground distance in feet between two lon/lat points (equirectangular; exact enough at 10 ft)."""
    lat = math.radians((a[1] + b[1]) / 2)
    dx = math.radians(b[0] - a[0]) * math.cos(lat) * 20_902_231.0
    dy = math.radians(b[1] - a[1]) * 20_902_231.0
    return math.hypot(dx, dy)


def read_decisions(path: Path) -> tuple[list[dict], str | None]:
    """The saved decisions with a lon/lat (the reading side only: Hazard writes the file). ([], why) when unreadable."""
    if not path.is_file():
        return [], None
    for enc in ("utf-8-sig", "cp1252"):
        try:
            text = path.read_text(encoding=enc)
            break
        except UnicodeDecodeError:
            continue
        except OSError as exc:
            return [], str(exc)
    else:
        return [], "not UTF-8 or Windows text"
    first = text.splitlines()[0] if text.strip() else ""
    delim = ";" if "," not in first and ";" in first else "\t" if "," not in first and "\t" in first else ","
    rows = []
    for row in csv.DictReader(text.splitlines(), delimiter=delim):
        row = {(k or "").strip(): _text(v) for k, v in row.items() if k}
        try:
            lon = float(row.get("Lon", "").replace(",", "."))
            lat = float(row.get("Lat", "").replace(",", "."))
        except ValueError:
            continue
        row["_at"] = [lon, lat]
        rows.append(row)
    return rows, None


def _decision_of(row: dict) -> dict:
    """A saved row in the screen's words: habitable yes / no, type house / mobile / other, persons, note."""
    cat = _text(row.get("Category"))
    typ = _text(row.get("ACER_Type"))
    habitable = "no" if cat == CAT_NOT_HABITABLE else "yes" if cat in (CAT_DWELLING, CAT_OCCUPIED) else ""
    kind = ("other" if cat == CAT_OCCUPIED else "mobile" if typ == TYPE_MOBILE else
            "house" if habitable == "yes" else "")
    persons = None
    try:
        if _text(row.get("Persons")):
            persons = int(float(row["Persons"].replace(",", ".")))
    except ValueError:
        persons = None
    return {"habitable": habitable, "kind": kind, "persons": persons, "note": _text(row.get("Note")),
            "reviewer": _text(row.get("Reviewer")), "date": _text(row.get("Date")), "category": cat, "acerType": typ}


def review_list(gpkg: Path) -> dict:
    """The structures to review in one ND classify result, worst first, each with its saved decision (if any)."""
    try:
        con = sqlite3.connect(f"file:{gpkg.as_posix()}?mode=ro", uri=True)
        try:
            table, epsg, cols = cr._nd_table(con)
            pick = [c for c in ("fid", "Struct_ID", "Sources", "Address", "City", "Occupancy", "Habitable", "ACER_Type",
                                "ACER_Zone_Label", "Danger_Zone", "ND_Outcome", "Persons", "Max_Depth_ft", "Max_Vel_fps",
                                "Reviewed", "Notes", "geom") if c in cols]
            raw = [dict(zip(pick, v)) for v in con.execute(
                f'select {", ".join(chr(34) + c + chr(34) for c in pick)} from "{table}"')]
        finally:
            con.close()
    except sqlite3.Error as exc:
        raise ReviewError(f"could not read {gpkg.name}: {exc}") from exc
    out_dir = outputs_of(gpkg)
    decisions_path = out_dir / REVIEW_FILE
    saved, problem = read_decisions(decisions_path)
    rows: list[dict] = []
    wet = unverified = 0
    for r in raw:
        depth = r.get("Max_Depth_ft")
        if not (isinstance(depth, (int, float)) and depth > 0):
            continue
        wet += 1
        if _text(r.get("Habitable")).lower() == "unverified":
            unverified += 1
        group = group_of(r)
        if group is None:
            continue
        at, bbox = _center(r.get("geom"), epsg)
        sid = r.get("Struct_ID") if r.get("Struct_ID") is not None else r.get("fid")
        addr = " ".join(b for b in (_text(r.get("Address")), _text(r.get("City"))) if b)
        decision = None
        if at and saved:
            near = min(saved, key=lambda s: _feet_between(at, s["_at"]))
            if _feet_between(at, near["_at"]) <= MATCH_FT * 3:
                decision = _decision_of(near)
        rows.append({
            "id": int(sid) if isinstance(sid, (int, float)) else _text(sid),
            "name": addr or f"Structure {sid}",
            "group": group,
            "groupText": GROUP_TEXT[group],
            "habitable": _text(r.get("Habitable")),
            "acerType": _text(r.get("ACER_Type")),
            "zone": _zone(r),
            "dangerZone": _text(r.get("Danger_Zone")),
            "outcome": _text(r.get("ND_Outcome")),
            "occupancy": _text(r.get("Occupancy"))[:120],
            "sources": sources_of(r.get("Sources")),
            "is911": is_911(r.get("Sources")),
            "persons": int(r["Persons"]) if isinstance(r.get("Persons"), (int, float)) else None,
            "depthFt": _num(depth),
            "velFps": _num(r.get("Max_Vel_fps")),
            "reviewed": _text(r.get("Reviewed")),
            "notes": _text(r.get("Notes"))[:300],
            "at": at,
            "bbox": bbox,
            "decision": decision,
        })
    zone_rank = {"HIGH": 0, "JUDGMENT": 1, "LOW": 2}
    rows.sort(key=lambda x: (x["group"], zone_rank.get(x["zone"], 3), -(x["depthFt"] or 0)))
    return {
        "gpkg": str(gpkg),
        "outputs": str(out_dir),
        "decisionsFile": str(decisions_path),
        "decisionsSaved": len(saved),
        "decisionsProblem": problem,
        "wet": wet,
        "unverified": unverified,
        "rows": rows,
        "reviewer": default_reviewer(),
        "summary": run_summary(out_dir, gpkg),
    }


def default_reviewer() -> str:
    try:
        return getpass.getuser()
    except Exception:  # no login name (a service account): the screen asks for one
        return ""


def run_summary(out_dir: Path, gpkg: Path | None = None) -> dict:
    """The figures Save and re-run compares: ND class, TM 11 class and LIJ from Hazard's Last_Run_Snapshot.json,
    and the wet structures by habitability and zone from the structures layer."""
    snap = {}
    path = out_dir.joinpath(*SNAPSHOT)
    try:
        snap = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}
    except (OSError, ValueError):
        snap = {}
    out: dict = {"nd": snap.get("nd") if isinstance(snap, dict) else None,
                 "tm11": snap.get("tm11") if isinstance(snap, dict) else None,
                 "lij": snap.get("lij") if isinstance(snap, dict) and isinstance(snap.get("lij"), (int, float)) else None,
                 "time": snap.get("time") if isinstance(snap, dict) else None}
    counts = {"wet": 0, "habitable": 0, "unverified": 0, "notHabitable": 0, "reviewed": 0, "high": 0, "judgment": 0,
              "persons": 0}
    gpkg = gpkg or out_dir / "Classification" / STRUCTURES_GPKG
    try:
        con = sqlite3.connect(f"file:{gpkg.as_posix()}?mode=ro", uri=True)
        try:
            table, _epsg, cols = cr._nd_table(con)
            pick = [c for c in ("Habitable", "Max_Depth_ft", "ACER_Zone_Label", "ND_Outcome", "Persons", "Reviewed")
                    if c in cols]
            for v in con.execute(f'select {", ".join(chr(34) + c + chr(34) for c in pick)} from "{table}"'):
                r = dict(zip(pick, v))
                d = r.get("Max_Depth_ft")
                if not (isinstance(d, (int, float)) and d > 0):
                    continue
                counts["wet"] += 1
                hab = _text(r.get("Habitable")).lower()
                key = {"yes": "habitable", "unverified": "unverified", "no": "notHabitable"}.get(hab)
                if key:
                    counts[key] += 1
                if _text(r.get("Reviewed")):
                    counts["reviewed"] += 1
                if hab == "yes":
                    z = _zone(r)
                    if z == "HIGH":
                        counts["high"] += 1
                    elif z == "JUDGMENT":
                        counts["judgment"] += 1
                    if isinstance(r.get("Persons"), (int, float)):
                        counts["persons"] += int(r["Persons"])
        finally:
            con.close()
    except sqlite3.Error:
        pass
    out["counts"] = counts
    return out


def clean_decisions(items) -> list[dict]:
    """The screen's decisions, checked: a structure id and a point, habitable yes / no (or clear), a type for a yes,
    persons 0-9999 or blank, a short note. Raises ReviewError on anything else."""
    if not isinstance(items, list) or not items:
        raise ReviewError("no decisions to save")
    if len(items) > MAX_DECISIONS:
        raise ReviewError(f"at most {MAX_DECISIONS} decisions at a time")
    out = []
    for i, d in enumerate(items):
        if not isinstance(d, dict):
            raise ReviewError(f"decision {i + 1} is not an object")
        sid = d.get("id")
        if not isinstance(sid, int) or isinstance(sid, bool):
            raise ReviewError(f"decision {i + 1} has no structure id")
        at = d.get("at")
        if not (isinstance(at, list) and len(at) == 2 and all(isinstance(v, (int, float)) for v in at)
                and -180 <= at[0] <= 180 and -90 <= at[1] <= 90):
            raise ReviewError(f"structure {sid} has no location")
        if d.get("clear") is True:
            out.append({"id": sid, "at": [float(at[0]), float(at[1])], "clear": True})
            continue
        hab = _text(d.get("habitable")).lower()
        kind = _text(d.get("kind")).lower() if hab == "yes" else ""
        if (hab, kind) not in DECISION_CATEGORY:
            raise ReviewError(f"structure {sid}: choose habitable yes or no, and a type for a yes")
        cat, acer = DECISION_CATEGORY[(hab, kind)]
        persons = d.get("persons")
        if persons is not None and (not isinstance(persons, int) or isinstance(persons, bool) or not 0 <= persons <= 9999):
            raise ReviewError(f"structure {sid}: persons must be a whole number from 0 to 9999, or blank")
        note = " ".join(_text(d.get("note")).split())[:MAX_NOTE]
        out.append({"id": sid, "at": [float(at[0]), float(at[1])], "category": cat, "acerType": acer,
                    "persons": persons if hab == "yes" else None, "note": note})
    return out


#: The Processing script qgis_process runs (``qgis_process run <file>.py``): it imports DamSafety Hazard's review
#: module from the QGIS profile's plugins and writes the decisions with it. Kept as text and written to a temporary
#: file at run time, so a frozen desk (PyInstaller) has a real .py to hand over.
SCRIPT = r'''
import json
import math
import os

from qgis.core import (QgsProcessingAlgorithm, QgsProcessingParameterFile, QgsProcessingParameterString,
                       QgsProcessingOutputString, QgsProcessingException, QgsVectorLayer, QgsCoordinateReferenceSystem,
                       QgsCoordinateTransform, QgsPointXY, QgsProject)


class DeskStructureReview(QgsProcessingAlgorithm):
    def name(self):
        return "deskstructurereview"

    def displayName(self):
        return "DamIT Desk: save structure review decisions (DamSafety Hazard review file)"

    def createInstance(self):
        return DeskStructureReview()

    def initAlgorithm(self, config=None):
        self.addParameter(QgsProcessingParameterFile("GPKG", "Habitable_Structures.gpkg", extension="gpkg"))
        self.addParameter(QgsProcessingParameterFile("DECISIONS", "Decisions (JSON from DamIT Desk)", extension="json"))
        self.addParameter(QgsProcessingParameterString("REVIEWER", "Reviewer"))
        self.addOutput(QgsProcessingOutputString("REVIEW_FILE", "Structure_Review_Decisions.csv"))
        self.addOutput(QgsProcessingOutputString("WRITTEN", "Decisions written"))
        self.addOutput(QgsProcessingOutputString("CLEARED", "Decisions removed"))
        self.addOutput(QgsProcessingOutputString("SKIPPED", "Structures not found"))

    def processAlgorithm(self, parameters, context, feedback):
        try:
            from DamSafety_Hazard import review as RV
        except Exception as e:
            raise QgsProcessingException("DamSafety Hazard is not installed in this QGIS profile ({})".format(e))
        gpkg = self.parameterAsFile(parameters, "GPKG", context)
        who = self.parameterAsString(parameters, "REVIEWER", context).strip()
        if not who:
            raise QgsProcessingException("The reviewer's name is required")
        with open(self.parameterAsFile(parameters, "DECISIONS", context), encoding="utf-8") as fh:
            items = json.load(fh)
        lyr = QgsVectorLayer(gpkg, "structures", "ogr")
        if not lyr.isValid():
            raise QgsProcessingException("Could not open " + gpkg)
        crs = lyr.crs()
        ctx = QgsProject.instance().transformContext()
        to_layer = QgsCoordinateTransform(QgsCoordinateReferenceSystem("EPSG:4326"), crs, ctx)
        tol = RV.buffer_distance_in_layer_units(30.0, crs)
        feats = {}
        for f in lyr.getFeatures():
            try:
                feats[int(f["Struct_ID"])] = f
            except (KeyError, TypeError, ValueError):
                continue
        out_dir = os.path.dirname(os.path.dirname(gpkg))
        store = RV.ReviewStore(RV.review_path(out_dir))
        if store.error is not None:
            raise QgsProcessingException("{} could not be read ({}), so it was not changed".format(
                store.path, store.error))
        written = cleared = 0
        skipped = []
        for d in items:
            f = feats.get(int(d["id"]))
            ok = f is not None and f.hasGeometry()
            if ok:
                want = to_layer.transform(QgsPointXY(d["at"][0], d["at"][1]))
                c = f.geometry().boundingBox().center()
                ok = math.hypot(c.x() - want.x(), c.y() - want.y()) <= tol
            if not ok:
                skipped.append(str(d["id"]))
                continue
            fams = [s for s in str(f["Sources"] or "").replace(",", ";").split(";") if s.strip()] \
                if "Sources" in f.fields().names() else []
            rec = {"geom": f.geometry(), "id": int(d["id"]), "families": set(fams)}
            if d.get("clear"):
                cleared += store.remove_decision(rec, crs, ctx)
                continue
            row = store.set_decision(rec, crs, ctx, category=d.get("category") or None,
                                     acer_type=d.get("acerType") or None, persons=d.get("persons"),
                                     note=d.get("note") or "", reviewer=who)
            if row is not None:
                written += 1
            else:
                skipped.append(str(d["id"]))
        if written or cleared:
            store.save()
        for s in skipped:
            feedback.pushInfo("Structure {} is not in {} at that place any more: not saved".format(s, gpkg))
        return {"REVIEW_FILE": store.path, "WRITTEN": str(written), "CLEARED": str(cleared),
                "SKIPPED": ",".join(skipped)}
'''


def write_decisions(gpkg: Path, decisions: list[dict], reviewer: str, log,
                    cancel: threading.Event | None = None) -> dict:
    """Hand the decisions to DamSafety Hazard's review code under qgis_process (SCRIPT). {"ok", "written", "cleared",
    "skipped", "file"}; ok False with "error" when qgis_process or Hazard is missing or the script failed."""
    from damit_desktop import qgis_run as qr  # here: qgis_run is large and imports this module's neighbours

    exe = qr.find_qgis_process()
    if not exe:
        return {"ok": False, "error": "qgis_process was not found. " + qr._no_qgis_hint()}
    with tempfile.TemporaryDirectory(prefix="damit-review-") as tmp:
        script = Path(tmp) / "desk_structure_review.py"
        script.write_text(SCRIPT, encoding="utf-8")
        data = Path(tmp) / "decisions.json"
        data.write_text(json.dumps(decisions), encoding="utf-8")
        cmd = [exe, "run", str(script), "--", f"GPKG={gpkg}", f"DECISIONS={data}", f"REVIEWER={reviewer}"]
        log(f"Saving {len(decisions)} decision(s) with DamSafety Hazard's review code into "
            f"{outputs_of(gpkg) / REVIEW_FILE}.")
        code, text = qr._run_logged(cmd, log, timeout=600, cancel=cancel, env=qr.classify_env())
    if code == qr.STOPPED_CANCEL:
        return {"ok": False, "cancelled": True, "error": "cancelled"}
    out = qr._outputs(text)
    if code != 0 or "WRITTEN" not in out:
        why = "DamSafety Hazard is not installed in this QGIS profile" if "DamSafety Hazard is not installed" in text \
            else "the review script failed (see the log)"
        return {"ok": False, "error": why}
    num = lambda k: int(out.get(k) or 0) if (out.get(k) or "0").isdigit() else 0  # noqa: E731
    skipped = [s for s in (out.get("SKIPPED") or "").split(",") if s.strip()]
    return {"ok": True, "written": num("WRITTEN"), "cleared": num("CLEARED"), "skipped": skipped,
            "file": out.get("REVIEW_FILE") or str(outputs_of(gpkg) / REVIEW_FILE)}


def run_review(dam: dict, analysis: dict, work, log, files=None, cancel: threading.Event | None = None,
               review: dict | None = None, receptors=None) -> dict:
    """Save and re-run: the figures before, the decisions written through Hazard, Classify again, the figures after."""
    from damit_desktop import qgis_run as qr

    review = review if isinstance(review, dict) else {}
    try:
        gpkg = structures_gpkg(str(review.get("gpkg") or ""))
        decisions = clean_decisions(review.get("decisions"))
    except BrowserIOError as exc:
        log(f"Structure review: {exc}. Nothing was saved.")
        return {"ok": False, "stopped": True}
    reviewer = " ".join(_text(review.get("reviewer")).split())[:80]
    if not reviewer:
        log("Structure review: type the reviewer's name. Nothing was saved.")
        return {"ok": False, "stopped": True}
    out_dir = outputs_of(gpkg)
    before = run_summary(out_dir, gpkg)
    saved = write_decisions(gpkg, decisions, reviewer, log, cancel)
    if not saved.get("ok"):
        log(f"Structure review: not saved: {saved.get('error')}. Classify was not run again.")
        return {"ok": False, "stopped": True, "cancelled": bool(saved.get("cancelled"))}
    log(f"Saved: {saved['written']} decision(s)" + (f", {saved['cleared']} removed" if saved["cleared"] else "")
        + (f"; not found at their place (not saved): structure(s) {', '.join(saved['skipped'])}" if saved["skipped"]
           else "") + f". File: {saved['file']}")
    log("Running Classify again so the decisions apply…")
    started = time.time()
    res = qr.run_classify(dam, analysis, work, log, files, cancel=cancel, receptors=receptors)
    after = run_summary(out_dir, gpkg)
    fresh = gpkg.is_file() and gpkg.stat().st_mtime >= started - 1
    res = dict(res)
    res["review"] = {"before": before, "after": after, "written": saved["written"], "cleared": saved["cleared"],
                     "skipped": saved["skipped"], "file": saved["file"], "reclassified": bool(res.get("ok")) and fresh,
                     "at": time.strftime("%Y-%m-%d %H:%M")}
    if not res.get("ok"):
        log("The decisions are saved; Classify did not finish, so the class shown is the earlier one. Run Classify again.")
    return res
