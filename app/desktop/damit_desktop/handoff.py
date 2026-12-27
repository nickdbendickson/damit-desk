"""Write the dam folder the DamIT plugins read. Does not start QGIS.

<work>/dams/<id>/dam.json is an "nd_dam_suite/dam_record" in both profiles. The DWR DamSafety plugins read only that
format, and so does the installed DamIT Runner 0.14.0 (damit_runner/compat/dam_record.py refuses any other "format"),
so a "damit/dam_record" left them without the dam's location, crest or ids (install test 2026-11-30; US profile
2026-12-01). A "damit/dam_record" the desk wrote earlier is relabelled (same layout, contents unchanged). Any other
file is left untouched."""

from __future__ import annotations

import json
import math
import os
import re
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

from damit_desktop.hazard_class import class_ordinal
from damit_desktop.nid_rule import NID_ID_RE, OTHER_INVENTORY_RE, is_nid_id, nid_rule  # noqa: F401 (DamIT Catalog's rule)

# One lock per dam folder. The desktop server runs one thread per request, so two jobs on the same dam would both
# read dam.json, merge, and write — the second clobbering the first (a lost field or status entry). Serialise the
# read-merge-write per folder. Keyed by resolved path; the set stays tiny (a handful of dams per session).
_folder_locks: dict[str, threading.Lock] = {}
_folder_locks_guard = threading.Lock()


def _folder_lock(folder: Path) -> threading.Lock:
    key = str(folder)
    with _folder_locks_guard:
        lock = _folder_locks.get(key)
        if lock is None:
            lock = threading.Lock()
            _folder_locks[key] = lock
        return lock

PHRASE = "proposed — embankment inserted from the drawn line"
FT = 0.3048
#: The desk's old US label (damit/dam_record): still read, relabelled on the next write.
FORMAT = "damit/dam_record"
#: The DWR DamSafety suite's record (DamSafety_Core/damsuite/dam_record.py): same layout, and the only format its
#: plugins and the installed DamIT Runner 0.14.0 load (any other "format" is refused, so they saw no record at all).
ND_FORMAT = "nd_dam_suite/dam_record"
#: Formats merged in place (same fields/sources/status layout).
ACCEPTED_FORMATS = (FORMAT, ND_FORMAT)


def record_format() -> str:
    """The format a dam.json gets: nd_dam_suite/dam_record in both profiles (DamIT Runner 0.14.0 reads no other)."""
    return ND_FORMAT
#: Provenance id stays the Crest wire name so existing dam.json sources keep matching this desk; product is DamIT Desk.
TOOL = "damit_crest"
#: Must match app/package.json / src/lib/crest/version.ts PACKAGE_VERSION (desk build stamps crest_version separately).
VERSION = "0.2.0"

#: Failure modes the desk knows. A missing or unknown one is PIPING, never overtopping (PierreD, 2026-11-05).
FAILURE_MODES = ("piping", "overtopping")
DEFAULT_FAILURE_MODE = "piping"


# NID_ID_RE, is_nid_id and nid_rule are DamIT Catalog's (damit_catalog/handoff.py, loaded by damit_desktop.nid_rule):
# the same rule DamIT Screener, Runner and Hazard apply, so Crest cannot drift from the plugins.
# The built-in fictional desk examples (src/lib/crest/samples.ts). Their ids are NOT NID IDs; they are handed off as
# samples (is_sample), never as NID inventory records.
DESK_SAMPLE_IDS = frozenset({"SAMPLE-4031", "DESK-014"})


def handoff_ids(dam: dict | None) -> dict:
    """The ids a dam is handed to the DamIT plugins under (PierreD, 2026-11-09: the dam inventory is the NID only).

    dam_id is the NID ID (ND00199) and nid_id the same, when the record has one (nidId, else nid). A record without a
    real NID ID is never given a made-up one: nid_id is None and dam_id is the desk record's own id. is_new is the
    desk's "New dam" box; is_sample marks a built-in fictional example. The plugins accept a record without an NID ID
    only when one of those is set (with a warning); anything else is rejected there."""
    dam = dam or {}
    nid = ""
    for raw in (dam.get("nidId"), dam.get("nid")):
        if is_nid_id(raw):
            nid = str(raw).strip().upper()
            break
    is_new = dam.get("isNew") is True
    is_sample = str(dam.get("nid") or "").strip().upper() in DESK_SAMPLE_IDS
    dwr = "" if nid else nd_structure_id(dam)
    dam_id = nid or dwr or str(dam.get("id") or "").strip() or "dam"
    return {"dam_id": dam_id, "nid_id": nid or None, "is_new": is_new, "is_sample": is_sample}


def nd_structure_id(dam: dict | None) -> str:
    """In the North Dakota profile only: the DWR id of a DWR dam, dugout or unknown structure picked from the ND
    structures list (nd-structures.ts puts it in ``nid``: DWR-16431, DUG-…, UNK-…), which the DWR DamSafety plugins
    take as the dam's id. Empty in the US profile, where another inventory's id is never a dam's id."""
    from damit_desktop import profile as desk_profile

    if not desk_profile.is_nd():
        return ""
    raw = str((dam or {}).get("nid") or "").strip().upper()
    return raw if raw and OTHER_INVENTORY_RE.match(raw) else ""


#: What an older desk (and Crest before it) put in the NID box of a dam added by hand, and what a dam.json with no id
#: still opens as (src/lib/crest/desk-file.ts recordFromDamJson). A placeholder every such record shares, never an id:
#: handoff_ids does not take it (it is not an NID ID), and nothing else may name a folder, a dam or a run by it.
PLACEHOLDER_NID = "NEW"


def is_placeholder_nid(value) -> bool:
    """True when the NID box holds the "NEW" placeholder (any case, padded), not an id."""
    return str(value or "").strip().upper() == PLACEHOLDER_NID


def dam_folder_name(dam: dict | None) -> str:
    """The name every job files this dam under in the work folder (dams/<name>, dem/<name>, landcover/<name>): the id
    it is handed off under (handoff_ids), made safe for a path.

    One rule for all of them, so a dam's studies, DEM and land cover sit with its dam.json, and two records share a
    folder only when they share an NID ID. The design-storm and river-flood studies and the two downloads used to take
    whatever the NID box held, so every dam whose box said NEW was filed in dams/NEW, dem/NEW and landcover/NEW, the
    second one's study over the first one's (DWR_Plugins #811)."""
    return safe_name(handoff_ids(dam)["dam_id"])


def old_placeholder_folder_note(work: Path, dam: dict | None) -> str | None:
    """What to say about <work>/dams/NEW when this dam's NID box says NEW; None for any other dam, or when there is no
    such folder.

    An earlier Crest handed every dam added by hand off as "NEW", and an earlier DamIT Desk ran the storm and river
    studies of every dam whose NID box said NEW there, so that folder may hold another dam. It is never written to or
    read for this dam; the note says whose name is on it."""
    if not is_placeholder_nid((dam or {}).get("nid")):
        return None
    dams = Path(work) / "dams"
    old, own = dams / PLACEHOLDER_NID, dams / dam_folder_name(dam)
    if own.name.upper() == PLACEHOLDER_NID or not old.is_dir():
        return None
    name = None
    try:
        name = json.loads((old / "dam.json").read_text(encoding="utf-8"))["fields"]["name"]
    except (OSError, ValueError, KeyError, TypeError):
        pass
    whose = f" (its dam.json is for {name.strip()})" if isinstance(name, str) and name.strip() else ""
    return (
        f"{old} was written by an earlier Crest or DamIT Desk, which used that one folder for every dam whose NID box "
        f"said NEW{whose}. It was not used or changed: this dam is in {own}. Results in the old folder may be another "
        "dam's, so run this dam again rather than taking them from there."
    )


def nid_problem(dam: dict | None) -> str | None:
    """Why the plugins would refuse this record (None when they accept it).

    The decision is DamIT Catalog's nid_rule applied to exactly the fields Crest hands off (handoff_ids), so Crest
    refuses what the plugins refuse: no NID ID and neither new nor a sample, an invalid nid_id, another inventory's id
    (DWR- / DUG- / UNK-) as dam_id even for a new dam or a sample, or two different NID IDs. One desk-side guard on
    top: a desk record's own id is never taken as its NID ID (the NID ID comes from the NID pick, nidId / nid).

    In the North Dakota profile the DWR DamSafety plugins take the record (they apply their own rules, and take DWR
    ids), so nothing is refused here, as in the old dwr_crest desk."""
    from damit_desktop import profile as desk_profile

    if desk_profile.is_nd():
        return None
    ids = handoff_ids(dam)
    error, _warning, nid = nid_rule(ids)
    if error is None and nid != ids["nid_id"]:
        error = (f"dam {ids['dam_id']!r}: the desk id looks like an NID ID but the record was not picked from the NID "
                 "(no nidId / nid)")
    if error is None:
        return None
    shown = str((dam or {}).get("nid") or "").strip()
    rule = f" (DamIT Catalog NID rule: {error})"
    if (ids["is_new"] or ids["is_sample"]) and OTHER_INVENTORY_RE.match(ids["dam_id"]):
        return (f"'{ids['dam_id']}' cannot go to the DamIT plugins, not even as a new dam or a sample: the plugins "
                "refuse another inventory's id (DWR-, DUG-, UNK-) as a dam's id. Pick the dam from the NID (National "
                "Inventory of Dams), or start a proposed dam from a blank New dam." + rule)
    what = f"'{shown}' is not an NID ID" if shown and not is_nid_id(shown) else "This record has no NID ID"
    return (f"{what}. The DamIT plugins take NID dams only: pick the dam from the NID (National Inventory of Dams), "
            "or tick New dam for a proposed dam that is not in the NID yet." + rule)


def resolved_failure_mode(dam: dict | None) -> str:
    mode = str((dam or {}).get("failureMode") or DEFAULT_FAILURE_MODE).strip().lower()
    return mode if mode in FAILURE_MODES else DEFAULT_FAILURE_MODE


def classification_block(dam: dict | None) -> dict | None:
    """The desk's jurisdiction choice for dam.json: preset mode (a preset id) or custom mode (method ids only).

    Thresholds are not written here; they live in the hazard catalog data file damit:classify reads."""
    raw = (dam or {}).get("classification")
    if not isinstance(raw, dict):
        return None
    mode = "custom" if raw.get("mode") == "custom" else "preset"
    out: dict = {"mode": mode}
    if mode == "preset":
        preset = str(raw.get("preset") or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_]{1,32}", preset):
            return None
        out["preset"] = preset
        label = raw.get("presetLabel")
        if isinstance(label, str) and label.strip():
            out["preset_label"] = label.strip()[:120]
    else:
        ids = [str(m) for m in (raw.get("methods") or []) if isinstance(m, str) and re.fullmatch(r"[SDMR]\d{1,2}[a-z]?", m)]
        out["methods"] = ids
    if raw.get("advisory") is True:
        out["apply_advisory"] = True
    if isinstance(raw.get("catalogVersion"), str):
        out["catalog_version"] = raw["catalogVersion"][:40]
    return out


class HandoffError(ValueError):
    """The folder was not written. The message says why."""


def safe_name(value) -> str:
    text = re.sub(r"[^\w\- ]+", "_", str(value or "")).strip()
    return text or "dam"


def _area(value):
    """A surface area: a positive number, else None (0 or blank is unknown, never an area; field test 2026-12-01)."""
    number = _num(value)
    return number if number is not None and number > 0 else None


def _num(value):
    if isinstance(value, bool) or value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(number):
        return None
    return number


def _point(feature):
    geom = (feature or {}).get("geometry") or {}
    if geom.get("type") != "Point":
        return None
    coords = geom.get("coordinates") or []
    if len(coords) < 2:
        return None
    lon, lat = _num(coords[0]), _num(coords[1])
    if lon is None or lat is None:
        return None
    return lon, lat


def _line(feature):
    geom = (feature or {}).get("geometry") or {}
    if geom.get("type") != "LineString":
        return None
    out = []
    for point in geom.get("coordinates") or []:
        if not isinstance(point, (list, tuple)) or len(point) < 2:
            continue
        lon, lat = _num(point[0]), _num(point[1])
        if lon is None or lat is None:
            return None
        out.append([lon, lat])
    return out if len(out) >= 2 else None


def line_midpoint(line) -> tuple[float, float] | None:
    """The point halfway along a lon/lat line (lengths on a local equirectangular plane, plenty for a dam crest), or
    None. Field test 2026-12-01: a drawn dam line is on the crest, so its middle is a better dam point than the
    inventory lon/lat or the reservoir point."""
    if not line or len(line) < 2:
        return None
    k = math.cos(math.radians(sum(p[1] for p in line) / len(line)))
    seg = [math.hypot((b[0] - a[0]) * k, b[1] - a[1]) for a, b in zip(line, line[1:])]
    half = sum(seg) / 2
    if half <= 0:
        return float(line[0][0]), float(line[0][1])
    for (a, b), s in zip(zip(line, line[1:]), seg):
        if s >= half:
            t = half / s if s else 0.0
            return a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
        half -= s
    return float(line[-1][0]), float(line[-1][1])


# EPSG:5070 (NAD83 / Conus Albers): the CRS the Runner's proposed-embankment block uses for line_xy
# (damit_runner/core/proposed.py json_safe_spec). conditioning.line_for_spec uses line_xy on an EPSG:5070 grid and
# projects line_lonlat onto any other DEM CRS, so the block carries both. GRS80; the drawn line is web-map lon/lat,
# taken as NAD83 (the WGS84/NAD83 difference, about 1 m, is below the DEM cell).
_ALBERS_A = 6378137.0
_ALBERS_F = 1 / 298.257222101
_ALBERS_LAT1, _ALBERS_LAT2, _ALBERS_LAT0, _ALBERS_LON0 = 29.5, 45.5, 23.0, -96.0


def _albers_q(sin_phi: float, e: float) -> float:
    es = e * sin_phi
    return (1 - e * e) * (sin_phi / (1 - es * es) - (1 / (2 * e)) * math.log((1 - es) / (1 + es)))


def lonlat_to_5070(lon: float, lat: float) -> tuple[float, float]:
    """Longitude/latitude (degrees) to EPSG:5070 metres (Snyder, Map Projections, eq. 14-1 to 14-12)."""
    e = math.sqrt(_ALBERS_F * (2 - _ALBERS_F))
    a = _ALBERS_A
    p1, p2, p0 = (math.radians(v) for v in (_ALBERS_LAT1, _ALBERS_LAT2, _ALBERS_LAT0))
    m1 = math.cos(p1) / math.sqrt(1 - (e * math.sin(p1)) ** 2)
    m2 = math.cos(p2) / math.sqrt(1 - (e * math.sin(p2)) ** 2)
    q0, q1, q2 = (_albers_q(math.sin(v), e) for v in (p0, p1, p2))
    n = (m1 * m1 - m2 * m2) / (q2 - q1)
    c = m1 * m1 + n * q1
    rho0 = a * math.sqrt(c - n * q0) / n
    rho = a * math.sqrt(c - n * _albers_q(math.sin(math.radians(lat)), e)) / n
    theta = n * math.radians(lon - _ALBERS_LON0)
    return rho * math.sin(theta), rho0 - rho * math.cos(theta)


def _replace(tmp: Path, path: Path, tries: int = 20) -> None:
    """os.replace, retried briefly on PermissionError. On Windows a replace onto a file another thread is replacing
    or reading at that instant fails with 'Access is denied' (seen in CI on the concurrent-write test); a few
    milliseconds later it goes through. Elsewhere the first try succeeds."""
    for i in range(tries):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if i == tries - 1:
                raise
            time.sleep(0.01 * (i + 1))


def _dump(path: Path, obj) -> None:
    """Write JSON atomically. A crash mid-write must not leave a truncated dam.json — write_dam_folder then
    refuses to overwrite it (not a valid record) and the folder is stuck until someone deletes the file by hand.
    Write to a unique sibling .part, then os.replace (the pattern write_bytes already uses for binary exports).
    The temp name carries pid+thread id so two threads writing the same file (e.g. shared geometry exports) do
    not share one .part and race each other's replace."""
    tmp = path.with_name(f"{path.name}.{os.getpid()}.{threading.get_ident()}.part")
    try:
        tmp.write_text(json.dumps(obj, indent=2) + "\n", encoding="utf-8")
        _replace(tmp, path)
    except OSError:
        try:
            tmp.unlink()
        except OSError:
            pass
        raise


def _feature(kind: str, feature) -> dict | None:
    if not isinstance(feature, dict):
        return None
    geom = feature.get("geometry")
    if not isinstance(geom, dict) or not geom.get("type"):
        return None
    props = dict(feature.get("properties") or {})
    props["crest_role"] = kind
    return {"type": "Feature", "geometry": geom, "properties": props}


def _dem_point(dam: dict):
    """A point the user typed in the DEM's own coordinates, or None.

    Longitude and latitude are not this point. A UTM guess is not this point.
    """
    box = dam.get("lisflood") if isinstance(dam.get("lisflood"), dict) else {}
    x, y = _num(box.get("pointX")), _num(box.get("pointY"))
    if x is None or y is None:
        x, y = _num(dam.get("pointX")), _num(dam.get("pointY"))
    if x is None or y is None:
        return None
    return [x, y]


def _tied_datum_text(dam: dict, datum_block: dict) -> str | None:
    """The datum of the desk's tied elevations (crestNavdFt, streambedNavdFt, poolNavdFt).

    The desk converts stated elevations to NAVD88 (an NGVD29 offset, or a local 0-300 ft crest tied to the DEM crest),
    so the values are NAVD88 unless the tie failed. Labelling them with the stated datum put a DEM-tied ~1,630 ft crest
    in dam.json as "local", and an NGVD29 dam's shifted value as "NGVD29 ft".
    """
    stated = dam.get("statedDatum") or ""
    warnings = datum_block.get("warnings") if isinstance(datum_block.get("warnings"), list) else []
    if any(str(w).startswith("No DEM tie") for w in warnings):
        # A local crest that could not be tied is left as stated.
        return {"Local": "local", "NGVD29": "NGVD29 ft", "NAVD88": "NAVD88 ft"}.get(stated)
    if stated == "NGVD29" and datum_block.get("offsetFt") is None:
        # No VERTCON shift or entered offset: the values are still NGVD29.
        return "NGVD29 ft"
    if stated not in STATED_DATUMS and datum_block.get("offsetFt") is None:
        # Field test 2026-12-01 (ND00199): a blank datum is not NAVD88. The desk's own analysis takes the values as
        # NAVD88, but nothing says they are, so neither dam.json nor ELEV_DATUM claims a datum (the job log warns
        # instead). A blank-datum local crest tied to the DEM crest (offsetFt set) is NAVD88: it is the DEM's value.
        return None
    return "NAVD88 ft"


#: The datums the Record step's "Stated datum" offers (types.ts DatumName). "" is not stated.
STATED_DATUMS = ("NAVD88", "NGVD29", "Local")



# dam.json field -> the desk record's provenance key, so a field's source names where the value came from.
_PROVENANCE_KEY = {
    "height_ft": "heightFt",
    "storage_acft": "storageAcFt",
    "surface_area_ac": "surfaceAreaAc",
    "dam_length_ft": "lengthFt",
    "top_of_dam_ft": "crestFt",
    "top_of_dam_datum": "statedDatum",
    "streambed_ft": "streambedFt",
    "streambed_datum": "statedDatum",
    "normal_pool_ft": "normalPoolFt",
    "county": "county",
}


def _source_note(dam: dict, key: str) -> str:
    """Where a field came from: the inventory field it was read from (e.g. "DWR streambed__navd88"), else "DamIT Crest desk"."""
    prov = dam.get("provenance") if isinstance(dam.get("provenance"), dict) else {}
    entry = prov.get(_PROVENANCE_KEY.get(key, ""))
    if isinstance(entry, dict):
        src = str(entry.get("src") or "").strip()
        field = str(entry.get("field") or "").strip()
        if src == "DEM":
            return f"DamIT Crest desk, {field}" if field else "DamIT Crest desk, typed from DEM"
        if src and field:
            return f"{src} {field} via DamIT Crest desk"
    return "DamIT Crest desk"


#: dam.json fields the desk owns: what the engineer edits on the Record / Draw steps. On a re-run the desk's value
#: replaces the file's (code audit 2026-12-01: a height or crest fixed in the desk used to reach the plugins as the old
#: value, silently). Every other field (county, normal pool, length, a plugin's own values) is only filled when empty.
DESK_FIELDS = ("name", "nid_id", "height_ft", "storage_acft", "surface_area_ac", "top_of_dam_ft", "top_of_dam_datum",
               "streambed_ft", "streambed_datum", "lon", "lat")
#: The datum fields: a datum the desk wrote earlier and no longer states is taken out, not left claiming NAVD88.
_DATUM_FIELDS = ("top_of_dam_datum", "streambed_datum")
_REL_TOL = 1e-6   # DamSafety Core dam_record.REL_TOL: the same number


def _same_value(a, b) -> bool:
    """dam_record._same: numbers within 1e-6 relative, text case-insensitive and stripped."""
    if isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool)             and not isinstance(b, bool):
        return math.isclose(float(a), float(b), rel_tol=_REL_TOL, abs_tol=0.0)
    if isinstance(a, str) and isinstance(b, str):
        return a.strip().casefold() == b.strip().casefold()
    return a == b


def _merge_fields(dam: dict, incoming: dict, fields: dict, sources: dict, conflicts: list, when: str) -> list[str]:
    """Merge the desk's values into dam.json's fields; returns one log line per changed field.

    An empty field takes the desk's value. A DESK_FIELDS field the desk now gives differently is replaced (the desk
    wins: it is what the engineer typed last); when the old value came from another tool (a plugin, or no recorded
    source) the change goes in `conflicts` as DamSafety Core's dam_record records an applied overwrite (field, old,
    new, old_source, new_source, when, applied: true). Other fields keep their value."""
    lines = []
    source = lambda key: {"tool": TOOL, "version": VERSION, "when": when, "note": _source_note(dam, key)}  # noqa: E731
    for key, value in incoming.items():
        old = fields.get(key)
        if value in (None, ""):
            if key in _DATUM_FIELDS and old not in (None, "") and (sources.get(key) or {}).get("tool") == TOOL:
                del fields[key]
                sources.pop(key, None)
                lines.append(f"{key} {old} removed (desk: the datum is not stated)")
            continue
        if old in (None, ""):
            fields[key] = value
            sources[key] = source(key)
            continue
        if key not in DESK_FIELDS or _same_value(old, value):
            continue
        old_source = sources.get(key) if isinstance(sources.get(key), dict) else {}
        new_source = source(key)
        if old_source.get("tool") != TOOL:
            conflicts.append({"field": key, "old": old, "new": value, "old_source": dict(old_source),
                              "new_source": dict(new_source), "when": when, "applied": True})
        fields[key] = value
        sources[key] = new_source
        by = "" if old_source.get("tool") in (None, "", TOOL) else f"; was {old_source.get('tool')}'s"
        lines.append(f"{key} {old} → {value} (desk{by})")
    return lines


def write_dam_folder(work: Path, dam: dict, analysis: dict, append_status: bool = True) -> tuple[Path, list[str]]:
    """<work>/dams/<id>/dam.json plus the drawn geometries and the hydrograph.

    An existing dam.json keeps the values of the fields the desk does not own (DESK_FIELDS); the desk's own fields
    take the desk's current value, an overwritten plugin value recorded in `conflicts`. When append_status is true
    one screened status entry is appended.
    A plain folder export passes append_status=false so repeated exports do not keep
    growing the status list. A file that is not a suite record is left untouched.

    The read-merge-write is serialised per folder (see _folder_lock) so two concurrent
    jobs on the same dam cannot clobber each other's dam.json.
    """
    dam = dam or {}
    analysis = analysis or {}
    datum_block = analysis.get("datum") if isinstance(analysis.get("datum"), dict) else {}
    breach_block = analysis.get("breach") if isinstance(analysis.get("breach"), dict) else {}
    screen = analysis.get("screen") if isinstance(analysis.get("screen"), dict) else {}
    ids = handoff_ids(dam)
    dam_id = ids["dam_id"]
    folder = Path(work) / "dams" / safe_name(dam_id)
    folder.mkdir(parents=True, exist_ok=True)
    notes: list[str] = []
    old = old_placeholder_folder_note(Path(work), dam)
    if old:
        notes.append(old)
    geom = dam.get("geometry") if isinstance(dam.get("geometry"), dict) else {}
    breach = _point(geom.get("breachPoint"))
    reservoir = _point(geom.get("reservoirPoint"))
    line = _line(geom.get("damLine"))
    crest = _num(datum_block.get("crestNavdFt"))
    # The breach bottom, tied the same way as the crest (Docs & QA N3). Written with its own datum field.
    streambed = _num(datum_block.get("streambedNavdFt"))
    datum_text = _tied_datum_text(dam, datum_block)
    incoming = {
        "dam_id": dam_id,
        "name": dam.get("name") or None,
        "nid_id": ids["nid_id"],
        "is_new": ids["is_new"],
        **({"is_sample": True} if ids["is_sample"] else {}),
        "county": dam.get("county") or None,
        "height_ft": _num(dam.get("heightFt")),
        "storage_acft": _num(dam.get("storageAcFt")),
        "surface_area_ac": _area(dam.get("surfaceAreaAc")),
        "dam_length_ft": _num(dam.get("lengthFt")),
        "top_of_dam_ft": crest,
        "normal_pool_ft": _num(datum_block.get("poolNavdFt")),
        "top_of_dam_datum": datum_text if crest is not None else None,
        "streambed_ft": streambed,
        "streambed_datum": datum_text if streambed is not None else None,
    }
    # The dam point the Runners read when none is given ("breach / dam point"): the drawn breach point, else the middle
    # of the drawn dam line, else the record's own lon/lat; the reservoir point (in the pool, not on the crest) last.
    # Field test 2026-12-01: ndbreach:rundam stopped with "the dam folder's dam.json has no location".
    if breach:
        incoming["lon"], incoming["lat"] = breach
    elif line:
        incoming["lon"], incoming["lat"] = line_midpoint(line)
    elif _num(dam.get("lon")) is not None and _num(dam.get("lat")) is not None:
        incoming["lon"], incoming["lat"] = float(dam["lon"]), float(dam["lat"])
    elif reservoir:
        incoming["lon"], incoming["lat"] = reservoir
    # crs is the CRS of projected x/y. Lon/lat does not set it.

    path = folder / "dam.json"
    with _folder_lock(folder):
        if path.is_file():
            try:
                record = json.loads(path.read_text(encoding="utf-8"))
            except json.JSONDecodeError as exc:
                raise HandoffError(f"{path} is not valid JSON. It was not overwritten.") from exc
            if not isinstance(record, dict) or record.get("format") not in ACCEPTED_FORMATS:
                raise HandoffError(f"{path} is not a DamIT dam record. It was not overwritten.")
            if record.get("format") == FORMAT and record_format() == ND_FORMAT:
                # Same layout: only the label changes, so the plugins read the record the desk already wrote.
                record["format"] = ND_FORMAT
                notes.append(
                    f"dam.json relabelled {ND_FORMAT} (was {FORMAT}) so the DamIT Runner and DWR DamSafety plugins read it. "
                    "Its fields, sources and status are unchanged."
                )
        else:
            record = {
                "format": record_format(),
                "format_version": 1,
                "fields": {},
                "sources": {},
                "status": [],
                "conflicts": [],
            }
        fields = record.setdefault("fields", {})
        sources = record.setdefault("sources", {})
        if not isinstance(fields, dict) or not isinstance(sources, dict):
            raise HandoffError(f"{path} has a damaged fields or sources block. It was not overwritten.")
        when = datetime.now(timezone.utc).isoformat(timespec="seconds")
        if not isinstance(record.get("conflicts"), list):
            record["conflicts"] = []
        notes += _merge_fields(dam, incoming, fields, sources, record["conflicts"], when)
        cls = classification_block(dam)
        if cls is not None:
            # The desk's current choice replaces the previous one; it is context for the plugins, not a result.
            record["classification"] = {**cls, "tool": TOOL, "when": when}
        existing = record.get("proposed_embankment")
        if isinstance(existing, dict) and existing.get("line_xy"):
            notes.append(
                "Kept the proposed embankment already in dam.json. It already has a crest line in map coordinates."
            )
        elif line and crest is not None and ids["is_new"]:
            # A new (proposed) dam: the Runner raises this embankment onto the DEM it reads. line_xy is the drawn
            # line in EPSG:5070 (the block's crs, as the Runner's own proposed-dam tool writes it); on a DEM in
            # another CRS the Runner projects line_lonlat instead (conditioning.line_for_spec).
            record["proposed_embankment"] = {
                "phrase": PHRASE,
                "dam_id": dam_id,
                "crs": "EPSG:5070",
                "line_xy": [[round(x, 2), round(y, 2)] for x, y in (lonlat_to_5070(lon, lat) for lon, lat in line)],
                "line_lonlat": [[round(x, 7), round(y, 7)] for x, y in line],
                "crest_m": round(float(crest) * FT, 3),
                "crest_len_m": round(float(_num(dam.get("lengthFt")) or 0) * FT, 2),
                "height_m": round(float(_num(dam.get("heightFt")) or 0) * FT, 3),
            }
            notes.append(
                "Proposed embankment: the drawn line is in dam.json as line_xy (EPSG:5070) and longitude and latitude. "
                "The Runner raises it onto the DEM, projecting the line when the DEM is in another CRS."
            )
        elif line:
            # An existing dam is already in the DEM: no embankment is inserted. The Runner reads dam_line.geojson
            # from this folder and projects it to the DEM CRS for the dam position and the toe band.
            notes.append(
                "Dam line written to dam_line.geojson (longitude and latitude). The Runner projects it to the DEM CRS "
                "for the dam position and the toe band. An existing dam is already in the DEM, so no embankment is inserted."
            )
        # What this record used of the suite's shared defaults (the desk's settings.ts assumptions()), the same
        # top-level entry a Runner run writes. Another tool's entry is kept: DamIT Crest fills it only when it is
        # empty or its own; the screened status entry below always carries DamIT Crest's.
        assume = analysis.get("assumptions") if isinstance(analysis.get("assumptions"), dict) else None
        if assume:
            existing_assume = record.get("assumptions")
            if not isinstance(existing_assume, dict) or existing_assume.get("tool") in (None, "", assume.get("tool")):
                record["assumptions"] = assume
            else:
                notes.append(
                    f"Kept the assumptions entry {existing_assume.get('tool')} already wrote in dam.json. "
                    "DamIT Crest's own is on its screened status entry."
                )
        if append_status:
            reasons = screen.get("reasons") if isinstance(screen.get("reasons"), list) else []
            # A record written by another tool may carry "status": null (or a non-list); setdefault would
            # then return that value and .append() would raise AttributeError instead of the graceful
            # HandoffError. Coerce to a list, as fields/sources are guarded above.
            if not isinstance(record.get("status"), list):
                record["status"] = []
            record["status"].append({
                "step": "screened",
                "tool": TOOL,
                "version": VERSION,
                "when": when,
                "result": {
                    "level": screen.get("level"),
                    "level_label": screen.get("label"),
                    "method": dam.get("method"),
                    "failure_mode": resolved_failure_mode(dam),
                    "fitted_peak_cfs": _num(breach_block.get("peakCfs")),
                    "width_ft": _num(breach_block.get("widthFt")),
                    "notes": reasons,
                    "preview": True,
                    **({"starting_pool_ft": _num(breach_block.get("startPoolNavdFt")),
                        "starting_pool_rule": breach_block.get("startPoolLabel")}
                       if breach_block.get("startPoolLabel") else {}),
                    **({"assumptions": assume} if assume else {}),
                },
            })
        _dump(path, record)

    pieces = []
    for kind, feature in (
        ("reservoir", geom.get("reservoirPoint")),
        ("breach", geom.get("breachPoint")),
        ("dam_line", geom.get("damLine")),
        ("downstream_area", geom.get("aoi")),
    ):
        feat = _feature(kind, feature)
        name = {
            "reservoir": "reservoir_point.geojson",
            "breach": "breach_point.geojson",
            "dam_line": "dam_line.geojson",
            "downstream_area": "downstream_area.geojson",
        }[kind]
        if feat:
            _dump(folder / name, feat)
            pieces.append(feat)
    _dump(folder / "layout.geojson", {"type": "FeatureCollection", "features": pieces})

    series = breach_block.get("series") if isinstance(breach_block.get("series"), list) else []
    lines = ["time_hours,discharge_cms"]
    for point in series:
        if not isinstance(point, dict):
            continue
        t_hr, q_cfs = _num(point.get("tHr")), _num(point.get("qCfs"))
        if t_hr is None or q_cfs is None:
            continue
        lines.append(f"{t_hr:.4f},{q_cfs / 35.3146667:.4f}")
    (folder / "hydrograph.csv").write_text("\n".join(lines) + "\n", encoding="utf-8")
    cfs_lines = ["time_hr,discharge_cfs"]
    for point in series:
        if not isinstance(point, dict):
            continue
        t_hr, q_cfs = _num(point.get("tHr")), _num(point.get("qCfs"))
        if t_hr is None or q_cfs is None:
            continue
        cfs_lines.append(f"{t_hr:.4f},{q_cfs:.4f}")
    inputs = folder / "inputs"
    inputs.mkdir(exist_ok=True)
    runner_csv = inputs / "breach_hydrograph.csv"
    if runner_csv.is_file():
        notes.append("Left inputs/breach_hydrograph.csv already in the dam folder.")
    else:
        runner_csv.write_text("\n".join(cfs_lines) + "\n", encoding="utf-8")
        notes.append(
            "Wrote inputs/breach_hydrograph.csv (time_hr, discharge_cfs). "
            "The Runner reads it only for the own-hydrograph method."
        )
    return folder, notes


# \Z, not $: in Python $ also matches just before a trailing newline, so "evil.par\n" would pass. \Z anchors the
# true end of the string.
_FILE_OK = re.compile(
    r"^(?:[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.(?:par|bci|bdy|geojson|kml|csv)|inputs/[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.csv)\Z"
)


def write_named_files(folder: Path, files) -> list[str]:
    """Extra desk exports (LISFLOOD package, flood strip, PLSS). Names are a fixed pattern."""
    written = []
    if not isinstance(files, dict):
        return written
    for name, text in files.items():
        if not isinstance(name, str) or not isinstance(text, str) or not _FILE_OK.match(name):
            continue
        if len(text) > 5_000_000:
            continue
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        written.append(name)
    return written


#: Fields of the one-dam point layer, named as DamIT Screener's dam record (damit_screener.core.steps.DAM_FIELDS).
POINT_FIELDS = ("dam_id", "name", "nid_id", "is_new", "is_sample", "height_ft", "storage_acft", "top_of_dam_elev_ft", "normal_pool_elev_ft",
                "surface_area_ac", "hydrograph_csv", "failure_mode")


def write_dam_point(folder: Path, dam: dict, analysis: dict | None = None) -> Path | None:
    """<folder>/dam_point.geojson: this one dam as a point layer (EPSG:4326) for a screener's DAMS parameter.

    Field names follow the DamIT dam record (feet, acre-feet), so no FIELD_MAP is needed. None when the dam has
    no position (breach point, reservoir point, or lon/lat)."""
    dam = dam or {}
    datum = (analysis or {}).get("datum") if isinstance((analysis or {}).get("datum"), dict) else {}
    geom = dam.get("geometry") if isinstance(dam.get("geometry"), dict) else {}
    pos = _point(geom.get("breachPoint")) or _point(geom.get("reservoirPoint"))
    if not pos and _num(dam.get("lon")) is not None and _num(dam.get("lat")) is not None:
        pos = (float(dam["lon"]), float(dam["lat"]))
    if not pos:
        return None
    ids = handoff_ids(dam)
    hydro = Path(folder) / "inputs" / "breach_hydrograph.csv"
    props = {
        "dam_id": ids["dam_id"],
        "name": dam.get("name") or None,
        "nid_id": ids["nid_id"],
        "is_new": ids["is_new"],
        "is_sample": ids["is_sample"],
        "height_ft": _num(dam.get("heightFt")),
        "storage_acft": _num(dam.get("storageAcFt")),
        "top_of_dam_elev_ft": _num(datum.get("crestNavdFt")),
        "normal_pool_elev_ft": _num(datum.get("poolNavdFt")),
        "surface_area_ac": _area(dam.get("surfaceAreaAc")),
        "hydrograph_csv": str(hydro) if hydro.is_file() else None,
        "failure_mode": resolved_failure_mode(dam),
    }
    layer = {
        "type": "FeatureCollection",
        "name": "damit_dam_point",
        "features": [{"type": "Feature", "properties": props,
                      "geometry": {"type": "Point", "coordinates": [pos[0], pos[1]]}}],
    }
    path = Path(folder) / "dam_point.geojson"
    _dump(path, layer)
    return path


def write_classify_record(folder: Path, dam: dict) -> Path:
    """<folder>/damit_dam.json: the flat dam record damit:classify's DAM_JSON reads.

    current_class is the class of record as an ordinal 0-4 (hazard_class.class_ordinal), omitted when it cannot be
    mapped; the original text goes in class_of_record_text for people (classify ignores it). is_new is always written
    as a boolean, false unless the desk's "New dam" box is ticked."""
    dam = dam or {}
    raw_class = dam.get("classOfRecord")
    ids = handoff_ids(dam)
    record = {
        "dam_id": ids["dam_id"],
        "nid_id": ids["nid_id"],
        "name": dam.get("name") or None,
        "storage_acft": _num(dam.get("storageAcFt")),
        "height_ft": _num(dam.get("heightFt")),
        "current_class": class_ordinal(raw_class),
        "class_of_record_text": raw_class.strip() if isinstance(raw_class, str) and raw_class.strip() else None,
        "is_new": ids["is_new"],
        "is_sample": True if ids["is_sample"] else None,
        "failure_mode": resolved_failure_mode(dam),
    }
    path = Path(folder) / "damit_dam.json"
    _dump(path, {k: v for k, v in record.items() if v is not None})
    return path
