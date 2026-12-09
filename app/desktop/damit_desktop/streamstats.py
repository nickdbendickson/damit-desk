"""USGS StreamStats peak flows at the dam (New study, river studies): the regional regression estimates of the 50 % to
0.2 % annual-exceedance-probability floods for the basin that drains to the dam, for the river study's peak flow.

The workflow is USGS's own (StreamStats Flow Statistics Workflow notebook, streamstats.usgs.gov):
1. ss-delineate: delineate the basin at the point (GET /ss-delineate/v1/delineate/sshydro/<state>);
2. NSS: the regression regions the basin falls in (POST /nssservices/regressionregions/bylocation);
3. NSS: the peak-flow scenario for those regions (GET /nssservices/scenarios, statistic group 2) and the basin
   characteristics its equations need;
4. ss-hydro: those characteristics for the basin (POST /ss-hydro/v1/basin-characteristics/calculate);
5. NSS: the estimates (POST /nssservices/scenarios/estimate), area-weighted by NSS where the basin spans regions.

They are estimates for an unregulated site from the state's regression equations (each with its standard error), not
a design flow; outside an equation's parameter range they are less reliable, and the reply says so. Stdlib only.
Never raises: {"ok": false, "error": ...} instead. Cached by point in the settings folder.
"""

from __future__ import annotations

import datetime
import json
import re
import urllib.parse
import urllib.request
from pathlib import Path

DELINEATE = "https://streamstats.usgs.gov/ss-delineate/v1/delineate/sshydro/{state}"
REGIONS = "https://streamstats.usgs.gov/nssservices/regressionregions/bylocation"
SCENARIOS = "https://streamstats.usgs.gov/nssservices/scenarios"
CHARACTERISTICS = "https://streamstats.usgs.gov/ss-hydro/v1/basin-characteristics/calculate"
ESTIMATE = "https://streamstats.usgs.gov/nssservices/scenarios/estimate"
CITATIONS = "https://streamstats.usgs.gov/nssservices/citations"
PAGE = "https://streamstats.usgs.gov/ss/"
#: NSS statistic group of peak-flow statistics.
PEAK_GROUP = 2
#: "PK1AEP" -> 1 % -> 100-year; "PK0_2AEP" -> 0.2 %.
_AEP = re.compile(r"^PK(\d+(?:_\d+)?)AEP$", re.I)


class StreamStatsError(RuntimeError):
    pass


def _get_json(url: str, params: dict | None = None, timeout: float = 300):
    if params:
        url += "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "DamIT-Desk", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 (fixed https host)
        return json.loads(r.read().decode("utf-8"))


def _post_json(url: str, body, params: dict | None = None, timeout: float = 300):
    if params:
        url += "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), method="POST",
                                 headers={"User-Agent": "DamIT-Desk", "Content-Type": "application/json",
                                          "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 (fixed https host)
        return json.loads(r.read().decode("utf-8"))


def aep_percent(code: str) -> float | None:
    """PK1AEP -> 1.0, PK0_2AEP -> 0.2, PK50AEP -> 50.0; else None."""
    m = _AEP.match(code or "")
    return float(m.group(1).replace("_", ".")) if m else None


def watershed_geometry(delineation: dict) -> dict:
    """The whole basin's polygon from an ss-delineate reply (the "globalwatershed" feature with GlobalWshd 1)."""
    try:
        groups = delineation["bcrequest"]["wsresp"]["featurecollection"]
    except (KeyError, TypeError) as exc:
        raise StreamStatsError("StreamStats returned no basin for this point") from exc
    for group in groups or []:
        for item in group or []:
            if item.get("name") != "globalwatershed":
                continue
            feats = (item.get("feature") or {}).get("features") or []
            for f in feats:
                if (f.get("properties") or {}).get("GlobalWshd") == 1:
                    return f["geometry"]
            if feats:
                return feats[0]["geometry"]
    raise StreamStatsError("StreamStats returned no basin for this point (is the dam on a mapped stream?)")


def peak_scenario(scenarios) -> dict:
    """The peak-flow scenario from an NSS scenarios reply."""
    for s in scenarios or []:
        if s.get("statisticGroupID") == PEAK_GROUP or "peak" in str(s.get("statisticGroupName", "")).lower():
            return s
    raise StreamStatsError("StreamStats has no peak-flow equations for this basin")


def fill_parameters(scenario: dict, characteristics, weights: dict) -> dict:
    """The scenario with each equation's parameters set from the basin characteristics, and each region's share of
    the basin (percentWeight) so NSS area-weights the estimates."""
    vals = {str(p.get("code", "")).lower(): p.get("value") for p in characteristics or []}
    missing = []
    for r in scenario.get("regressionRegions") or []:
        for p in r.get("parameters") or []:
            v = vals.get(str(p.get("code", "")).lower())
            if v is None:
                missing.append(p.get("code"))
            p["value"] = v
        if r.get("code") in weights:
            r["percentWeight"] = weights[r["code"]]
    if missing:
        raise StreamStatsError("StreamStats could not compute " + ", ".join(sorted(set(map(str, missing)))))
    return scenario


def summarize(estimate, drainage_mi2: float | None, citations: list[dict]) -> dict:
    """The reply the page keeps: peaks by AEP (ascending flow), the regions, the parameters with their limits."""
    try:
        s = estimate[0]
    except (IndexError, KeyError, TypeError) as exc:
        raise StreamStatsError("StreamStats returned no estimates") from exc
    regions, params, by_code = [], [], {}
    for r in s.get("regressionRegions") or []:
        regions.append({"name": r.get("name"), "code": r.get("code"), "percent": r.get("percentWeight")})
        for p in r.get("parameters") or []:
            lim = p.get("limits") or {}
            v = p.get("value")
            ok = v is not None and (lim.get("min") is None or v >= lim["min"]) and (lim.get("max") is None or v <= lim["max"])
            params.append({"code": p.get("code"), "name": p.get("name"), "value": v,
                           "unit": (p.get("unitType") or {}).get("abbr"), "min": lim.get("min"), "max": lim.get("max"),
                           "inRange": bool(ok)})
        # several regions: NSS puts the area-weighted result on a region named for it; else the one region's
        for x in r.get("results") or []:
            pct = aep_percent(x.get("code", ""))
            if pct is None or x.get("value") is None:
                continue
            weighted = any(w in str(r.get("name", "")).lower() for w in ("weighted", "averaged")) or len(s["regressionRegions"]) == 1
            if x["code"] in by_code and not weighted:
                continue
            sep = next((e.get("value") for e in x.get("errors") or [] if e.get("code") in ("ASEp", "SEp", "SE")), None)
            by_code[x["code"]] = {"code": x["code"], "aepPercent": pct, "ari": round(100.0 / pct, 3),
                                  "cfs": float(x["value"]), "sePercent": sep, "equation": x.get("equation")}
    peaks = sorted(by_code.values(), key=lambda p: -p["aepPercent"])
    if not peaks:
        raise StreamStatsError("StreamStats returned no peak-flow estimates for this basin")
    return {"ok": True, "source": "USGS StreamStats (regional regression)", "drainageMi2": drainage_mi2,
            "regions": regions, "parameters": params, "outOfRange": [p["code"] for p in params if not p["inRange"]],
            "peaks": peaks, "citations": citations, "page": PAGE}


def peak_flows(lat: float, lon: float, state: str, get_json=None, post_json=None) -> dict:
    """The five-step workflow. Raises StreamStatsError (or a network error) on failure."""
    g = get_json or _get_json
    p = post_json or _post_json
    state = (state or "").strip().upper()
    if not re.fullmatch(r"[A-Z]{2}", state):
        raise StreamStatsError("no state for StreamStats (two-letter code)")
    delineation = g(DELINEATE.format(state=state), {"lat": f"{lat:.6f}", "lon": f"{lon:.6f}"})
    geometry = watershed_geometry(delineation)
    regions = p(REGIONS, geometry) or []
    codes = [r["code"] for r in regions if r.get("code")]
    if not codes:
        raise StreamStatsError("the basin is in no StreamStats regression region")
    weights = {r["code"]: r.get("percentWeight") for r in regions if r.get("code")}
    scenario = peak_scenario(g(SCENARIOS, {"regions": state, "statisticgroups": PEAK_GROUP,
                                           "regressionregions": ",".join(codes)}))
    need = sorted({str(q.get("code")) for r in scenario.get("regressionRegions") or [] for q in r.get("parameters") or []}
                  | {"DRNAREA"})
    delineation.setdefault("bcrequest", {})["bcLabels"] = ";".join(need)
    chars = p(CHARACTERISTICS, delineation)
    area = next((c.get("value") for c in chars or [] if str(c.get("code", "")).upper() == "DRNAREA"), None)
    estimate = p(ESTIMATE, [fill_parameters(scenario, chars, weights)], {"regions": state})
    ids = sorted({str(r.get("id")) for r in scenario.get("regressionRegions") or [] if r.get("id") is not None})
    citations = []
    if ids:
        try:
            citations = [{"title": c.get("title"), "author": c.get("author"), "url": c.get("citationURL")}
                         for c in g(CITATIONS, {"regressionregions": ",".join(ids)}) or []]
        except Exception:  # the citation is a nicety; the estimates stand without it
            citations = []
    return summarize(estimate, area, citations)


def _cache_file(cache_dir: Path, state: str, lat: float, lon: float) -> Path:
    return cache_dir / f"ss_{state}_{lat:.5f}_{lon:.5f}.json".replace("-", "m")


def at_point(lat, lon, state, cache_dir: Path | None = None, get_json=None, post_json=None) -> dict:
    """Peak flows at a point (cached when cache_dir is given). Never raises: ok false with "error" instead."""
    try:
        lat, lon = float(lat), float(lon)
    except (TypeError, ValueError):
        return {"ok": False, "error": "no dam location"}
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return {"ok": False, "error": "the dam location is not a latitude and longitude"}
    state = str(state or "").strip().upper()
    cached = _cache_file(cache_dir, state, lat, lon) if cache_dir else None
    if cached and cached.is_file():
        try:
            got = json.loads(cached.read_text(encoding="utf-8"))
            if got.get("ok"):
                got["cached"] = True
                return got
        except (OSError, ValueError):
            pass
    try:
        out = peak_flows(lat, lon, state, get_json, post_json)
    except StreamStatsError as exc:
        return {"ok": False, "error": str(exc), "page": PAGE}
    except Exception as exc:  # network: URLError, HTTP errors, timeouts, TLS, odd JSON
        return {"ok": False, "error": f"StreamStats could not be reached or did not answer ({exc})", "page": PAGE}
    out.update({"lat": lat, "lon": lon, "state": state,
                "fetchedUtc": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")})
    if cached:
        try:
            cached.parent.mkdir(parents=True, exist_ok=True)
            cached.write_text(json.dumps(out), encoding="utf-8")
        except OSError:
            pass
    return out
