"""NOAA Atlas 14 rainfall at the dam (New study phase 2): the point precipitation-frequency depths the NWS
Precipitation Frequency Data Server (PFDS) gives for a latitude / longitude, for the study's inputs and its report.

GET /api/rainfall?lat=..&lon=.. reads the PFDS point query (partial-duration series, depth, inches) and answers
{"ok", "durations", "ari", "depthIn" (rows = durations, columns = ARI), "region", "volume", "version", "lat", "lon",
"source", "url", "fetchedUtc"}; where Atlas 14 does not cover the point it answers ok false with PFDS's reason. Answers
are cached in the desk's settings folder (rainfall_cache/), so a study opened again reads no network.

Only frequency depths up to the 1000-year ARI come from here. No PMP: the desk's storm study type still waits on the
engine (rain on the grid with losses).
"""

from __future__ import annotations

import datetime
import json
import re
import urllib.parse
import urllib.request
from pathlib import Path

PFDS_URL = "https://hdsc.nws.noaa.gov/cgi-bin/new/cgi_readH5.py"
PFDS_PAGE = "https://hdsc.nws.noaa.gov/pfds/"
SOURCE = "NOAA Atlas 14 (NWS Precipitation Frequency Data Server), partial-duration series"
DURATIONS = ("5-min", "10-min", "15-min", "30-min", "60-min", "2-hr", "3-hr", "6-hr", "12-hr", "24-hr", "2-day",
             "3-day", "4-day", "7-day", "10-day", "20-day", "30-day", "45-day", "60-day")
ARI = (1, 2, 5, 10, 25, 50, 100, 200, 500, 1000)

_FIELD = re.compile(r"^\s*([A-Za-z_]+)\s*=\s*(.*?);?\s*$", re.M)


class RainfallError(RuntimeError):
    pass


def pfds_url(lat: float, lon: float) -> str:
    q = {"lat": f"{lat:.4f}", "lon": f"{lon:.4f}", "type": "pf", "data": "depth", "units": "english", "series": "pds"}
    return PFDS_URL + "?" + urllib.parse.urlencode(q)


def _text_value(raw: str) -> str:
    raw = raw.strip()
    if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in "'\"":
        return raw[1:-1].strip()
    return raw


def parse(text: str) -> dict:
    """The PFDS answer (a few `name = value;` lines) as a dict; RainfallError with PFDS's reason when it has none."""
    fields = {m.group(1): m.group(2) for m in _FIELD.finditer(text or "")}
    result = _text_value(fields.get("result", ""))
    if result != "values" or "quantiles" not in fields:
        why = _text_value(fields.get("ErrorMsg", "")) or "no values in the answer"
        if "not within a project area" in why:
            why = "Atlas 14 does not cover this location"
        raise RainfallError(why)
    try:
        rows = json.loads(fields["quantiles"].replace("'", '"'))
        depth = [[float(v) for v in row] for row in rows]
    except (ValueError, TypeError) as exc:
        raise RainfallError(f"the depth table could not be read ({exc})") from exc
    if len(depth) != len(DURATIONS) or any(len(r) != len(ARI) for r in depth):
        raise RainfallError(f"the depth table is {len(depth)} rows, not {len(DURATIONS)} by {len(ARI)}")
    out = {"ok": True, "durations": list(DURATIONS), "ari": list(ARI), "depthIn": depth, "source": SOURCE}
    for key in ("region", "volume", "version", "lat", "lon"):
        if key in fields:
            out[key] = _text_value(fields[key])
    return out


def _http_text(url: str, timeout: float = 60) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "DamIT-Desk"})
    with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 (fixed https host)
        return r.read().decode("utf-8", "replace")


def _cache_file(cache_dir: Path, lat: float, lon: float) -> Path:
    return cache_dir / f"pfds_{lat:.4f}_{lon:.4f}.json".replace("-", "m")


def at_point(lat, lon, cache_dir: Path | None = None, fetch_text=None) -> dict:
    """Atlas 14 depths at a point (cached when cache_dir is given). Never raises: ok false with "error" instead."""
    try:
        lat, lon = float(lat), float(lon)
    except (TypeError, ValueError):
        return {"ok": False, "error": "no dam location"}
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return {"ok": False, "error": "the dam location is not a latitude and longitude"}
    cached = _cache_file(cache_dir, lat, lon) if cache_dir else None
    if cached and cached.is_file():
        try:
            got = json.loads(cached.read_text(encoding="utf-8"))
            if got.get("ok"):
                got["cached"] = True
                return got
        except (OSError, ValueError):
            pass
    url = pfds_url(lat, lon)
    try:
        out = parse((fetch_text or _http_text)(url))
    except RainfallError as exc:
        return {"ok": False, "error": str(exc), "url": url, "page": PFDS_PAGE}
    except Exception as exc:  # network: URLError, timeouts, TLS
        return {"ok": False, "error": f"the rainfall server could not be reached ({exc})", "url": url,
                "page": PFDS_PAGE}
    out["url"] = url
    out["fetchedUtc"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    if cached:
        try:
            cached.parent.mkdir(parents=True, exist_ok=True)
            cached.write_text(json.dumps(out), encoding="utf-8")
        except OSError:
            pass
    return out
