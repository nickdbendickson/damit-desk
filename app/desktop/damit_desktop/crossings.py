"""Mapped streams and road crossings at the dam (New study phase 2 checks): does the model grid resolve the main
channel, and where do roads cross a stream (so the modeller confirms a culvert, or the road ponds the flood)?

Two national services, both reached once on a button and kept on the record (stdlib only, never raises):
- USGS 3D Hydrography Program (3DHP) flowlines (hydro.nationalmap.gov): the mapped channels, with Strahler stream
  order. The nearest channel to the dam is the main channel; its order and name are reported.
- Census TIGER/Line roads (tigerweb.geo.census.gov): local, secondary and primary road centre lines. Where a road
  line crosses a stream line in the study area, that is a road crossing: a culvert or bridge is needed there, or the
  grid treats the road as a solid fill and ponds the flood behind it (the Casselton embankment problem).

Channel width is estimated from the basin's drainage area with the Bieger et al. (2015) regional hydraulic-geometry
regression (continental US bankfull width, W[m] = 2.70 · DA[km²]^0.352), not measured; it is a guide for the cell-size
check, not a surveyed width. The desk does not carry culvert sizes: a crossing is flagged, its size is not known here.
"""

from __future__ import annotations

import datetime
import json
import math
import urllib.parse
import urllib.request
from pathlib import Path

FLOWLINES = "https://hydro.nationalmap.gov/arcgis/rest/services/3DHP_all/MapServer/50/query"
#: TIGER/Line road layers: local (8), secondary (5) and primary (2) roads.
TIGER_ROADS = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation/MapServer/{layer}/query"
TIGER_LAYERS = (8, 5, 2)
#: 3DHP flowline types that are a channel on the ground (not a pipeline or an area feature).
STREAM_TYPES = ("Channel Line", "Connector", "Waterbody Connector")
#: Most features read per layer (the services page at 2000; one page is plenty for a study area).
MAX_FEATURES = 2000
FT = 0.3048
MI2_KM2 = 2.58998811
#: Bieger et al. 2015 (JAWRA 51(4)) continental-US bankfull width: W[m] = A·DA[km²]^B.
BIEGER_A, BIEGER_B = 2.70, 0.352
#: Two crossings within this distance (deg, ~30 m) are the same crossing (a road and its lanes, a braided reach).
DEDUPE_DEG = 3e-4
#: Most crossings returned (ranked nearest the dam first).
MAX_CROSSINGS = 60


class CrossingsError(RuntimeError):
    pass


def bankfull_width_ft(drainage_mi2: float | None) -> float | None:
    """Estimated bankfull channel width (ft) from the drainage area, or None when it is unknown."""
    if drainage_mi2 is None or not (drainage_mi2 > 0 and math.isfinite(drainage_mi2)):
        return None
    return BIEGER_A * (drainage_mi2 * MI2_KM2) ** BIEGER_B / FT


def _get(url: str, params: dict, fetch, timeout: float = 120):
    u = url + "?" + urllib.parse.urlencode(params)
    if fetch:
        return fetch(u)
    req = urllib.request.Request(u, headers={"User-Agent": "DamIT-Desk", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 (fixed https hosts)
        return json.loads(r.read().decode("utf-8"))


def _envelope(box) -> dict:
    w, s, e, n = box
    return {"xmin": w, "ymin": s, "xmax": e, "ymax": n, "spatialReference": {"wkid": 4326}}


def _query(url: str, box, out_fields: str, fetch, extra: dict | None = None) -> list:
    params = {"where": (extra or {}).pop("where", "1=1") if extra else "1=1",
              "geometry": json.dumps(_envelope(box)), "geometryType": "esriGeometryEnvelope", "inSR": "4326",
              "outSR": "4326", "spatialRel": "esriSpatialRelIntersects", "outFields": out_fields,
              "returnGeometry": "true", "resultRecordCount": str(MAX_FEATURES), "f": "geojson"}
    if extra:
        params.update(extra)
    j = _get(url, params, fetch)
    return (j or {}).get("features") or []


def _lines(feature) -> list:
    g = feature.get("geometry") or {}
    if g.get("type") == "LineString":
        return [g.get("coordinates") or []]
    if g.get("type") == "MultiLineString":
        return [ln for ln in (g.get("coordinates") or []) if ln]
    return []


def streams(box, fetch=None) -> list:
    """The mapped channels in the box: [{"order", "name", "lines": [[(lon, lat), ...], ...]}]."""
    where = "featuretypelabel IN (" + ",".join(f"'{t}'" for t in STREAM_TYPES) + ")"
    out = []
    for f in _query(FLOWLINES, box, "streamorder,gnisidlabel", fetch, {"where": where}):
        lines = [[(float(p[0]), float(p[1])) for p in ln if len(p) >= 2] for ln in _lines(f)]
        lines = [ln for ln in lines if len(ln) >= 2]
        if lines:
            p = f.get("properties") or {}
            out.append({"order": p.get("streamorder"), "name": p.get("gnisidlabel"), "lines": lines})
    return out


def roads(box, fetch=None) -> list:
    """The road centre lines in the box: [{"name", "mtfcc", "lines": [...]}]."""
    out = []
    for layer in TIGER_LAYERS:
        for f in _query(TIGER_ROADS.format(layer=layer), box, "NAME,MTFCC", fetch):
            lines = [[(float(p[0]), float(p[1])) for p in ln if len(p) >= 2] for ln in _lines(f)]
            lines = [ln for ln in lines if len(ln) >= 2]
            if lines:
                p = f.get("properties") or {}
                out.append({"name": p.get("NAME"), "mtfcc": p.get("MTFCC"), "lines": lines})
    return out


def _seg_cross(a, b, c, d):
    """The crossing point of segments a-b and c-d (lon/lat), or None. A short planar test is fine at a stream's size."""
    (x1, y1), (x2, y2), (x3, y3), (x4, y4) = a, b, c, d
    den = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3)
    if abs(den) < 1e-15:
        return None
    t = ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / den
    u = ((x3 - x1) * (y2 - y1) - (y3 - y1) * (x2 - x1)) / den
    if 0 <= t <= 1 and 0 <= u <= 1:
        return (x1 + t * (x2 - x1), y1 + t * (y2 - y1))
    return None


def _road_class(mtfcc: str | None) -> str:
    """A TIGER MTFCC road code to plain words."""
    return {"S1100": "interstate or highway", "S1200": "secondary road", "S1400": "local road",
            "S1500": "4WD / unpaved road", "S1630": "ramp", "S1640": "service road",
            "S1740": "private or logging road"}.get(str(mtfcc or ""), "road")


def road_crossings(road_lines: list, stream_lines: list, point) -> list:
    """Every road-over-stream crossing: [{"lat","lon","road","roadClass","stream","streamOrder","distM"}], nearest the
    dam first, close duplicates dropped."""
    lon0, lat0 = point
    mlat = 111_320.0
    mlon = 111_320.0 * math.cos(math.radians(lat0))
    found = []
    for r in road_lines:
        for rl in r["lines"]:
            for a, b in zip(rl, rl[1:]):
                for s in stream_lines:
                    for sl in s["lines"]:
                        for c, d in zip(sl, sl[1:]):
                            p = _seg_cross(a, b, c, d)
                            if p is None:
                                continue
                            dist = math.hypot((p[0] - lon0) * mlon, (p[1] - lat0) * mlat)
                            found.append({"lat": round(p[1], 5), "lon": round(p[0], 5), "road": r.get("name"),
                                          "roadClass": _road_class(r.get("mtfcc")), "stream": s.get("name"),
                                          "streamOrder": s.get("order"), "distM": round(dist)})
    found.sort(key=lambda x: x["distM"])
    kept = []
    for c in found:
        if not any(abs(c["lat"] - k["lat"]) < DEDUPE_DEG and abs(c["lon"] - k["lon"]) < DEDUPE_DEG for k in kept):
            kept.append(c)
    return kept[:MAX_CROSSINGS]


def main_channel(stream_list: list, point) -> dict | None:
    """The main channel at the dam: of the streams nearest the dam point, the one of highest order (so the creek the
    dam sits on wins over a tributary that happens to pass a few metres closer)."""
    lon0, lat0 = point
    mlat = 111_320.0
    mlon = 111_320.0 * math.cos(math.radians(lat0))
    near = []
    for s in stream_list:
        d = min((math.hypot((x - lon0) * mlon, (y - lat0) * mlat) for ln in s["lines"] for x, y in ln), default=None)
        if d is not None:
            near.append((d, s))
    if not near:
        return None
    near.sort(key=lambda t: t[0])
    closest = near[0][0]
    # among the streams within 300 m of the nearest, the highest order is the main channel
    band = [t for t in near if t[0] <= closest + 300.0]
    d, s = max(band, key=lambda t: (t[1].get("order") or 0, -t[0]))
    return {"order": s.get("order"), "name": s.get("name"), "nearestM": round(d)}


def collect(point, box, drainage_mi2: float | None, fetch=None) -> dict:
    """The streams-and-crossings reply the page keeps. Raises on a network error; at_point wraps it."""
    stream_list = streams(box, fetch)
    road_list = roads(box, fetch)
    if not stream_list:
        raise CrossingsError("no mapped streams here (3DHP has not mapped this area, or the box is off the river)")
    channel = main_channel(stream_list, point)
    crossings = road_crossings(road_list, [s for s in stream_list], point)
    return {"ok": True, "source": "USGS 3DHP flowlines, Census TIGER/Line roads",
            "mainChannel": channel, "channelWidthFt": bankfull_width_ft(drainage_mi2),
            "drainageMi2": drainage_mi2, "widthSource": "Bieger et al. 2015 regional regression",
            "streamCount": len(stream_list), "roadCount": len(road_list), "crossings": crossings}


def _cache_file(cache_dir: Path, box) -> Path:
    return cache_dir / ("xings_" + "_".join(f"{v:.4f}" for v in box) + ".json").replace("-", "m")


def at_point(lat, lon, box=None, drainage_mi2=None, cache_dir: Path | None = None, fetch=None) -> dict:
    """Streams and road crossings for the dam's study area. Never raises: ok false with "error" instead. box is the
    lon/lat study box (the DEM's / downstream area); without it, a 0.03° box round the dam."""
    try:
        lat, lon = float(lat), float(lon)
    except (TypeError, ValueError):
        return {"ok": False, "error": "no dam location"}
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return {"ok": False, "error": "the dam location is not a latitude and longitude"}
    if not (isinstance(box, (list, tuple)) and len(box) == 4 and all(isinstance(v, (int, float)) for v in box)):
        box = [lon - 0.03, lat - 0.03, lon + 0.03, lat + 0.03]
    box = [float(v) for v in box]
    try:
        da = float(drainage_mi2) if drainage_mi2 not in (None, "") else None
    except (TypeError, ValueError):
        da = None
    cached = _cache_file(cache_dir, box) if cache_dir else None
    if cached and cached.is_file():
        try:
            got = json.loads(cached.read_text(encoding="utf-8"))
            if got.get("ok"):
                # The cache keeps the mapped streams and roads (the network part, keyed on the box). The channel width
                # is a formula of the drainage area, which is often unknown on the first call and entered or
                # corrected later (audit #76): recompute it from the area the page sends now and keep that.
                if da is not None and got.get("drainageMi2") != da:
                    got.update({"channelWidthFt": bankfull_width_ft(da), "drainageMi2": da})
                    try:
                        cached.write_text(json.dumps(got), encoding="utf-8")
                    except OSError:
                        pass
                got["cached"] = True
                return got
        except (OSError, ValueError):
            pass
    try:
        out = collect((lon, lat), box, da, fetch)
    except CrossingsError as exc:
        return {"ok": False, "error": str(exc)}
    except Exception as exc:  # network: URLError, HTTP errors, timeouts, TLS, odd JSON
        return {"ok": False, "error": f"the stream and road services could not be reached ({exc})"}
    out.update({"lat": lat, "lon": lon, "box": box,
                "fetchedUtc": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")})
    if cached:
        try:
            cached.parent.mkdir(parents=True, exist_ok=True)
            cached.write_text(json.dumps(out), encoding="utf-8")
        except OSError:
            pass
    return out
