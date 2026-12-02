"""Judgment items (North Dakota profile): what an ndhazard:classify run leaves to the engineer besides the houses, read
from its own layers, decided in the desk and saved where DamSafety Hazard keeps such decisions.

- Rail stretches (outputs/Classification/Rail_Inundated.gpkg): trains per day and whether the track is overtopped.
  Saved in outputs/Facility_Review_Decisions.csv, the file Hazard's road / facility Review tab writes and every classify
  run applies (DamSafety_Hazard/facility_review.py): Confirmed, Set trains per day (the class is worked out again with
  the engineer's count) or Excluded (not overtopped: the stretch leaves the class).
- Bridges, culverts and crossings in the flood (Bridges_Culverts_Crossings.gpkg, Flooded = Yes): Overtopped: yes /
  Overtopped: no / Overtopped: washed out in the same file. Washed out is now its own decision string
  ("Overtopped: washed out"), so the engineer's note stays clean; older files that saved it as Overtopped: yes with
  the words in the note are still read back as washed (back-compat).
- Dams in series (Dams_In_Series.gpkg, Flooded = Yes): confirm or dismiss. Hazard keeps no decision for these, so the
  desk writes <dam folder>/reviews/judgment_reviews.json (+ .csv), the shared store a later plugin change can read
  (docs/HANDOFF.md). A listed dam with this dam's own NID id is dismissed automatically, with a note.
- Lone 911 points (wet structures Hazard notes as "911 point with no building"): built / not built. These are
  structures, so they go into Structure_Review_Decisions.csv with the structure decisions (built = Dwelling, house on
  foundation; not built = Not habitable); the screen sends them with the structure decisions.

The facility file is written here in Hazard's own format (facility_review.FIELDS, UTF-8 with BOM, extra columns kept,
never overwritten when it cannot be read); a row Hazard can match is one with the item's kind and a WGS 84 point on
the item (facility_review.FacilityReviewStore.match: within 50 ft of a stretch, 30 ft of a point).
"""

from __future__ import annotations

import csv
import io
import json
import math
import re
import time
from pathlib import Path

from damit_desktop import structure_review as sr

FACILITY_FILE = "Facility_Review_Decisions.csv"
#: DamSafety_Hazard/facility_review.FIELDS, in its order.
FACILITY_FIELDS = ["Kind", "Name", "Decision", "Value", "Auto_Value", "Note", "Reviewer", "Date", "Lon", "Lat", "X", "Y",
                   "CRS", "Length_ft", "Item_ID", "Detail"]
#: facility_review.LINE_MATCH_FT / POINT_MATCH_FT
LINE_MATCH_FT = 50.0
POINT_MATCH_FT = 30.0
KIND_RAIL, KIND_CROSSING = "Railroad", "Crossing"
DEC_CONFIRMED, DEC_EXCLUDED, DEC_SET_TRAINS = "Confirmed", "Excluded", "Set trains per day"
DEC_OVER_YES, DEC_OVER_NO, DEC_NOTE = "Overtopped: yes", "Overtopped: no", "Note"
DEC_OVER_WASHED = "Overtopped: washed out"

DESK_DIR = "reviews"
DESK_FILE = "judgment_reviews.json"
DESK_CSV = "judgment_reviews.csv"
DESK_FORMAT = "damit-desk-judgment-reviews"
DESK_FIELDS = ["Kind", "Key", "NID_ID", "Name", "Decision", "Note", "Reviewer", "Date", "Saved_At", "Auto", "Lon", "Lat"]

#: The screen's decisions per kind -> what is saved.
RAIL_DECISIONS = ("confirm", "trains", "exclude")
CROSSING_DECISIONS = ("overtopped", "washed", "not")
DAM_DECISIONS = ("confirm", "dismiss")
LONE911_DECISIONS = ("built", "notbuilt")
#: Hazard's Notes texts for a 911 address point with no building (structure_review.NOTE_REASONS "lone911").
LONE911_NOTES = ("911 point with no building", "911 address point with no building")
MAX_ITEMS = 2000
MAX_NOTE = 240


class JudgmentError(sr.ReviewError):
    pass


def _text(v) -> str:
    return str(v).strip() if v is not None else ""


def _num(v):
    return round(float(v), 2) if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) else None


def nid_norm(v) -> str:
    return re.sub(r"[^A-Z0-9]", "", _text(v).upper())


def _feet(a, b) -> float:
    return sr._feet_between(list(a), list(b))


def _feet_to_line(p, line) -> float:
    """Ground distance in feet from lon/lat p to a lon/lat polyline (local equirectangular)."""
    if not line:
        return math.inf
    if len(line) == 1:
        return _feet(p, line[0])
    k = math.cos(math.radians(p[1])) * 364_567.2  # feet per degree of longitude here
    m = 364_567.2                                  # feet per degree of latitude
    best = math.inf
    px, py = p[0] * k, p[1] * m
    for (x0, y0), (x1, y1) in zip(line[:-1], line[1:]):
        ax, ay, bx, by = x0 * k, y0 * m, x1 * k, y1 * m
        dx, dy = bx - ax, by - ay
        l2 = dx * dx + dy * dy
        t = 0.0 if l2 <= 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / l2))
        best = min(best, math.hypot(ax + t * dx - px, ay + t * dy - py))
    return best


def half_way(pts: list[tuple[float, float]]) -> tuple[float, float] | None:
    """The point half-way along a polyline (facility_review._half_way), in its own CRS."""
    if not pts:
        return None
    if len(pts) == 1:
        return pts[0]
    seg = [math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(pts[:-1], pts[1:])]
    total = sum(seg)
    if total <= 0:
        return pts[0]
    half, run = total / 2.0, 0.0
    for (a, b), s in zip(zip(pts[:-1], pts[1:]), seg):
        if run + s >= half and s > 0:
            t = (half - run) / s
            return a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])
        run += s
    return pts[-1]


def _lonlat(epsg, x, y):
    if not epsg or epsg in sr.cr._LONLAT_EPSG:
        return x, y
    return sr.to_lonlat(epsg, x, y)


# ------------------------------------------------------------------------------------------------ facility file ---
def _canon(h: str) -> str:
    key = re.sub(r"[^a-z]", "", h.lower())
    for f in FACILITY_FIELDS:
        if re.sub(r"[^a-z]", "", f.lower()) == key:
            return f
    return h


def read_facility(path: Path) -> tuple[list[dict], str | None]:
    """The rows of Facility_Review_Decisions.csv (tolerant, as Hazard reads it), and why it could not be read (then the
    desk never writes it)."""
    if not path.is_file():
        return [], None
    text = None
    for enc in ("utf-8-sig", "cp1252"):
        try:
            text = path.read_text(encoding=enc)
            break
        except UnicodeDecodeError:
            continue
        except OSError as exc:
            return [], str(exc)
    if text is None:
        return [], "not UTF-8 or Windows text"
    text = text.lstrip("﻿")
    if not text.strip():
        return [], None
    first = text.splitlines()[0]
    delim = max((",", ";", "\t"), key=first.count)
    if first.count(delim) == 0:
        delim = ","
    reader = csv.reader(io.StringIO(text), delimiter=delim)
    names = [_canon((h or "").strip()) for h in next(reader, [])]
    cols = {n for n in names if n}
    if not ("Kind" in cols and "Decision" in cols and ({"Lon", "Lat"} <= cols or {"X", "Y", "CRS"} <= cols)):
        return [], f"unrecognised columns {sorted(cols)}"
    rows = []
    for values in reader:
        if not any((v or "").strip() for v in values):
            continue
        rows.append({n: (v or "").strip() for n, v in zip(names, values) if n})
    return rows, None


def _kind_of(text: str) -> str | None:
    t = re.sub(r"[^a-z]", "", _text(text).lower())
    if t in ("railroad", "railroads", "rail", "rails", "railway", "railroadstretch"):
        return KIND_RAIL
    if t in ("crossing", "crossings", "bridge", "bridges", "culvert", "culverts", "bridgecrossing",
             "bridgesandcrossings", "bridgesculvertscrossings", "lowwatercrossing"):
        return KIND_CROSSING
    return None


def _row_at(row: dict) -> list[float] | None:
    try:
        return [float(row["Lon"].replace(",", ".")), float(row["Lat"].replace(",", "."))]
    except (KeyError, ValueError, AttributeError):
        return None


def _matches(row: dict, item: dict) -> bool:
    """A saved row is this item's: the same kind and its point on the item (Hazard's tolerances)."""
    if _kind_of(row.get("Kind")) != item["fkind"]:
        return False
    at = _row_at(row)
    if not at:
        return False
    if item["fkind"] == KIND_RAIL:
        return _feet_to_line(at, item.get("line") or [item["at"]]) <= LINE_MATCH_FT
    return item.get("at") is not None and _feet(at, item["at"]) <= POINT_MATCH_FT


def _facility_decision(row: dict) -> dict:
    dec = _text(row.get("Decision"))
    low = dec.lower()
    note = _text(row.get("Note"))
    if low.startswith("set trains"):
        code = "trains"
    elif low.startswith("confirm"):
        code = "confirm"
    elif low.startswith("exclude"):
        code = "exclude"
    elif low.startswith("overtopped: no") or low.startswith("not overtopped") or low.startswith("overtopped no"):
        code = "not"
    elif low.startswith(DEC_OVER_WASHED.lower()) or low.startswith("overtopped washed"):
        code = "washed"
    elif low.startswith("overtopped"):
        code = "washed" if note.lower().startswith("washed out") else "overtopped"
    else:
        code = "note" if dec or note else ""
    value = None
    try:
        value = float(_text(row.get("Value")).replace(",", "")) if _text(row.get("Value")) else None
    except ValueError:
        value = None
    return {"decision": code, "value": value, "note": note, "reviewer": _text(row.get("Reviewer")),
            "date": _text(row.get("Date")), "time": _text(row.get(sr.SAVED_AT)),
            "savedBy": "desk" if _text(row.get(sr.SAVED_BY)) == sr.SAVED_BY_DESK else "qgis", "raw": dec}


# ---------------------------------------------------------------------------------------------- desk store ---
def desk_store_path(dam_folder: Path) -> Path:
    return dam_folder / DESK_DIR / DESK_FILE


def read_desk_store(dam_folder: Path) -> tuple[list[dict], str | None]:
    path = desk_store_path(dam_folder)
    if not path.is_file():
        return [], None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        return [], str(exc)
    items = data.get("items") if isinstance(data, dict) else None
    if not isinstance(items, list):
        return [], "no items list"
    return [i for i in items if isinstance(i, dict) and _text(i.get("key"))], None


def write_desk_store(dam_folder: Path, items: list[dict]) -> Path:
    """<dam folder>/reviews/judgment_reviews.json and a .csv beside it (the same rows), written whole."""
    folder = dam_folder / DESK_DIR
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / DESK_FILE
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps({"format": DESK_FORMAT, "version": 1,
                               "note": "Engineer decisions on classify judgment items that DamSafety Hazard keeps no "
                                       "file for (dams in series). Written by DamIT Desk.",
                               "items": items}, indent=1), encoding="utf-8")
    tmp.replace(path)
    with open(folder / DESK_CSV, "w", newline="", encoding="utf-8-sig") as fh:
        w = csv.DictWriter(fh, fieldnames=DESK_FIELDS, extrasaction="ignore")
        w.writeheader()
        for i in items:
            at = i.get("at") or [None, None]
            w.writerow({"Kind": i.get("kind"), "Key": i.get("key"), "NID_ID": i.get("nid"), "Name": i.get("name"),
                        "Decision": i.get("decision"), "Note": i.get("note"), "Reviewer": i.get("reviewer"),
                        "Date": i.get("date"), "Saved_At": i.get("time"), "Auto": "yes" if i.get("auto") else "",
                        "Lon": at[0], "Lat": at[1]})
    return path


# ---------------------------------------------------------------------------------------------- the list ---
def _rail_items(cls_dir: Path) -> list[dict]:
    rows = sr._layer_rows(cls_dir / sr.RAIL_GPKG, (
        "fid", "Railroad", "Subdivision", "Passenger", "Length_ft", "Max_Depth_ft", "Max_Vel_fps", "First_Arrival_hr",
        "Trains_Per_Day", "Trains_Source", "ND_Class", "ND_Basis", "Notes", "Freeboard_ft", "geom")) or []
    out = []
    for i, r in enumerate(rows):
        epsg = r.get("_epsg")
        xy = sr.first_part_xy(r.get("geom"))
        mid = half_way(xy)
        at = _lonlat(epsg, *mid) if mid else None
        line = sr.shape_lonlat(r.get("geom"), epsg)
        name = " ".join(b for b in (_text(r.get("Railroad")), _text(r.get("Subdivision"))) if b)
        out.append({
            "key": f"rail:{r.get('fid', i + 1)}", "kind": "rail", "fkind": KIND_RAIL, "name": name or "Railroad",
            "ndClass": _text(r.get("ND_Class")), "basis": _text(r.get("ND_Basis")),
            "depthFt": _num(r.get("Max_Depth_ft")), "velFps": _num(r.get("Max_Vel_fps")),
            "freeboardFt": _num(r.get("Freeboard_ft")), "arrivalHr": _num(r.get("First_Arrival_hr")),
            "trains": _num(r.get("Trains_Per_Day")), "trainsSource": _text(r.get("Trains_Source")),
            "passenger": _text(r.get("Passenger")).lower() == "yes", "lengthFt": _num(r.get("Length_ft")),
            "notes": _text(r.get("Notes"))[:300],
            "at": [round(at[0], 7), round(at[1], 7)] if at else None, "line": line,
            "xy": [round(mid[0], 3), round(mid[1], 3)] if mid else None, "epsg": epsg,
        })
    return out


def _crossing_items(cls_dir: Path) -> list[dict]:
    rows = sr._layer_rows(cls_dir / sr.CROSSINGS_GPKG, (
        "fid", "Structure", "Category", "Structure_No", "Carries", "Crosses", "ADT", "ADT_Year", "Owner", "Year_Built",
        "Scour_Critical", "Flooded", "Max_Depth_ft", "Arrival_hr", "Channel_Depth_1m_ft", "Note", "Basis", "Source",
        "geom")) or []
    out = []
    for i, r in enumerate(rows):
        if _text(r.get("Flooded")).lower() != "yes":
            continue
        epsg = r.get("_epsg")
        xy = sr.first_part_xy(r.get("geom"))
        at = _lonlat(epsg, *xy[0]) if xy else None
        name = _text(r.get("Structure")) or _text(r.get("Carries")) or "Crossing"
        out.append({
            "key": f"crossing:{r.get('fid', i + 1)}", "kind": "crossing", "fkind": KIND_CROSSING, "name": name,
            "category": _text(r.get("Category")), "structNo": _text(r.get("Structure_No")),
            "crosses": _text(r.get("Crosses")), "adt": r.get("ADT") if isinstance(r.get("ADT"), int) else None,
            "depthFt": _num(r.get("Max_Depth_ft")), "channelFt": _num(r.get("Channel_Depth_1m_ft")),
            "arrivalHr": _num(r.get("Arrival_hr")), "source": _text(r.get("Source")),
            "notes": " ".join(b for b in (_text(r.get("Note")), _text(r.get("Basis"))) if b)[:300],
            "at": [round(at[0], 7), round(at[1], 7)] if at else None,
            "xy": [round(xy[0][0], 3), round(xy[0][1], 3)] if xy else None, "epsg": epsg,
        })
    return out


def _dam_items(cls_dir: Path, subject_nid: str) -> list[dict]:
    rows = sr._layer_rows(cls_dir / sr.SERIES_GPKG, (
        "fid", "Dam_Name", "NID_ID", "Hazard_Potential", "Height_ft", "Storage_acft", "Flooded", "Max_Depth_ft",
        "Arrival_hr", "Note", "Basis", "Source", "geom")) or []
    out = []
    me = nid_norm(subject_nid)
    for i, r in enumerate(rows):
        if _text(r.get("Flooded")).lower() != "yes":
            continue
        epsg = r.get("_epsg")
        xy = sr.first_part_xy(r.get("geom"))
        at = _lonlat(epsg, *xy[0]) if xy else None
        nid = _text(r.get("NID_ID"))
        out.append({
            "key": f"dam:{nid_norm(nid) or r.get('fid', i + 1)}", "kind": "dam", "name": _text(r.get("Dam_Name")) or nid,
            "nid": nid, "hazard": _text(r.get("Hazard_Potential")), "heightFt": _num(r.get("Height_ft")),
            "storageAcft": _num(r.get("Storage_acft")), "depthFt": _num(r.get("Max_Depth_ft")),
            "arrivalHr": _num(r.get("Arrival_hr")),
            "notes": " ".join(b for b in (_text(r.get("Note")), _text(r.get("Basis"))) if b)[:300],
            "self": bool(me) and nid_norm(nid) == me,
            "at": [round(at[0], 7), round(at[1], 7)] if at else None,
        })
    return out


def is_lone911(notes) -> bool:
    low = _text(notes).lower()
    return any(t in low for t in LONE911_NOTES)


def _lone911_items(gpkg: Path, saved: list[dict]) -> list[dict]:
    rows = sr._layer_rows(gpkg, ("fid", "Struct_ID", "Sources", "Address", "City", "Habitable", "ACER_Zone_Label",
                                 "ND_Outcome", "Max_Depth_ft", "Max_Vel_fps", "Notes", "ND_Site_NGUID", "geom")) or []
    dates = sr.dates_911(sr.outputs_of(gpkg))
    out = []
    for r in rows:
        d = r.get("Max_Depth_ft")
        if not (isinstance(d, (int, float)) and d > 0) or not is_lone911(r.get("Notes")):
            continue
        epsg = r.get("_epsg")
        at, bbox = sr._center(r.get("geom"), epsg)
        sid = r.get("Struct_ID") if r.get("Struct_ID") is not None else r.get("fid")
        decision = None
        if at and saved:
            near = min(saved, key=lambda s: _feet(at, s["_at"]))
            if _feet(at, near["_at"]) <= sr.MATCH_FT * 3:
                got = sr._decision_of(near)
                code = "built" if got["habitable"] == "yes" else "notbuilt" if got["habitable"] == "no" else ""
                decision = {"decision": code, "note": got["note"], "reviewer": got["reviewer"], "date": got["date"],
                            "time": got.get("time", ""), "savedBy": got["savedBy"]}
        out.append({
            "key": f"lone911:{sid}", "kind": "lone911", "structId": int(sid) if isinstance(sid, (int, float)) else None,
            "name": " ".join(b for b in (_text(r.get("Address")), _text(r.get("City"))) if b) or f"911 point {sid}",
            "habitable": _text(r.get("Habitable")), "zone": sr._zone(r), "depthFt": _num(d),
            "velFps": _num(r.get("Max_Vel_fps")), "notes": _text(r.get("Notes"))[:300],
            "date911": dates.get(_text(r.get("ND_Site_NGUID")).upper(), "") if r.get("ND_Site_NGUID") else "",
            "at": at, "bbox": bbox, "shape": sr.shape_lonlat(r.get("geom"), epsg), "decision": decision,
        })
    return out


KIND_ORDER = {"rail": 0, "dam": 1, "crossing": 2, "lone911": 3}
CLASS_RANK = {"high": 0, "medium": 1, "judgment": 1, "low": 2}


def judgment_list(gpkg: Path, subject_nid: str = "") -> dict:
    """The judgment items of one ndhazard:classify result (gpkg: its Habitable_Structures.gpkg), each with its saved
    decision: rail first (High stretches first), then dams in series, bridges / crossings (by ADT) and lone 911 points
    (deepest first). A dam in series with this dam's NID id is marked auto-dismissed."""
    if sr.is_us(gpkg):
        return {"profile": "us", "items": [], "facilityFile": "", "deskFile": "", "problems": []}
    out_dir = sr.outputs_of(gpkg)
    cls_dir = out_dir / "Classification"
    dam_folder = out_dir.parent
    fac_path = out_dir / FACILITY_FILE
    fac_rows, fac_problem = read_facility(fac_path)
    desk_rows, desk_problem = read_desk_store(dam_folder)
    saved_structs, _p = sr.read_decisions(out_dir / sr.REVIEW_FILE)
    items = _rail_items(cls_dir) + _dam_items(cls_dir, subject_nid) + _crossing_items(cls_dir) + \
        _lone911_items(gpkg, saved_structs)
    by_key = {_text(i.get("key")): i for i in desk_rows}
    for it in items:
        if it["kind"] in ("rail", "crossing"):
            hit = [r for r in fac_rows if _matches(r, it)]
            it["decision"] = _facility_decision(hit[-1]) if hit else None
        elif it["kind"] == "dam":
            got = by_key.get(it["key"])
            it["decision"] = ({"decision": "dismiss" if got.get("decision") == "dismissed" else "confirm",
                               "note": _text(got.get("note")), "reviewer": _text(got.get("reviewer")),
                               "date": _text(got.get("date")), "time": _text(got.get("time")),
                               "savedBy": "desk", "auto": bool(got.get("auto"))} if got else None)
            if it["self"] and not it["decision"]:
                it["auto"] = {"decision": "dismiss",
                              "note": f"This is the dam being classified (NID {it['nid']}), not a dam in series."}
    def order(i):
        if i["kind"] == "rail":
            return (0, CLASS_RANK.get(i.get("ndClass", "").lower(), 3), -(i.get("depthFt") or 0))
        if i["kind"] == "crossing":
            return (2, -(i.get("adt") or 0), -(i.get("depthFt") or 0))
        return (KIND_ORDER[i["kind"]], 0, -(i.get("depthFt") or 0))
    items.sort(key=order)
    for it in items:
        it.pop("fkind", None)
    return {
        "profile": "nd",
        "items": items,
        "facilityFile": str(fac_path),
        "deskFile": str(desk_store_path(dam_folder)),
        "problems": [p for p in (f"{fac_path.name}: {fac_problem}" if fac_problem else "",
                                 f"{DESK_FILE}: {desk_problem}" if desk_problem else "") if p],
    }


# --------------------------------------------------------------------------------------------- saving ---
def clean_judgment(items) -> list[dict]:
    """The screen's judgment decisions (rail, crossing, dam), checked; lone 911 points travel as structure decisions.
    Raises JudgmentError."""
    if items in (None, []):
        return []
    if not isinstance(items, list):
        raise JudgmentError("judgment decisions must be a list")
    if len(items) > MAX_ITEMS:
        raise JudgmentError(f"at most {MAX_ITEMS} judgment decisions at a time")
    allowed = {"rail": RAIL_DECISIONS, "crossing": CROSSING_DECISIONS, "dam": DAM_DECISIONS}
    out = []
    for i, d in enumerate(items):
        if not isinstance(d, dict):
            raise JudgmentError(f"judgment decision {i + 1} is not an object")
        kind, key, dec = _text(d.get("kind")), _text(d.get("key")), _text(d.get("decision"))
        if kind not in allowed or not key or dec not in allowed[kind]:
            raise JudgmentError(f"judgment decision {i + 1}: {kind or '?'} {dec or '(none)'} is not a decision the "
                                "desk saves")
        value = d.get("value")
        if kind == "rail" and dec == "trains":
            if not isinstance(value, (int, float)) or isinstance(value, bool) or not 0 <= value <= 500:
                raise JudgmentError(f"{key}: trains per day must be a number from 0 to 500")
            value = float(value)
        else:
            value = None
        out.append({"kind": kind, "key": key, "decision": dec, "value": value,
                    "note": " ".join(_text(d.get("note")).split())[:MAX_NOTE], "auto": d.get("auto") is True})
    return out


def write_judgment(gpkg: Path, decisions: list[dict], reviewer: str, log, subject_nid: str = "") -> dict:
    """Write rail / crossing decisions into Facility_Review_Decisions.csv (Hazard's format) and dam decisions into the
    desk store. {"ok", "facility", "desk", "skipped", "facilityFile", "deskFile"}; ok False with "error" when the
    facility file could not be read (it is then left alone)."""
    listing = judgment_list(gpkg, subject_nid)
    by_key = {i["key"]: i for i in listing["items"]}
    out_dir = sr.outputs_of(gpkg)
    fac_path = out_dir / FACILITY_FILE
    dam_folder = out_dir.parent
    day = time.strftime("%Y-%m-%d")
    stamp = time.strftime("%Y-%m-%d %H:%M")
    skipped: list[str] = []
    fac = [d for d in decisions if d["kind"] in ("rail", "crossing")]
    dams = [d for d in decisions if d["kind"] == "dam"]
    written_fac = written_desk = 0
    if fac:
        rows, problem = read_facility(fac_path)
        if problem:
            return {"ok": False, "error": f"{fac_path} could not be read ({problem}), so it was not changed"}
        for d in fac:
            it = by_key.get(d["key"])
            if not it or not it.get("at"):
                skipped.append(d["key"])
                continue
            it = {**it, "fkind": KIND_RAIL if it["kind"] == "rail" else KIND_CROSSING}
            rows = [r for r in rows if not _matches(r, it)]
            rows.append(_facility_row(it, d, reviewer, day, stamp))
            written_fac += 1
        if written_fac:
            extra: list[str] = []
            for r in rows:
                for k in r:
                    if k and k not in FACILITY_FIELDS and k not in extra:
                        extra.append(k)
            tmp = fac_path.with_name(fac_path.name + ".tmp")
            try:
                with open(tmp, "w", newline="", encoding="utf-8-sig") as fh:
                    w = csv.DictWriter(fh, fieldnames=FACILITY_FIELDS + extra, extrasaction="ignore")
                    w.writeheader()
                    for r in rows:
                        w.writerow(r)
                tmp.replace(fac_path)
            except PermissionError as exc:
                tmp.unlink(missing_ok=True)
                return {"ok": False, "error": f"{fac_path} is open in another program (Excel?): close it and save "
                                              f"again ({exc})"}
            log(f"Saved {written_fac} rail / bridge decision(s) in {fac_path} (DamSafety Hazard's road / facility "
                "review file; classify applies them).")
    if dams:
        store, problem = read_desk_store(dam_folder)
        if problem:
            return {"ok": False, "error": f"{desk_store_path(dam_folder)} could not be read ({problem})"}
        for d in dams:
            it = by_key.get(d["key"])
            if not it:
                skipped.append(d["key"])
                continue
            store = [s for s in store if _text(s.get("key")) != d["key"]]
            store.append({"kind": "dam", "key": d["key"], "nid": it.get("nid", ""), "name": it.get("name", ""),
                          "decision": "dismissed" if d["decision"] == "dismiss" else "confirmed", "note": d["note"],
                          "reviewer": reviewer, "date": day, "time": stamp, "auto": d.get("auto", False),
                          "at": it.get("at")})
            written_desk += 1
        if written_desk:
            path = write_desk_store(dam_folder, store)
            log(f"Saved {written_desk} dam-in-series decision(s) in {path} (the desk's judgment store: DamSafety "
                "Hazard keeps no file for these and does not read it yet).")
    return {"ok": True, "facility": written_fac, "desk": written_desk, "skipped": skipped,
            "facilityFile": str(fac_path), "deskFile": str(desk_store_path(dam_folder))}


def _facility_row(it: dict, d: dict, reviewer: str, day: str, stamp: str) -> dict:
    """One Facility_Review_Decisions.csv row for a rail stretch or a crossing (facility_review.set_decision's)."""
    note = d["note"]
    value = ""
    if it["kind"] == "rail":
        auto = "" if it.get("trains") is None else "{:g}".format(it["trains"])
        if d["decision"] == "trains" and d["value"] is not None and auto != "{:g}".format(d["value"]):
            dec = DEC_SET_TRAINS
            v = d["value"]
            value = "{:d}".format(int(v)) if float(v) == int(v) else "{:g}".format(v)
        elif d["decision"] == "exclude":
            dec = DEC_EXCLUDED
            note = "not overtopped" + (f": {note}" if note else "")
        else:
            dec = DEC_CONFIRMED
        detail = "{:.0f} ft; {}".format(it.get("lengthFt") or 0, it.get("trainsSource") or "")
        length = "{:.0f}".format(it.get("lengthFt") or 0)
    else:
        auto = it.get("category") or ""
        if d["decision"] == "not":
            dec = DEC_OVER_NO
        elif d["decision"] == "washed":
            dec = DEC_OVER_WASHED
        else:
            dec = DEC_OVER_YES
        detail = " ".join(x for x in (it.get("category") or "", it.get("structNo") or "",
                                      "over " + it["crosses"] if it.get("crosses") else "",
                                      "({})".format(it.get("source") or "")) if x)
        length = ""
    xy = it.get("xy") or ["", ""]
    epsg = it.get("epsg")
    return {"Kind": it["fkind"], "Name": it.get("name", ""), "Decision": dec, "Value": value, "Auto_Value": auto,
            "Note": note, "Reviewer": reviewer, "Date": day,
            "Lon": "{:.7f}".format(it["at"][0]), "Lat": "{:.7f}".format(it["at"][1]),
            "X": "{:.3f}".format(xy[0]) if xy[0] != "" else "", "Y": "{:.3f}".format(xy[1]) if xy[1] != "" else "",
            "CRS": f"EPSG:{epsg}" if epsg else "", "Length_ft": length, "Item_ID": "", "Detail": detail,
            sr.SAVED_BY: sr.SAVED_BY_DESK, sr.SAVED_AT: stamp}
