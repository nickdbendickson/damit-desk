"""Land cover for the flood model (New study phase 2): NLCD 2021 for the study area, so the Runner can turn it into
Manning's n (its NLCD table, DamSafety Runner core/nd_data.NLCD_N) instead of one n everywhere.

Source: the MRLC GeoServer's WCS 2.0.1 GetCoverage for NLCD 2021 Land Cover (lower 48), asked for in its own grid
(EPSG:5070 Albers, 30 m cells, class codes), so nothing is resampled here. The box is snapped onto NLCD's own cell
edges. The file goes to <work>/landcover/<dam>/ with a small _landcover.txt beside it saying where it came from.

No GDAL is needed: the lon/lat -> EPSG:5070 step is the Albers equal-area formula on GRS 1980 (Snyder 1987, USGS
Professional Paper 1395, eq. 14-1 to 14-6 and 3-12), so the download also works where the desk has no GDAL binding.
The Runner reads the class codes with its own table (manning.nlcd on the runner CLI, NLCD_RASTER on rundam).
"""

from __future__ import annotations

import datetime
import math
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

WCS_URL = "https://www.mrlc.gov/geoserver/mrlc_download/wcs"
COVERAGE = "mrlc_download__NLCD_2021_Land_Cover_L48"
SOURCE = "NLCD 2021 Land Cover (CONUS), MRLC (USGS), 30 m"
CELL = 30.0
#: NLCD's grid edges are at x, y = 15 + 30 k in EPSG:5070 (origin -2493045, 3310005).
GRID_OFFSET = 15.0
#: Past this many cells the request is refused (a 30 mi box is about 2.6 M cells).
MAX_CELLS = 40_000_000
TRIES = 5
#: Margin added round the study area (m), so the model grid's edge cells have a class.
MARGIN_M = 300.0

# GRS 1980 and the EPSG:5070 parameters (NAD83 / Conus Albers).
_A = 6378137.0
_F = 1 / 298.257222101
_E2 = _F * (2 - _F)
_E = math.sqrt(_E2)
_LAT1, _LAT2, _LAT0, _LON0 = (math.radians(v) for v in (29.5, 45.5, 23.0, -96.0))


class LandcoverError(RuntimeError):
    pass


class Cancelled(LandcoverError):
    pass


def _q(phi: float) -> float:
    s = math.sin(phi)
    return (1 - _E2) * (s / (1 - _E2 * s * s) - (1 / (2 * _E)) * math.log((1 - _E * s) / (1 + _E * s)))


def _m(phi: float) -> float:
    s = math.sin(phi)
    return math.cos(phi) / math.sqrt(1 - _E2 * s * s)


_M1, _M2 = _m(_LAT1), _m(_LAT2)
_Q0, _Q1, _Q2 = _q(_LAT0), _q(_LAT1), _q(_LAT2)
_N = (_M1 * _M1 - _M2 * _M2) / (_Q2 - _Q1)
_C = _M1 * _M1 + _N * _Q1
_RHO0 = _A * math.sqrt(_C - _N * _Q0) / _N


def to_5070(lon: float, lat: float) -> tuple[float, float]:
    """Longitude / latitude (NAD83 ~ WGS84 here) to EPSG:5070 metres."""
    rho = _A * math.sqrt(_C - _N * _q(math.radians(lat))) / _N
    theta = _N * (math.radians(lon) - _LON0)
    return rho * math.sin(theta), _RHO0 - rho * math.cos(theta)


def extent_of_lonlat(west: float, south: float, east: float, north: float, margin_m: float = MARGIN_M):
    """The EPSG:5070 box that covers a lon/lat box (its corners and edge midpoints: the Albers box of a lon/lat box
    bows), plus a margin."""
    pts = [to_5070(lo, la) for lo in (west, (west + east) / 2, east) for la in (south, (south + north) / 2, north)]
    return (min(p[0] for p in pts) - margin_m, min(p[1] for p in pts) - margin_m,
            max(p[0] for p in pts) + margin_m, max(p[1] for p in pts) + margin_m)


def snap(extent) -> tuple[float, float, float, float]:
    """The box on NLCD's own cell edges, growing outward."""
    xmin, ymin, xmax, ymax = extent

    def lo(v):
        return math.floor((v - GRID_OFFSET) / CELL) * CELL + GRID_OFFSET

    def hi(v):
        return math.ceil((v - GRID_OFFSET) / CELL) * CELL + GRID_OFFSET

    return lo(xmin), lo(ymin), hi(xmax), hi(ymax)


def cells_of(extent) -> int:
    xmin, ymin, xmax, ymax = extent
    return int(round((xmax - xmin) / CELL)) * int(round((ymax - ymin) / CELL))


def coverage_url(extent) -> str:
    """WCS 2.0.1 GetCoverage for the snapped EPSG:5070 box, as a GeoTIFF in the coverage's own grid."""
    xmin, ymin, xmax, ymax = snap(extent)
    query = [("service", "WCS"), ("version", "2.0.1"), ("request", "GetCoverage"), ("coverageId", COVERAGE),
             ("subset", f"X({xmin:.0f},{xmax:.0f})"), ("subset", f"Y({ymin:.0f},{ymax:.0f})"),
             ("format", "image/geotiff")]
    return WCS_URL + "?" + urllib.parse.urlencode(query)


def _is_tiff(data: bytes) -> bool:
    return data[:4] in (b"II*\x00", b"MM\x00*", b"II+\x00", b"MM\x00+")


def _http_bytes(url: str, timeout: float = 180) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "DamIT-Desk"})
    with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 (fixed https host)
        return r.read()


def download_nlcd(extent, out_tif: Path, log, cancel=None, fetch_bytes=None, sleep=time.sleep) -> dict:
    """Fetch NLCD 2021 for an EPSG:5070 box into out_tif (tried up to TRIES times with a growing pause). Returns
    {"path", "extent5070", "cells", "source", "url"}."""
    box = snap(extent)
    n = cells_of(box)
    if n <= 0:
        raise LandcoverError("the study area is empty")
    if n > MAX_CELLS:
        raise LandcoverError(f"the study area is {n / 1e6:.0f} M land-cover cells (more than {MAX_CELLS / 1e6:.0f} M); "
                             "draw a smaller downstream area")
    url = coverage_url(box)
    get = fetch_bytes or _http_bytes
    last = ""
    for attempt in range(1, TRIES + 1):
        if cancel is not None and cancel.is_set():
            raise Cancelled("cancelled")
        try:
            data = get(url)
        except (urllib.error.URLError, OSError, TimeoutError) as exc:
            last = str(getattr(exc, "reason", None) or exc)
        else:
            if _is_tiff(data):
                out_tif.parent.mkdir(parents=True, exist_ok=True)
                out_tif.write_bytes(data)
                stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
                out_tif.with_name(out_tif.stem + "_landcover.txt").write_text(
                    f"{SOURCE}\nEPSG:5070, {CELL:g} m cells, NLCD class codes\nBox {', '.join(f'{v:.0f}' for v in box)}\n"
                    f"Fetched {stamp}\n{url}\n", encoding="utf-8")
                return {"path": str(out_tif), "extent5070": list(box), "cells": n, "source": SOURCE, "url": url}
            last = "the server did not send a GeoTIFF: " + data[:200].decode("utf-8", "replace").strip()
        log(f"Land cover: try {attempt} of {TRIES} failed ({last}).")
        if attempt < TRIES:
            sleep(min(5.0 * attempt, 30.0))
    raise LandcoverError(f"MRLC did not send the land cover after {TRIES} tries: {last}")
