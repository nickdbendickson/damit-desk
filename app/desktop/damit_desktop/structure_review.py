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

DamIT Hazard (the US profile) does not read this file: it keeps habitable_review.json (damit:reviewhabitable). Its
list and writer are structure_review_us; run_review picks by the GeoPackage's name.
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
from damit_desktop.qgis_run import allowed_work_roots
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
#: Hazard's structures.CAT_UNVERIFIED: the desk's "Unsure" (the engineer looked and could not tell); _apply_review sets
#: Habitable = Unverified and persons 0, so it stays out of the class under either habitability rule.
CAT_UNVERIFIED = "Unverified"
TYPE_HOUSE = "House on foundation"
TYPE_MOBILE = "Mobile home"
#: The desk's choices -> (Category, ACER_Type). "Not a dwelling" with people in it is Hazard's occupied
#: non-residential (its ACER type stays the automatic one); not habitable needs no type.
DECISION_CATEGORY = {
    ("yes", "house"): (CAT_DWELLING, TYPE_HOUSE),
    ("yes", "mobile"): (CAT_DWELLING, TYPE_MOBILE),
    ("yes", "other"): (CAT_OCCUPIED, ""),
    ("no", ""): (CAT_NOT_HABITABLE, ""),
    ("unsure", ""): (CAT_UNVERIFIED, ""),
}
#: Source families in Hazard's Sources column -> the words the screen shows.
SOURCE_WORDS = {"NSI": "NSI", "NDGISHUB": "911", "FEMA_STRUCTURES": "footprint", "MS_BUILDINGS": "footprint",
                "OSM_CAMPS": "campground"}
#: dvchart.SOURCES_911 (lower case), plus Hazard's ND GIS Hub family.
SOURCES_911 = ("nd911", "nd_911", "911", "e911", "ng911", "address_point_911", "ndgishub")
GROUP_TEXT = {
    1: "Unverified, in a high-danger or judgment zone",
    2: "Habitable by the existing rule only (not a 911 point, not reviewed)",
    3: "Unverified, or flagged by Hazard for a look",
    4: "Already reviewed",
}
#: Hazard's own reasons to look at a structure (review.review_reasons, as portfolio.open_review_from_csv reads them
#: back from the layer's columns and Notes), in the screen's words. Code -> label.
REASONS = {
    "unverified": "Habitability unverified",
    "legacy": "Habitable by the existing rule only",
    "judgment": "ACER judgment zone",
    "near": "Near a zone boundary",
    "velocity": "Zone set by velocity",
    "conflict": "Sources disagree (house / mobile home)",
    "mobile": "Mobile home by shape or park lot",
    "lone911": "911 point with no building",
    "outbuilding": "Probably an outbuilding",
    "siteAddress": "ND site address, sources say otherwise",
    "moved": "Point moved onto an outline",
    "lifeline": "Possible lifeline facility",
    "noOccupancy": "Occupied, no occupancy data",
    "evalFailed": "Evaluation failed",
}
#: Hazard Notes texts (structures.NOTE_* / site notes) -> reason code, matched lower case.
NOTE_REASONS = (
    ("evaluation failed", "evalFailed"),
    ("footprint shape (possible single-wide", "mobile"),
    ("mobile-home park / lot address", "mobile"),
    ("mobile-home evidence on a building", "mobile"),
    ("911 point with no building", "lone911"),
    ("911 address point with no building", "lone911"),
    ("probably an outbuilding", "outbuilding"),
    ("outbuilding:", "outbuilding"),
    ("nd site address", "siteAddress"),
    ("moved onto this outline", "moved"),
    ("occupied building without occupancy data", "noOccupancy"),
)
#: The Saved_By column the desk adds to a row it writes (ReviewStore.save keeps extra columns; a row saved again in
#: QGIS's Review tab is a new row without it, so blank = saved in QGIS).
SAVED_BY = "Saved_By"
SAVED_BY_DESK = "DamIT Desk"
#: The time the desk saved a row (ReviewStore's Date column has the day only), another extra column ReviewStore keeps.
SAVED_AT = "Saved_At"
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
    if path.name not in (STRUCTURES_GPKG, cr.GPKG_NAME):
        raise ReviewError(f"the structure review reads {STRUCTURES_GPKG} (ndhazard:classify) or {cr.GPKG_NAME} "
                          f"(damit:classify), not {path.name}")
    return path


def is_us(gpkg: Path) -> bool:
    """damit:classify's GeoPackage (US profile): its review is DamIT Hazard's habitable_review.json."""
    return gpkg.name == cr.GPKG_NAME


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


def reasons_of(r: dict) -> list[str]:
    """Hazard's reasons to look at one wet structure (REASONS codes), from the layer's columns and Notes."""
    out: list[str] = []
    hab = _text(r.get("Habitable")).lower()
    if hab == "unverified":
        out.append("unverified")
    elif hab == "yes" and not is_911(r.get("Sources")):
        out.append("legacy")
    if _text(r.get("ND_Outcome")).lower().startswith("judgment") or _zone(r) == "JUDGMENT":
        out.append("judgment")
    if _text(r.get("Near_Threshold")):
        out.append("near")
    if _text(r.get("Zone_On_Velocity")).lower() == "yes":
        out.append("velocity")
    if _text(r.get("Type_Conflict")).lower() == "yes":
        out.append("conflict")
    if _text(r.get("Lifeline")).lower() == "yes":
        out.append("lifeline")
    notes = _text(r.get("Notes")).lower()
    for text, code in NOTE_REASONS:
        if text in notes and code not in out:
            out.append(code)
    return out


def group_of(r: dict, reasons: list[str] | None = None) -> int | None:
    """The review group of one wet structure (GROUP_TEXT), or None when it needs no look."""
    hab = _text(r.get("Habitable")).lower()
    reviewed = bool(_text(r.get("Reviewed")))
    if reviewed:
        return 4
    if hab == "unverified":
        return 1 if _zone(r) in ("HIGH", "JUDGMENT") else 3
    if hab == "yes" and not is_911(r.get("Sources")):
        return 2
    flagged = [c for c in (reasons if reasons is not None else reasons_of(r)) if c not in ("unverified", "legacy")]
    return 3 if flagged else None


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
    habitable = ("no" if cat == CAT_NOT_HABITABLE else "yes" if cat in (CAT_DWELLING, CAT_OCCUPIED) else
                 "unsure" if cat == CAT_UNVERIFIED else "")
    kind = ("other" if cat == CAT_OCCUPIED else "mobile" if typ == TYPE_MOBILE else
            "house" if habitable == "yes" else "")
    persons = None
    try:
        if _text(row.get("Persons")):
            persons = int(float(row["Persons"].replace(",", ".")))
    except ValueError:
        persons = None
    return {"habitable": habitable, "kind": kind, "persons": persons, "note": _text(row.get("Note")),
            "reviewer": _text(row.get("Reviewer")), "date": _text(row.get("Date")),
            "time": _text(row.get(SAVED_AT)), "category": cat, "acerType": typ,
            "savedBy": "desk" if _text(row.get(SAVED_BY)) == SAVED_BY_DESK else "qgis"}


def _inside(at: list[float], bbox: list[float] | None, feet: float) -> bool:
    """at within `feet` of the box [w, s, e, n] (lon/lat)."""
    if not bbox:
        return False
    lat = math.radians(at[1])
    dlat = feet / 20_902_231.0 * 180 / math.pi
    dlon = dlat / max(math.cos(lat), 0.01)
    return bbox[0] - dlon <= at[0] <= bbox[2] + dlon and bbox[1] - dlat <= at[1] <= bbox[3] + dlat


def orphans_of(saved: list[dict], boxes: list[list[float]]) -> list[dict]:
    """Saved decisions no structure of the layer is at (within MATCH_FT of its outline box). A "Not habitable" one is
    expected there: Hazard leaves not-habitable structures out of Habitable_Structures.gpkg. Any other one belongs to a
    structure that is dry now, was moved or is gone, and Classify applies it to nothing."""
    out = []
    for i, row in enumerate(saved):
        if any(_inside(row["_at"], b, MATCH_FT) for b in boxes):
            continue
        d = _decision_of(row)
        sid = _text(row.get("Struct_ID"))
        out.append({"key": f"{i}:{row['_at'][0]:.7f},{row['_at'][1]:.7f}", "at": row["_at"], "structId": sid,
                    "decision": d, "expected": d["category"] == CAT_NOT_HABITABLE,
                    "sources": sources_of(row.get("Sources"))})
    return out


#: Vertices of a footprint or a stretch sent to the review map (a house has a handful; a long rail stretch is thinned).
SHAPE_MAX_POINTS = 200


def first_part_xy(blob) -> list[tuple[float, float]]:
    """The points of the first part of a GeoPackage geometry in the layer's own CRS: a point, a line or a polygon's
    outer ring; [] when the blob cannot be read."""
    import struct

    if not blob or len(blob) < 8 or bytes(blob[:2]) != b"GP":
        return []
    off = 8 + cr._ENVELOPE_BYTES.get((blob[3] >> 1) & 7, 0)
    try:
        order = "<" if blob[off] == 1 else ">"
        gtype = struct.unpack_from(order + "I", blob, off + 1)[0] % 1000
        if gtype in (4, 5, 6, 7):
            if not struct.unpack_from(order + "I", blob, off + 5)[0]:
                return []
            off += 9  # the first part of the Multi* geometry
        pts, _end = cr._wkb_parse(bytes(blob), off)
    except (struct.error, IndexError):
        return []
    return [(float(x), float(y)) for x, y in pts]


def shape_lonlat(blob, epsg) -> list[list[float]]:
    """The first part of a geometry as [[lon, lat], ...] (thinned to SHAPE_MAX_POINTS), or [] in a CRS the desk does
    not know."""
    pts = first_part_xy(blob)
    if len(pts) > SHAPE_MAX_POINTS:
        step = math.ceil(len(pts) / SHAPE_MAX_POINTS)
        pts = pts[::step] + [pts[-1]]
    out = []
    for x, y in pts:
        ll = (x, y) if not epsg or epsg in cr._LONLAT_EPSG else to_lonlat(epsg, x, y)
        if ll is None:
            return []
        out.append([round(ll[0], 7), round(ll[1], 7)])
    return out


#: The ND GIS Hub address points classify downloaded (outputs/_downloads/NDGISHUB_address_points_<date>_<hash>.geojson).
ADDRESS_GLOB = "NDGISHUB_address_points_*.geojson"
_dates_cache: dict[str, tuple[float, dict]] = {}


def dates_911(out_dir: Path) -> dict[str, str]:
    """{Site_NGUID (upper case): "YYYY-MM-DD"} of the 911 address points' DateUpdate (else Effective), from the newest
    address-point download of the run; {} when there is none. Cached by file and time."""
    import datetime

    files = sorted((out_dir / "_downloads").glob(ADDRESS_GLOB), key=lambda p: p.stat().st_mtime) \
        if (out_dir / "_downloads").is_dir() else []
    if not files:
        return {}
    src = files[-1]
    stamp = src.stat().st_mtime
    hit = _dates_cache.get(str(src))
    if hit and hit[0] == stamp:
        return hit[1]
    out: dict[str, str] = {}
    try:
        data = json.loads(src.read_text(encoding="utf-8"))
        for f in data.get("features") or []:
            p = (f or {}).get("properties") or {}
            key = _text(p.get("Site_NGUID") or p.get("LOCAL_ID")).upper()
            when = p.get("DateUpdate") if p.get("DateUpdate") not in (None, "") else p.get("Effective")
            if not key or when in (None, ""):
                continue
            if isinstance(when, (int, float)) and not isinstance(when, bool):
                # ArcGIS dates: milliseconds since 1970 (UTC)
                day = datetime.datetime.fromtimestamp(when / 1000, datetime.timezone.utc).date().isoformat()
            else:
                day = _text(when)[:10]
            out[key] = day
    except (OSError, ValueError, TypeError, OverflowError):
        out = {}
    _dates_cache[str(src)] = (stamp, out)
    return out


def review_list(gpkg: Path) -> dict:
    """The structures to review in one ND classify result, worst first, each with its saved decision (if any).
    damit:classify's GeoPackage is read by structure_review_us."""
    if is_us(gpkg):
        from damit_desktop import structure_review_us

        return structure_review_us.review_list(gpkg)
    try:
        con = sqlite3.connect(f"file:{gpkg.as_posix()}?mode=ro", uri=True)
        try:
            table, epsg, cols = cr._nd_table(con)
            pick = [c for c in ("fid", "Struct_ID", "Sources", "Address", "City", "Occupancy", "Habitable", "ACER_Type",
                                "ACER_Zone_Label", "Danger_Zone", "ND_Outcome", "Persons", "Max_Depth_ft", "Max_Vel_fps",
                                "Type_Conflict", "Lifeline", "Near_Threshold", "Zone_On_Velocity",
                                "Reviewed", "Notes", "ND_Site_NGUID", "geom") if c in cols]
            raw = [dict(zip(pick, v)) for v in con.execute(
                f'select {", ".join(chr(34) + c + chr(34) for c in pick)} from "{table}"')]
        finally:
            con.close()
    except sqlite3.Error as exc:
        raise ReviewError(f"could not read {gpkg.name}: {exc}") from exc
    out_dir = outputs_of(gpkg)
    dates = dates_911(out_dir)
    decisions_path = out_dir / REVIEW_FILE
    saved, problem = read_decisions(decisions_path)
    rows: list[dict] = []
    boxes: list[list[float]] = []
    wet = unverified = 0
    for r in raw:
        if saved:
            _c, b = _center(r.get("geom"), epsg)
            if b:
                boxes.append(b)
        depth = r.get("Max_Depth_ft")
        if not (isinstance(depth, (int, float)) and depth > 0):
            continue
        wet += 1
        if _text(r.get("Habitable")).lower() == "unverified":
            unverified += 1
        reasons = reasons_of(r)
        group = group_of(r, reasons)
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
            "reasons": reasons,
            "at": at,
            "bbox": bbox,
            # the footprint (or the point's buffer circle) for the review map
            "shape": shape_lonlat(r.get("geom"), epsg),
            # the 911 record's date (ND GIS Hub DateUpdate), for a 911 address point
            "date911": dates.get(_text(r.get("ND_Site_NGUID")).upper(), "") if r.get("ND_Site_NGUID") else "",
            "decision": decision,
        })
    zone_rank = {"HIGH": 0, "JUDGMENT": 1, "LOW": 2}
    rows.sort(key=lambda x: (x["group"], zone_rank.get(x["zone"], 3), -(x["depthFt"] or 0)))
    return {
        "profile": "nd",
        "gpkg": str(gpkg),
        "outputs": str(out_dir),
        "reasonText": REASONS,
        "groupText": GROUP_TEXT,
        "orphans": orphans_of(saved, boxes),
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
    counts.update(other_counts(out_dir))
    out["counts"] = counts
    out["rule"] = habitable_rule_applied(out_dir)
    return out


#: Hazard's other result layers the diff counts (outputs/Classification/<name>.gpkg).
ROADS_GPKG, RAIL_GPKG = "Roads_Inundated.gpkg", "Rail_Inundated.gpkg"
CROSSINGS_GPKG, SERIES_GPKG = "Bridges_Culverts_Crossings.gpkg", "Dams_In_Series.gpkg"


def _layer_rows(path: Path, columns: tuple[str, ...]) -> list[dict] | None:
    """The rows of a one-layer GeoPackage with the columns it has of `columns` (geometry as "geom"), or None when the
    file is missing or unreadable."""
    if not path.is_file():
        return None
    try:
        con = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True)
        try:
            table, epsg, cols = cr._nd_table(con)
            pick = [c for c in columns if c in cols]
            if not pick:
                return []
            rows = [dict(zip(pick, v)) for v in con.execute(
                f'select {", ".join(chr(34) + c + chr(34) for c in pick)} from "{table}"')]
            for r in rows:
                r["_epsg"] = epsg
            return rows
        finally:
            con.close()
    except sqlite3.Error:
        return None


def other_counts(out_dir: Path) -> dict:
    """Overtopped road stretches (all, ND High, ND Medium), inundated rail stretches (all, High), flooded bridges /
    culverts / crossings and flooded dams in series, from Hazard's layers (0 when a layer is missing)."""
    cls_dir = out_dir / "Classification"
    roads = _layer_rows(cls_dir / ROADS_GPKG, ("ND_Class",)) or []
    rail = _layer_rows(cls_dir / RAIL_GPKG, ("ND_Class",)) or []
    cross = _layer_rows(cls_dir / CROSSINGS_GPKG, ("Flooded",)) or []
    dams = _layer_rows(cls_dir / SERIES_GPKG, ("Flooded",)) or []
    cls = lambda r: _text(r.get("ND_Class")).lower()  # noqa: E731
    return {"roads": len(roads), "roadsHigh": sum(cls(r) == "high" for r in roads),
            "roadsMedium": sum(cls(r) == "medium" for r in roads),
            "rail": len(rail), "railHigh": sum(cls(r) == "high" for r in rail),
            "crossings": sum(_text(r.get("Flooded")).lower() == "yes" for r in cross),
            "damsInSeries": sum(_text(r.get("Flooded")).lower() == "yes" for r in dams)}


def habitable_rule_applied(out_dir: Path) -> str | None:
    """"legacy" or "reviewed": the habitability rule the last classify applied (its summary's "rule applied:" line under
    HABITABILITY (911 / REVIEWED RULE)), else None."""
    import re

    path = out_dir / "Hazard_Classification_Summary.txt"
    try:
        text = path.read_text(encoding="utf-8", errors="replace") if path.is_file() else ""
    except OSError:
        return None
    m = re.search(r"rule applied:\s*(legacy|reviewed)", text)
    return m.group(1) if m else None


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
        orphan = d.get("orphan") is True and d.get("clear") is True
        if orphan:
            sid = None
        elif not isinstance(sid, int) or isinstance(sid, bool):
            raise ReviewError(f"decision {i + 1} has no structure id")
        at = d.get("at")
        if not (isinstance(at, list) and len(at) == 2 and all(isinstance(v, (int, float)) for v in at)
                and -180 <= at[0] <= 180 and -90 <= at[1] <= 90):
            raise ReviewError(f"structure {sid if sid is not None else i + 1} has no location")
        if d.get("clear") is True:
            out.append({"id": sid, "at": [float(at[0]), float(at[1])], "clear": True, **({"orphan": True} if orphan else {})})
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
import time

from qgis.core import (QgsProcessingAlgorithm, QgsProcessingParameterFile, QgsProcessingParameterString,
                       QgsProcessingOutputString, QgsProcessingException, QgsVectorLayer, QgsCoordinateReferenceSystem,
                       QgsCoordinateTransform, QgsGeometry, QgsPointXY, QgsProject)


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
            if d.get("orphan") and d.get("clear"):
                # a saved decision no structure of the layer is at: removed by its own place (review.MATCH_FT)
                p = to_layer.transform(QgsPointXY(d["at"][0], d["at"][1]))
                n = store.remove_decision({"geom": QgsGeometry.fromPointXY(p), "id": "", "families": set()}, crs, ctx)
                if n:
                    cleared += n
                else:
                    skipped.append("{:.6f},{:.6f}".format(d["at"][0], d["at"][1]))
                continue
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
                row["Saved_By"] = "DamIT Desk"   # structure_review.SAVED_BY: blank on rows saved in QGIS
                row["Saved_At"] = time.strftime("%Y-%m-%d %H:%M")   # structure_review.SAVED_AT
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
        cmd = [exe, "run", qr.script_arg(script), "--", f"GPKG={gpkg}", f"DECISIONS={data}", f"REVIEWER={reviewer}"]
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
    """Save and re-run: the figures before, the structure decisions written through Hazard, the judgment decisions
    (judgment_review: rail and bridges into Hazard's Facility_Review_Decisions.csv, dams in series into the desk's
    store), Classify again (with habitable_rule = reviewed when asked), the figures after.

    review: {"gpkg", "reviewer", "decisions": [...structure decisions], "judgment": [...], "habitableRule":
    "reviewed" | "legacy" | ""}. Any one of the three is enough: with no decision and a rule, it only re-classifies."""
    from damit_desktop import judgment_review as jr
    from damit_desktop import qgis_run as qr
    from damit_desktop import structure_review_us as us

    review = review if isinstance(review, dict) else {}
    rule = _text(review.get("habitableRule")).lower()
    rule = rule if rule in ("reviewed", "legacy") else ""
    try:
        gpkg = structures_gpkg(str(review.get("gpkg") or ""))
        raw = review.get("decisions")
        decisions = (us.clean_decisions if is_us(gpkg) else clean_decisions)(raw) if raw else []
        judgment = [] if is_us(gpkg) else jr.clean_judgment(review.get("judgment"))
    except BrowserIOError as exc:
        log(f"Structure review: {exc}. Nothing was saved.")
        return {"ok": False, "stopped": True}
    if is_us(gpkg):
        rule = ""  # DamIT Hazard has no habitability-rule option
    if not decisions and not judgment and not rule:
        log("Structure review: no decisions to save. Nothing was saved.")
        return {"ok": False, "stopped": True}
    reviewer = " ".join(_text(review.get("reviewer")).split())[:80]
    if not reviewer and (decisions or judgment):
        log("Structure review: type the reviewer's name. Nothing was saved.")
        return {"ok": False, "stopped": True}
    out_dir = outputs_of(gpkg)
    summary = (lambda: us.run_summary(gpkg)) if is_us(gpkg) else (lambda: run_summary(out_dir, gpkg))
    before = summary()
    saved = {"ok": True, "written": 0, "cleared": 0, "skipped": [], "file": str(out_dir / REVIEW_FILE)}
    if decisions:
        saved = (us.write_decisions if is_us(gpkg) else write_decisions)(gpkg, decisions, reviewer, log, cancel)
        if not saved.get("ok"):
            log(f"Structure review: not saved: {saved.get('error')}. Classify was not run again.")
            return {"ok": False, "stopped": True, "cancelled": bool(saved.get("cancelled"))}
        log(f"Saved: {saved['written']} decision(s)" + (f", {saved['cleared']} removed" if saved["cleared"] else "")
            + (f"; not found at their place (not saved): structure(s) {', '.join(saved['skipped'])}"
               if saved["skipped"] else "") + f". File: {saved['file']}")
    judged = {"facility": 0, "desk": 0, "skipped": [], "facilityFile": "", "deskFile": ""}
    if judgment:
        judged = jr.write_judgment(gpkg, judgment, reviewer, log, qr.handoff_ids(dam)["nid_id"])
        if not judged.get("ok"):
            log(f"Judgment items: not saved: {judged.get('error')}. Classify was not run again.")
            return {"ok": False, "stopped": True}
        if judged["skipped"]:
            log(f"Judgment items not in the latest classify result (not saved): {', '.join(judged['skipped'])}")
    if rule:
        dam = {**dam, "habitableRule": rule}
        log("Habitability rule for this run: " + ("habitable_rule = reviewed (only ND 911 address points and "
                                                   "structures an engineer reviewed habitable count)" if rule ==
                                                   "reviewed" else "the existing rule (legacy)") + ".")
    log("Running Classify again so the decisions apply…")
    started = time.time()
    res = qr.run_classify(dam, analysis, work, log, files, cancel=cancel, receptors=receptors)
    after = summary()
    fresh = gpkg.is_file() and gpkg.stat().st_mtime >= started - 1
    res = dict(res)
    res["review"] = {"before": before, "after": after, "written": saved["written"], "cleared": saved["cleared"],
                     "skipped": saved["skipped"] + judged.get("skipped", []), "file": saved["file"],
                     "judgmentWritten": judged.get("facility", 0) + judged.get("desk", 0),
                     "facilityFile": judged.get("facilityFile", ""), "deskFile": judged.get("deskFile", ""),
                     "rule": rule or None,
                     "reclassified": bool(res.get("ok")) and fresh, "at": time.strftime("%Y-%m-%d %H:%M")}
    if not res.get("ok"):
        log("The decisions are saved; Classify did not finish, so the class shown is the earlier one. Run Classify again.")
    return res


#: Raster files the review map's depth layer reads (a model's maximum depth).
DEPTH_SUFFIXES = (".tif", ".tiff", ".vrt", ".img", ".asc", ".flt")
#: The review map's depth window: at most this many cells a side (one structure's neighbourhood).
DEPTH_MAX_SIDE = 512


def _raster_file(want: str) -> Path | None:
    """`want` (a path, or "path|layer") as a resolved raster file on this machine, else None."""
    if not isinstance(want, str) or not want.strip() or "\x00" in want:
        return None
    p = Path(want.strip().split("|")[0]).expanduser()
    if p.suffix.lower() not in DEPTH_SUFFIXES or not p.is_file():
        return None
    return p.resolve()


def _in_work_roots(real: Path) -> bool:
    """Whether a resolved path is one of the allowed work folders (qgis_run.allowed_work_roots) or inside one: the
    rule every other file-serving endpoint keeps for a page-supplied path."""
    return any(real == r or r in real.parents for r in allowed_work_roots())


def depth_raster(gpkg: Path, requested: str = "") -> Path | None:
    """The depth raster of a classify result: the flood model's "Depth (Max).tif" in the dam folder (both profiles put
    it there), else the one classify read (requested: the desk's hazardResult.depthRaster, honoured only inside an
    allowed work folder since it comes from the page), else (ND) the one in Hazard's Last_Run_Snapshot.json (written
    by the plugin in the work folder); only raster files. None when none is there. ReviewError, naming the work
    folders and the remedy, when the only depth raster is the requested one and it lies outside them: the engineer
    typed that path (a model not run by the desk), so "none was typed" would send them the wrong way."""
    folder = gpkg.parents[2] if not is_us(gpkg) else gpkg.parents[1]
    own = folder / "Depth (Max).tif"
    if own.is_file():
        return own.resolve()
    typed = _raster_file(requested)
    if typed is not None and _in_work_roots(typed):
        return typed
    if not is_us(gpkg):
        # Hazard's Last_Run_Snapshot.json keeps {scenario: depth raster} of the run
        try:
            snap = json.loads(outputs_of(gpkg).joinpath(*SNAPSHOT).read_text(encoding="utf-8"))
            rasters = snap.get("rasters") if isinstance(snap, dict) else None
            for v in (rasters.values() if isinstance(rasters, dict) else ()):
                found = _raster_file(v)
                if found is not None:
                    return found
        except (OSError, ValueError):
            pass
    if typed is not None:
        roots = ", ".join(str(r) for r in allowed_work_roots())
        raise ReviewError(f"the depth raster {typed} is outside the desk's work folders ({roots}), so the review map "
                          "does not read it: copy it into the dam folder as Depth (Max).tif, or set DAMIT_WORK_ROOTS "
                          "to allow its folder")
    return None


def depth_window(gpkg: Path, query: dict) -> tuple[bytes, dict]:
    """(little-endian float32 cells, {"width", "height", "bbox", "file"}) of the depth raster in a lon/lat box, through
    the same gdalwarp the local DEM uses (localdem.read_window). Values are in the raster's own unit."""
    from damit_desktop import localdem

    requested = (query.get("depth") or [""])[0]
    src = depth_raster(gpkg, requested)
    if src is None:
        typed = str(requested).strip().split("|")[0] if isinstance(requested, str) else ""
        if typed:
            raise ReviewError(f"no depth raster: the dam folder has no Depth (Max).tif and the typed {typed} is not a "
                              f"raster file ({', '.join(DEPTH_SUFFIXES)}) on this machine")
        raise ReviewError("no depth raster: the dam folder has no Depth (Max).tif and no depth raster was typed")
    bbox, width, height, _cell = localdem.parse_request(query)
    if width > DEPTH_MAX_SIDE or height > DEPTH_MAX_SIDE:
        raise ReviewError(f"at most {DEPTH_MAX_SIDE} cells a side")
    try:
        raw = localdem.read_window(str(src), bbox, width, height, 0.5)
    except Exception as exc:  # gdalwarp missing or failed
        raise ReviewError(str(exc)) from exc
    return raw, {"width": width, "height": height, "bbox": list(bbox), "file": str(src), "nodata": localdem.NODATA}
