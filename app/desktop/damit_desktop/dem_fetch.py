"""The desk's own USGS 3DEP DEM download and the DEM read check (run setup, field test 2026-12-01).

Download DEM: the 3DEP ImageServer's exportImage in EPSG:5070, cut into 1,200 px tiles (F32), each tile tried up to 30
times with a growing pause, finished tiles kept on disk (a second run reuses them), then one GeoTIFF mosaic with GDAL
whose band unit is "metre". Field test 2026-12-01: the ImageServer gave intermittent 502s all day; DamSafety
Screening's downloaddem gives up after 3 tries and throws its finished tiles away. Adapted from
C:\\ds\\work\\scripts\\fetch3dep.py. layers.download_aoi (Get layers) uses the same fetch.

DEM check (GET /api/dem/check): open the DEM with GDAL, read the value at the dam, and say what is wrong in words: a
VRT whose source tiles are missing (an unmounted drive), an all-nodata clip, a dam outside the DEM, a screening clip
in the work folder's 2_terrain chosen as the source DEM. Units come from the band's unit tag; when there is none the
value at the dam is compared with the crest to guess metres or feet.

GDAL is imported only inside the functions, so the module loads where GDAL is missing (the check then says so).
"""

from __future__ import annotations

import math
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

THREEDEP = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
MI = 1609.344
TILE_PX = 1200
TRIES = 30
#: A box past this many cells is refused (the page warns from 50 M; 1 m over 15 mi is about 2.4 G cells).
MAX_CELLS = 400_000_000
#: When a downstream bearing is given the box keeps its size and moves downstream, so the dam sits a quarter of the
#: half-side from the upstream edge (DamSafety Screening core/dem_download.point_box, the same rule).
UPSTREAM_MARGIN_FRAC = 0.25


class DemFetchError(RuntimeError):
    pass


class Cancelled(DemFetchError):
    pass


def _osr():
    from osgeo import osr  # noqa: WPS433 (GDAL ships with QGIS; imported only when needed)

    from damit_desktop.qgis_run import _own_proj

    _own_proj(osr)
    return osr


class _Exceptions:
    """GDAL errors as exceptions inside the block only (gdal.UseExceptions() is process-wide, and the desk's other
    GDAL users do not expect it)."""

    def __init__(self, gdal):
        self.gdal = gdal
        self.mgr = gdal.ExceptionMgr(useExceptions=True) if hasattr(gdal, "ExceptionMgr") else None

    def __enter__(self):
        if self.mgr is not None:
            self.mgr.__enter__()
        else:
            self.gdal.UseExceptions()
        return self.gdal

    def __exit__(self, *exc):
        if self.mgr is not None:
            return self.mgr.__exit__(*exc)
        return False


def _srs(epsg: int):
    osr = _osr()
    s = osr.SpatialReference()
    s.ImportFromEPSG(epsg)
    s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    return s


def to_5070(lon: float, lat: float) -> tuple[float, float]:
    osr = _osr()
    x, y, _ = osr.CoordinateTransformation(_srs(4326), _srs(5070)).TransformPoint(float(lon), float(lat))
    return x, y


def lonlat_of_5070(extent) -> list[float]:
    """(west, south, east, north) in degrees of an EPSG:5070 box (its four corners, so the box is covered)."""
    osr = _osr()
    t = osr.CoordinateTransformation(_srs(5070), _srs(4326))
    xs, ys = [], []
    for x, y in ((extent[0], extent[1]), (extent[0], extent[3]), (extent[2], extent[1]), (extent[2], extent[3])):
        lon, lat, _ = t.TransformPoint(x, y)
        xs.append(lon)
        ys.append(lat)
    return [round(min(xs), 6), round(min(ys), 6), round(max(xs), 6), round(max(ys), 6)]


def extent_5070_of_lonlat(west: float, south: float, east: float, north: float) -> tuple[float, float, float, float]:
    """The EPSG:5070 box that covers a lon/lat box (its four corners)."""
    pts = [to_5070(lo, la) for lo, la in ((west, south), (west, north), (east, south), (east, north))]
    return (min(p[0] for p in pts), min(p[1] for p in pts), max(p[0] for p in pts), max(p[1] for p in pts))


def point_box(x: float, y: float, buffer_mi: float, bearing_deg: float | None = None) -> tuple[float, float, float, float]:
    """EPSG:5070 box around a point (already in 5070) with a per-side buffer; a downstream bearing moves it downstream."""
    b = float(buffer_mi) * MI
    if bearing_deg is None:
        return (x - b, y - b, x + b, y + b)
    br = math.radians(float(bearing_deg))
    shift = b * (1.0 - UPSTREAM_MARGIN_FRAC)
    cx, cy = x + math.sin(br) * shift, y + math.cos(br) * shift
    return (cx - b, cy - b, cx + b, cy + b)


def snap(extent, cell: float) -> tuple[float, float, float, float]:
    """The box on whole cells (so tiles line up and the mosaic needs no resampling)."""
    xmin, ymin, xmax, ymax = extent
    return (math.floor(xmin / cell) * cell, math.floor(ymin / cell) * cell,
            math.ceil(xmax / cell) * cell, math.ceil(ymax / cell) * cell)


def tile_plan(extent, cell: float, tile_px: int = TILE_PX) -> list[tuple[float, float, float, float]]:
    xmin, ymin, xmax, ymax = extent
    step = tile_px * cell
    tiles = []
    tx = xmin
    while tx < xmax - 1e-6:
        ty = ymin
        while ty < ymax - 1e-6:
            tiles.append((tx, ty, min(tx + step, xmax), min(ty + step, ymax)))
            ty += step
        tx += step
    return tiles


def cells_of(extent, cell: float) -> int:
    return int(round((extent[2] - extent[0]) / cell)) * int(round((extent[3] - extent[1]) / cell))


def tile_url(tile, cell: float) -> str:
    a, b, c, d = tile
    w, h = int(round((c - a) / cell)), int(round((d - b) / cell))
    q = {"f": "image", "format": "tiff", "pixelType": "F32", "bbox": f"{a},{b},{c},{d}", "bboxSR": 5070,
         "imageSR": 5070, "size": f"{w},{h}", "interpolation": "RSP_BilinearInterpolation"}
    return THREEDEP + "?" + urllib.parse.urlencode(q)


def _http_bytes(url: str, timeout: float = 180) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "DamIT-Desk"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def _is_tiff(data: bytes) -> bool:
    return data[:4] in (b"II*\x00", b"MM\x00*")


def fetch_tiles(extent, cell: float, tile_dir: Path, log, cancel=None, fetch_bytes=None, sleep=time.sleep,
                tries: int = TRIES) -> list[Path]:
    """Every tile of the box as a GeoTIFF in tile_dir, keeping tiles already there. Each tile is tried `tries` times
    with a pause of 3 s more per try (60 s at most); a tile that never comes stops the download, the finished ones
    stay for the next run."""
    fetch_bytes = fetch_bytes or _http_bytes
    tile_dir.mkdir(parents=True, exist_ok=True)
    tiles = tile_plan(extent, cell)
    log(f"USGS 3DEP: {len(tiles)} tile request{'s' if len(tiles) != 1 else ''} of up to {TILE_PX} px at {cell:g} m "
        f"(EPSG:5070); each is tried up to {tries} times and finished tiles are kept.")
    paths: list[Path] = []
    for i, tile in enumerate(tiles):
        if cancel is not None and cancel.is_set():
            raise Cancelled("cancelled")
        path = tile_dir / f"t{i:03d}_{int(cell * 100)}.tif"
        if path.is_file() and path.stat().st_size > 1000:
            log(f"tile {i + 1} of {len(tiles)}: kept from an earlier run")
            paths.append(path)
            continue
        url = tile_url(tile, cell)
        last = ""
        for attempt in range(tries):
            if cancel is not None and cancel.is_set():
                raise Cancelled("cancelled")
            try:
                data = fetch_bytes(url)
                if not _is_tiff(data):
                    raise OSError("the server sent no GeoTIFF: %r" % bytes(data[:60]))
                tmp = path.with_suffix(".part")
                tmp.write_bytes(data)
                os.replace(tmp, path)
                log(f"tile {i + 1} of {len(tiles)}: ok" + (f" after {attempt + 1} tries" if attempt else ""))
                break
            except (OSError, urllib.error.URLError, ValueError) as exc:
                last = str(exc)
                log(f"tile {i + 1} of {len(tiles)}: try {attempt + 1} failed: {last}")
                if attempt + 1 < tries:
                    sleep(min(60, 3 * (attempt + 1)))
        else:
            raise DemFetchError(f"tile {i + 1} of {len(tiles)} failed {tries} times ({last}); the {len(paths)} "
                                f"finished tile(s) are kept in {tile_dir} for the next try")
        paths.append(path)
    return paths


def mosaic(paths: list[Path], out_tif: Path, cell: float, source: str = "USGS 3DEP ImageServer exportImage") -> Path:
    """One tiled, compressed GeoTIFF of the tiles, band unit "metre", with a _dem.txt beside it."""
    from osgeo import gdal

    _osr()
    with _Exceptions(gdal):
        return _mosaic(gdal, paths, out_tif, cell, source)


def _mosaic(gdal, paths: list[Path], out_tif: Path, cell: float, source: str) -> Path:
    out_tif.parent.mkdir(parents=True, exist_ok=True)
    vrt = out_tif.with_name(out_tif.stem + "_src.vrt")
    # BuildVRT returns an open dataset; the .vrt file on disk is not guaranteed to be fully written
    # until that dataset is released, so translate straight from the in-memory dataset. Reading the
    # not-yet-flushed .vrt path raced on some GDAL builds (CI's Linux/macOS runners) and left an
    # empty .part.tif, which then failed gdal.Open under UseExceptions().
    vrt_ds = gdal.BuildVRT(str(vrt), [str(p) for p in paths])
    tmp = out_tif.with_name(out_tif.stem + ".part.tif")
    gdal.Translate(str(tmp), vrt_ds, creationOptions=["COMPRESS=DEFLATE", "TILED=YES", "PREDICTOR=3"])
    vrt_ds = None
    ds = gdal.Open(str(tmp), gdal.GA_Update)
    ds.GetRasterBand(1).SetUnitType("metre")
    ds = None
    os.replace(tmp, out_tif)
    try:
        vrt.unlink()
    except OSError:
        pass
    out_tif.with_name(out_tif.stem + "_dem.txt").write_text(
        f"source: {source} (DamIT Desk, patient retries)\nCRS: EPSG:5070\nunits: metres\ncell: {cell:g} m\n",
        encoding="utf-8")
    return out_tif


def download_3dep(extent_5070, cell: float, out_tif: Path, log, cancel=None, fetch_bytes=None, sleep=time.sleep,
                  tries: int = TRIES) -> dict:
    """The box (EPSG:5070) as one GeoTIFF: {"ok", "dem", "extent" (lon/lat), "cell", "units", "tiles"}."""
    extent = snap(extent_5070, cell)
    n = cells_of(extent, cell)
    if n > MAX_CELLS:
        raise DemFetchError(f"{n / 1e6:,.0f} M cells is too large for one download (most {MAX_CELLS / 1e6:,.0f} M): "
                            "choose a smaller area or a coarser grid")
    tile_dir = out_tif.with_name(out_tif.stem + "_tiles")
    paths = fetch_tiles(extent, cell, tile_dir, log, cancel=cancel, fetch_bytes=fetch_bytes, sleep=sleep, tries=tries)
    log("Writing one GeoTIFF from the tiles (GDAL)…")
    mosaic(paths, out_tif, cell)
    log(f"DEM: {out_tif} ({n / 1e6:.1f} M cells, {cell:g} m, EPSG:5070, metres). The tiles stay in {tile_dir}.")
    return {"ok": True, "dem": str(out_tif), "extent": lonlat_of_5070(extent), "cell": cell, "units": "meters",
            "tiles": len(paths)}


def is_http_5xx(text: str) -> bool:
    """Whether a log says a server error stopped a download (HTTP 500-599, "Bad Gateway", "Service Unavailable")."""
    import re

    return bool(re.search(r"(HTTP(?: Error)?|status)[ :]*5\d\d\b|Bad Gateway|Service Unavailable|Gateway Time-?out|"
                          r"Internal Server Error", text or "", re.I))


# ---- the DEM check ---------------------------------------------------------------------------------------------

UNIT_WORDS = {
    "meters": ("m", "metre", "metres", "meter", "meters"),
    "feet": ("ft", "foot", "feet", "international foot"),
    "us_feet": ("us-ft", "ftus", "us survey foot", "us survey feet", "foot_us", "us_survey_foot", "survey foot"),
}
FT_PER = {"meters": 1 / 0.3048, "feet": 1.0, "us_feet": 1200 / 3937 / 0.3048}


def unit_of(tag: str | None) -> str | None:
    t = (tag or "").strip().lower()
    if not t:
        return None
    for word, names in UNIT_WORDS.items():
        if t in names:
            return word
    return None


def units_guess(value: float | None, crest_ft: float | None) -> str | None:
    """"meters" or "feet" from the ground at the dam and the crest (ft): the ground is a little below the crest, so the
    reading that lands within 0 to 300 ft under it (or up to 20 ft over: a DEM cell on the fill) wins; None when
    neither does or both do."""
    if value is None or crest_ft is None or not (math.isfinite(value) and math.isfinite(crest_ft)) or crest_ft <= 0:
        return None
    fits = []
    for word, ft_per in (("meters", 1 / 0.3048), ("feet", 1.0)):
        below = crest_ft - value * ft_per
        if -20 <= below <= 300:
            fits.append((abs(below), word))
    fits.sort()
    if len(fits) == 1:
        return fits[0][1]
    if len(fits) == 2 and fits[1][0] - fits[0][0] > 50:
        return fits[0][1]
    return None


def in_screening_clip(path: str) -> bool:
    """A file under a 2_terrain folder: the screening's own clip of a DEM, never the source DEM."""
    return any(part.lower() == "2_terrain" for part in Path(path).parts)


def vrt_missing_sources(ds) -> list[str]:
    """The source files a GDAL dataset lists that are not on disk (an unmounted drive under a VRT)."""
    missing = []
    for f in (ds.GetFileList() or [])[1:]:
        if f.startswith("/vsi"):
            continue
        if not os.path.exists(f):
            missing.append(f)
    return missing


def dem_check(path: str, lat: float | None = None, lon: float | None = None, crest_ft: float | None = None) -> dict:
    """{ok, path, value (raw), value_m, units ("meters"/"feet"/"us_feet"/None), unitTag, guess, crs, extent_lonlat,
    cell, problem}. ok is False with a problem in words when the DEM cannot give the ground at the dam."""
    out: dict = {"ok": False, "path": path, "value": None, "value_m": None, "units": None, "unitTag": "",
                 "guess": None, "crs": "", "extent_lonlat": None, "cell": None, "problem": ""}
    p = str(path or "").strip()
    if not p:
        out["problem"] = "no DEM file chosen"
        return out
    if in_screening_clip(p):
        out["problem"] = ("this file is in a work folder's 2_terrain, the screening's own clip of a DEM; choose the "
                          "source DEM (the mosaic or the downloaded GeoTIFF) instead")
        return out
    if not os.path.isfile(p):
        out["problem"] = f"no such file: {p}"
        return out
    try:
        from osgeo import gdal, osr
    except ImportError:
        out["problem"] = "GDAL is not available to the desk server, so the DEM could not be read"
        return out
    _osr()
    with _Exceptions(gdal):
        return _dem_check(gdal, osr, out, p, lat, lon, crest_ft)


def _dem_check(gdal, osr, out: dict, p: str, lat, lon, crest_ft) -> dict:
    try:
        ds = gdal.Open(p)
    except RuntimeError as exc:
        msg = str(exc)
        out["problem"] = f"GDAL could not open it: {msg}"
        return out
    missing = vrt_missing_sources(ds)
    if missing:
        more = f" (and {len(missing) - 1} more)" if len(missing) > 1 else ""
        out["problem"] = f"a source file is missing: {missing[0]}{more}; plug in the drive or choose another DEM"
        return out
    band = ds.GetRasterBand(1)
    gt = ds.GetGeoTransform()
    wkt = ds.GetProjection() or ""
    srs = osr.SpatialReference()
    if wkt:
        srs.ImportFromWkt(wkt)
        srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        auth = srs.GetAuthorityCode(None)
        out["crs"] = f"EPSG:{auth}" if auth else (srs.GetName() or "")
    out["unitTag"] = band.GetUnitType() or ""
    out["units"] = unit_of(out["unitTag"])
    out["cell"] = abs(gt[1])
    xs = (gt[0], gt[0] + gt[1] * ds.RasterXSize)
    ys = (gt[3], gt[3] + gt[5] * ds.RasterYSize)
    extent = (min(xs), min(ys), max(xs), max(ys))
    if wkt:
        try:
            t = osr.CoordinateTransformation(srs, _srs(4326))
            lons, lats = [], []
            for x, y in ((extent[0], extent[1]), (extent[0], extent[3]), (extent[2], extent[1]), (extent[2], extent[3])):
                lo, la, _ = t.TransformPoint(x, y)
                lons.append(lo)
                lats.append(la)
            out["extent_lonlat"] = [round(min(lons), 6), round(min(lats), 6), round(max(lons), 6), round(max(lats), 6)]
        except RuntimeError:
            pass
    nodata = band.GetNoDataValue()

    def is_nodata(v) -> bool:
        return v is None or not math.isfinite(v) or (nodata is not None and abs(v - nodata) < 1e-6) or v < -1e30

    # An all-nodata clip: read the whole raster small (only when it is not a statewide mosaic: that would open
    # every tile), else the window around the dam below.
    if ds.RasterXSize * ds.RasterYSize <= 100_000_000:
        try:
            arr = band.ReadRaster(0, 0, ds.RasterXSize, ds.RasterYSize, buf_xsize=min(256, ds.RasterXSize),
                                  buf_ysize=min(256, ds.RasterYSize), buf_type=gdal.GDT_Float64)
        except RuntimeError as exc:
            out["problem"] = f"the DEM could not be read: {exc}"
            return out
        import struct

        vals = struct.unpack(f"{len(arr) // 8}d", arr)
        if all(is_nodata(v) for v in vals):
            out["problem"] = "every cell is no-data: the file holds no elevations (an empty clip?); choose another DEM"
            return out
    if lat is None or lon is None:
        out["ok"] = True
        return out
    if not wkt:
        out["problem"] = "the DEM has no coordinate system, so the dam cannot be placed on it"
        return out
    x, y, _ = osr.CoordinateTransformation(_srs(4326), srs).TransformPoint(float(lon), float(lat))
    col = int(math.floor((x - gt[0]) / gt[1]))
    row = int(math.floor((y - gt[3]) / gt[5]))
    if not (0 <= col < ds.RasterXSize and 0 <= row < ds.RasterYSize):
        out["problem"] = "the dam is outside this DEM: download a DEM for this dam or choose another file"
        return out
    try:
        raw = band.ReadRaster(col, row, 1, 1, buf_type=gdal.GDT_Float64)
    except RuntimeError as exc:
        msg = str(exc)
        out["problem"] = (f"a source file is missing ({msg}); plug in the drive or choose another DEM"
                          if "No such file" in msg or "does not exist" in msg else f"the DEM could not be read: {msg}")
        return out
    import struct

    value = struct.unpack("d", raw)[0]
    if is_nodata(value):
        out["problem"] = "no elevation at the dam (a no-data cell): the DEM has a hole there, or the clip misses the dam"
        return out
    out["value"] = round(value, 3)
    unit = out["units"]
    if unit:
        out["value_m"] = round(value * FT_PER[unit] * 0.3048, 3)
    else:
        out["guess"] = units_guess(value, crest_ft)
        if out["guess"]:
            out["value_m"] = round(value * FT_PER[out["guess"]] * 0.3048, 3)
    out["ok"] = True
    return out
