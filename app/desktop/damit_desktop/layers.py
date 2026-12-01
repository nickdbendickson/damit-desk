"""AOI layers: the DamIT data folder the DamIT plugins share, or a public US download for this dam.

The data folder is jurisdiction-neutral: DAMIT_DATA, else "damit/data_folder" in ~/.damit/config.json. Nothing else
(no state suite pack). It holds DEMs, receptors and other layers; the dam inventory is the NID (nid.py), not a file
in the data folder."""

from __future__ import annotations

import json
import math
import os
import re
import shutil
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from xml.sax.saxutils import escape, unescape

THREEDEP = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
NHD = "https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer"
# Large-scale flowline and waterbody. Public National Map layers (not a dam inventory).
NHD_LAYERS = ((6, "streams.geojson"), (12, "waterbodies.geojson"))
RASTER_EXT = {".tif", ".tiff", ".vrt", ".img"}
CONFIG_KEY = "damit/data_folder"
SETTINGS_NAME = "damit_settings.json"

# The screening flood engine the desk can ask for (Nick, 2026-11-30: Boann is a choice; the default stays each
# screener's built-in engine). "builtin" writes no engine key, so the settings file is what it was before the choice.
SCREEN_ENGINES = ("builtin", "boann")
# DamSafety Screening's "engine" is an index into core/runner.py ENGINES ("lisflood-acc", "lisflood-fv1", "builtin",
# "builtin-reservoir", "gpu"); 4 is Boann ("gpu", Screening 0.21.0 and later). It must be the number: the preflight
# does int(settings["engine"]), so the word "gpu" stops the chain with a ValueError.
ND_SCREEN_BOANN = 4
# DamIT Screener's "engine2d" is a word (builtin, lisflood, gpu, off); "gpu" is Boann (Screener 0.3.9 and later).
US_SCREEN_BOANN = "gpu"


def screen_engine_choice(value) -> str:
    """"boann" only when the request names it, else "builtin" (the screeners' own default)."""
    return "boann" if str(value or "").strip().lower() == "boann" else "builtin"


def _config_folder(config: Path, key: str) -> str | None:
    try:
        data = json.loads(config.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    raw = str(data.get(key) or "").strip()
    if not raw:
        return None
    path = Path(raw).expanduser()
    return str(path.resolve()) if path.is_dir() else None


def _env_folder(name: str) -> str | None:
    env = (os.environ.get(name) or "").strip()
    if env:
        path = Path(env).expanduser()
        if path.is_dir():
            return str(path.resolve())
    return None


ND_CONFIG_KEY = "ndsuite/data_folder"


def find_data_folder_with_source() -> tuple[str | None, str]:
    """(folder, where it came from): DAMIT_DATA, else damit/data_folder in ~/.damit/config.json.

    In the North Dakota profile (profile.py) the ND offline pack's folder comes first, as in the DWR suite and the
    old dwr_crest desk: NDSUITE_DATA, else ndsuite/data_folder in ~/.ndsuite/config.json. (dwr_crest also read the
    QGIS setting DamSafety Setup saves; set NDSUITE_DATA when only that one is set.)"""
    from damit_desktop import profile as desk_profile

    home = Path.home()
    if desk_profile.is_nd():
        for found, where in (
            (_env_folder("NDSUITE_DATA"), "NDSUITE_DATA"),
            (_config_folder(home / ".ndsuite" / "config.json", ND_CONFIG_KEY), "~/.ndsuite/config.json"),
        ):
            if found:
                return found, where
    for found, where in (
        (_env_folder("DAMIT_DATA"), "DAMIT_DATA"),
        (_config_folder(home / ".damit" / "config.json", CONFIG_KEY), "~/.damit/config.json"),
    ):
        if found:
            return found, where
    return None, ""


def find_data_folder() -> str | None:
    return find_data_folder_with_source()[0]


def data_dem(folder: str | None) -> str | None:
    """A DEM mosaic in <data folder>/dem. A tile cache (e.g. lidar_1m) is not one DEM."""
    if not folder:
        return None
    dem_dir = Path(folder) / "dem"
    if not dem_dir.is_dir():
        return None
    found = [p for p in dem_dir.iterdir() if p.is_file() and p.suffix.lower() in RASTER_EXT]
    vrts = [p for p in found if p.suffix.lower() == ".vrt"]
    if vrts:
        return str(sorted(vrts)[0].resolve())
    if not found:
        return None
    return str(sorted(found)[0].resolve())


#: <work>/screen_dem: the chosen DEM alone (a link to it, or a copy of a VRT with its tiles made absolute).
STAGED_DEM_DIR = "screen_dem"
_DEM_SIDECARS = (".aux.xml", ".ovr", ".msk")
_WORLD_FILES = (".tfw", ".tifw", ".wld", ".prj")


def _place(src: Path, dst: Path) -> None:
    """dst = src: a symlink, else a hard link, else a copy (Windows without symlink rights)."""
    for make in (lambda: os.symlink(src, dst), lambda: os.link(src, dst)):
        try:
            make()
            return
        except (OSError, NotImplementedError):
            continue
    shutil.copy2(src, dst)


def _vrt_with_absolute_sources(vrt: Path) -> str | None:
    """The VRT's text with every relativeToVRT="1" source made absolute (so it still reads its tiles from another
    folder), or None when it has no relative source (a plain link then works)."""
    try:
        text = vrt.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return None
    pattern = re.compile(r'(<SourceFilename[^>]*?)relativeToVRT="1"([^>]*>)([^<]*)(</SourceFilename>)')
    if not pattern.search(text):
        return None

    def absolute(m: re.Match) -> str:
        src = (vrt.resolve().parent / unescape(m.group(3).strip())).resolve()
        return f'{m.group(1)}relativeToVRT="0"{m.group(2)}{escape(str(src))}{m.group(4)}'

    return pattern.sub(absolute, text)


def stage_dem_folder(work: Path, dem_file: str) -> Path:
    """A folder that holds the chosen DEM and nothing else, for settings that want a DEM FOLDER (local_dem with
    terrain_source 1). <work>/screen_dem is emptied of what an earlier run put there and gets: the DEM (a link; a
    VRT with relative tile paths is written out with absolute ones) and its own sidecars (.aux.xml, .ovr, world
    file). The DEM's own folder is only read."""
    dem = Path(dem_file).resolve()
    folder = Path(work) / STAGED_DEM_DIR
    folder.mkdir(parents=True, exist_ok=True)
    if dem.parent == folder.resolve():
        return folder                       # the DEM chosen IS the staged one: keep it as it is
    for old in folder.iterdir():
        if old.is_symlink() or old.is_file():
            old.unlink()
    rewritten = _vrt_with_absolute_sources(dem) if dem.suffix.lower() == ".vrt" else None
    if rewritten is not None:
        (folder / dem.name).write_text(rewritten, encoding="utf-8")
    else:
        _place(dem, folder / dem.name)
    for side in [dem.with_name(dem.name + ext) for ext in _DEM_SIDECARS] + [dem.with_suffix(ext) for ext in _WORLD_FILES]:
        if side.is_file() and not (folder / side.name).exists():
            _place(side, folder / side.name)
    return folder


def write_settings(
    work: Path,
    data_folder: str | None,
    dem_file: str | None,
    only_ids: str | None = None,
    classification: dict | None = None,
    screen_engine: str | None = None,
) -> Path:
    """damit_settings.json for --SETTINGS. only_ids limits the screening chain to that dam (a screener that filters
    from settings rather than a DAM_ID parameter reads it here). classification carries the desk's jurisdiction
    choice (preset id or custom method ids) so the screener and damit:classify see the same context.
    screen_engine: "boann" writes the screeners' Boann keys; anything else (the default) writes none."""
    data: dict = {"format": "damit/settings", "format_version": 1}
    if only_ids:
        data["only_ids"] = str(only_ids).strip()
        # DamIT Screener's key: runchain screens only these dam_ids.
        data["dam_ids"] = [i.strip() for i in str(only_ids).split(",") if i.strip()]
    if data_folder:
        data["data_folder"] = data_folder
        # The ND screener's key, kept so a screener ported from it finds the folder unchanged.
        data["suite_folder"] = data_folder
    if dem_file:
        data["terrain_source"] = 1
        # The local DEM FOLDER holds this DEM only (stage_dem_folder): a DamSafety-style screener's tool 2 mosaics
        # every raster in that folder, and the DEM's own folder can hold model results (hmax, vmax, arrival) next to
        # it (DamIT Desk install test 2026-11-21: inputs/ had hmax_ft.tif, vmax_fps.tif, arr_hr.tif and a second DEM
        # beside cass_10m_3dep.vrt).
        data["local_dem"] = str(stage_dem_folder(work, dem_file))
        # Growing clips must use the same local / pack DEM; the screening default (1) is a fresh 3DEP download.
        data["larger_clips"] = 2
        # DamIT Screener's key: the terrain raster itself.
        data["terrain"] = str(Path(dem_file).resolve())
    if isinstance(classification, dict) and classification:
        data["classification"] = classification
    if screen_engine_choice(screen_engine) == "boann":
        # Install test 2026-11-30: the built-in engine could not finish Absaraka's screening flood (DWR-2801, a
        # 12.9 km clip, 27 h of flood) inside the 2-hour per-dam limit; with "engine": 4 (Boann) it took about
        # 3 minutes. Both screeners' keys are written. Each one ignores the other's: DamSafety Screening 0.66.0
        # (load_settings) and DamIT Screener 0.3.9 (settings_from) merge the file without checking its keys, and
        # neither reads the other's key. So whichever screener the profile hands off to runs Boann, never its
        # built-in engine in Boann's place.
        data["engine"] = ND_SCREEN_BOANN
        data["engine2d"] = US_SCREEN_BOANN
    path = work / SETTINGS_NAME
    # Atomic write: a crash mid-write must not leave a truncated settings file for the next run to read.
    tmp = path.with_name(f"{path.name}.{os.getpid()}.{threading.get_ident()}.part")
    try:
        tmp.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp, path)
    except OSError:
        try:
            tmp.unlink()
        except OSError:
            pass
        raise
    return path


def _nums(value):
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        # Python's json accepts NaN/Infinity literals, so a malformed request can carry non-finite
        # coordinates. Drop them here: they would otherwise reach int(width_m / 10) and crash the job.
        return [float(value)] if math.isfinite(value) else []
    if isinstance(value, list):
        out = []
        for item in value:
            out.extend(_nums(item))
        return out
    return []


def aoi_bbox(dam: dict) -> tuple[float, float, float, float] | None:
    """(min lon, min lat, max lon, max lat), capped near 15 km so a download stays local."""
    geom = (dam or {}).get("geometry") if isinstance(dam, dict) else None
    aoi = (geom or {}).get("aoi") if isinstance(geom, dict) else None
    coords = _nums(((aoi or {}).get("geometry") or {}).get("coordinates"))
    lons = coords[0::2]
    lats = coords[1::2]
    if not lons:
        point = None
        for key in ("breachPoint", "reservoirPoint"):
            feature = (geom or {}).get(key) if isinstance(geom, dict) else None
            nums = _nums(((feature or {}).get("geometry") or {}).get("coordinates"))
            if len(nums) >= 2:
                point = nums[0], nums[1]
                break
        if point is None and isinstance(dam, dict):
            lon, lat = dam.get("lon"), dam.get("lat")
            if isinstance(lon, (int, float)) and isinstance(lat, (int, float)):
                point = float(lon), float(lat)
        if point is None:
            return None
        lons, lats = [point[0] - 0.04, point[0] + 0.04], [point[1] - 0.04, point[1] + 0.04]
    minx, maxx = min(lons), max(lons)
    miny, maxy = min(lats), max(lats)
    if maxx - minx < 0.01:
        mid = (minx + maxx) / 2
        minx, maxx = mid - 0.02, mid + 0.02
    if maxy - miny < 0.01:
        mid = (miny + maxy) / 2
        miny, maxy = mid - 0.02, mid + 0.02
    if maxx - minx > 0.2:
        mid = (minx + maxx) / 2
        minx, maxx = mid - 0.1, mid + 0.1
    if maxy - miny > 0.2:
        mid = (miny + maxy) / 2
        miny, maxy = mid - 0.1, mid + 0.1
    return minx, miny, maxx, maxy


def _save_url(url: str, dest: Path, timeout: float, fetch, limit: int = 80_000_000) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if fetch is not None:
        fetch(url, dest)
        return
    request = urllib.request.Request(url, headers={"User-Agent": "DamIT-Desk"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            data = response.read(limit + 1)
    except urllib.error.URLError as exc:
        raise OSError(str(exc)) from exc
    if len(data) > limit:
        raise OSError(f"the download was larger than {limit // 1_000_000} MB and was not saved")
    dest.write_bytes(data)


# ---- DEM download size and grid (Nick, 2026-12-01: "a selection to pick download dem size and grid size") ----------
# The hand-off panel's Get layers (Layers = Download) asks USGS 3DEP for a DEM of the area and grid chosen there. The
# 3DEP image service answers at most about 2000 x 2000 cells per request (4000 failed with HTTP 500, 2026-12-01), so a
# big or fine DEM comes down in 2000-cell tiles on one EPSG:5070 lattice and <work>/dem.vrt joins them; one tile is
# saved as <work>/dem.tif as before. Tiles already fetched for the same request are kept, so Get layers again resumes.

#: Grid sizes offered (m). 3DEP is 1 m lidar where it has it, else coarser source data resampled to the grid asked.
DEM_CELLS_M = (1.0, 2.0, 3.0, 5.0, 10.0, 30.0)
DEM_DEFAULT_CELL_M = 10.0
#: Area sizes offered: miles from the dam to each side of the box (None = the drawn area, else DEM_DEFAULT_SIZE_MI).
DEM_SIZES_MI = (3.0, 5.0, 10.0, 15.0, 20.0)
DEM_DEFAULT_SIZE_MI = 3.0
DEM_TILE_PX = 2000
#: The largest download the desk starts (GB of float32 cells): 1 m over 15 mi to each side is about 9.3 GB.
DEM_MAX_GB = 10.0
DEM_TILES_DIR = "dem_tiles"
DEM_NODATA = -3.4028234663852886e38  # 3DEP's float32 fill for cells with no elevation
_MILE_M = 1609.344
_TILE_LIMIT = 40_000_000  # a 2000 x 2000 float32 tile is about 17 MB


def dem_choice(raw) -> dict:
    """{"sizeMi": miles to each side or None (the drawn area), "cellM": grid metres} from the page's demDownload.

    Unknown or missing values fall back to the defaults: the drawn area (else 3 mi) at 10 m, the old Get layers DEM."""
    raw = raw if isinstance(raw, dict) else {}
    size = raw.get("sizeMi")
    size = float(size) if isinstance(size, (int, float)) and not isinstance(size, bool) and float(size) in DEM_SIZES_MI else None
    cell = raw.get("cellM")
    cell = float(cell) if isinstance(cell, (int, float)) and not isinstance(cell, bool) and float(cell) in DEM_CELLS_M else DEM_DEFAULT_CELL_M
    return {"sizeMi": size, "cellM": cell}


def albers_5070(lon: float, lat: float) -> tuple[float, float]:
    """EPSG:5070 (NAD83 / Conus Albers) x, y in metres for a longitude and latitude (Snyder 1987, ellipsoid form;
    NAD83 taken as GRS80, so no datum shift). No pyproj needed: the desk also runs without QGIS."""
    a, f = 6378137.0, 1 / 298.257222101
    e2 = f * (2 - f)
    e = math.sqrt(e2)
    lat0, lat1, lat2, lon0 = (math.radians(v) for v in (23.0, 29.5, 45.5, -96.0))

    def m(phi):
        return math.cos(phi) / math.sqrt(1 - e2 * math.sin(phi) ** 2)

    def q(phi):
        s = math.sin(phi)
        return (1 - e2) * (s / (1 - e2 * s * s) - (1 / (2 * e)) * math.log((1 - e * s) / (1 + e * s)))

    m1, m2 = m(lat1), m(lat2)
    q0, q1, q2 = q(lat0), q(lat1), q(lat2)
    n = (m1 * m1 - m2 * m2) / (q2 - q1)
    c = m1 * m1 + n * q1
    rho0 = a * math.sqrt(c - n * q0) / n
    rho = a * math.sqrt(c - n * q(math.radians(lat))) / n
    theta = n * (math.radians(lon) - lon0)
    return rho * math.sin(theta), rho0 - rho * math.cos(theta)


def _dam_point(dam: dict) -> tuple[float, float] | None:
    geom = (dam or {}).get("geometry") if isinstance(dam, dict) else None
    for key in ("breachPoint", "reservoirPoint"):
        feature = (geom or {}).get(key) if isinstance(geom, dict) else None
        nums = _nums(((feature or {}).get("geometry") or {}).get("coordinates"))
        if len(nums) >= 2:
            return nums[0], nums[1]
    if isinstance(dam, dict):
        lon, lat = dam.get("lon"), dam.get("lat")
        if isinstance(lon, (int, float)) and isinstance(lat, (int, float)) and math.isfinite(lon) and math.isfinite(lat):
            return float(lon), float(lat)
    return None


def _drawn_box(dam: dict) -> tuple[float, float, float, float] | None:
    geom = (dam or {}).get("geometry") if isinstance(dam, dict) else None
    aoi = (geom or {}).get("aoi") if isinstance(geom, dict) else None
    coords = _nums(((aoi or {}).get("geometry") or {}).get("coordinates"))
    lons, lats = coords[0::2], coords[1::2]
    if not lons:
        return None
    return min(lons), min(lats), max(lons), max(lats)


def dem_grid(dam: dict, choice: dict) -> dict | None:
    """The DEM request for this dam and choice: the EPSG:5070 box on the grid's lattice, its size in cells, the tiles
    and the longitude/latitude box (for the streams). None when there is no drawn area and no dam location."""
    cell = choice["cellM"]
    drawn = _drawn_box(dam) if choice.get("sizeMi") is None else None
    if drawn:
        lon0, lat0, lon1, lat1 = drawn
        if lon1 - lon0 < 0.01:
            lon0, lon1 = (lon0 + lon1) / 2 - 0.02, (lon0 + lon1) / 2 + 0.02
        if lat1 - lat0 < 0.01:
            lat0, lat1 = (lat0 + lat1) / 2 - 0.02, (lat0 + lat1) / 2 + 0.02
        pts = [albers_5070(lon0 + (lon1 - lon0) * i / 8, lat) for i in range(9) for lat in (lat0, lat1)]
        pts += [albers_5070(lon, lat0 + (lat1 - lat0) * i / 8) for i in range(9) for lon in (lon0, lon1)]
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
        lonlat = (lon0, lat0, lon1, lat1)
        what = "the drawn area"
    else:
        point = _dam_point(dam)
        if point is None:
            return None
        size_mi = choice.get("sizeMi") or DEM_DEFAULT_SIZE_MI
        half = size_mi * _MILE_M
        cx, cy = albers_5070(*point)
        x0, y0, x1, y1 = cx - half, cy - half, cx + half, cy + half
        dlat = half / 110574.0
        dlon = half / (111320.0 * max(math.cos(math.radians(point[1])), 0.05))
        lonlat = (point[0] - dlon, point[1] - dlat, point[0] + dlon, point[1] + dlat)
        what = f"{size_mi:g} mi to each side of the dam"
    x0, y0 = math.floor(x0 / cell) * cell, math.floor(y0 / cell) * cell
    x1, y1 = math.ceil(x1 / cell) * cell, math.ceil(y1 / cell) * cell
    cols, rows = int(round((x1 - x0) / cell)), int(round((y1 - y0) / cell))
    tiles = []
    for r in range(0, rows, DEM_TILE_PX):
        for c in range(0, cols, DEM_TILE_PX):
            w, h = min(DEM_TILE_PX, cols - c), min(DEM_TILE_PX, rows - r)
            tiles.append({"row": r, "col": c, "w": w, "h": h,
                          "bbox": (x0 + c * cell, y1 - (r + h) * cell, x0 + (c + w) * cell, y1 - r * cell)})
    return {"box": (x0, y0, x1, y1), "cell": cell, "cols": cols, "rows": rows, "tiles": tiles, "lonlat": lonlat,
            "what": what, "gb": cols * rows * 4 / 1e9}


def _dem_url(bbox, w: int, h: int) -> str:
    return THREEDEP + "?" + urllib.parse.urlencode({
        "bbox": ",".join(f"{v:.3f}" for v in bbox),
        "bboxSR": "5070",
        "imageSR": "5070",
        "size": f"{w},{h}",
        "format": "tiff",
        "pixelType": "F32",
        "f": "image",
    })


def _write_vrt(path: Path, grid: dict, names: list[str]) -> None:
    x0, _y0, _x1, y1 = grid["box"]
    cell = grid["cell"]
    out = [f'<VRTDataset rasterXSize="{grid["cols"]}" rasterYSize="{grid["rows"]}">',
           "  <SRS>EPSG:5070</SRS>",
           f"  <GeoTransform>{x0:.3f}, {cell:g}, 0, {y1:.3f}, 0, {-cell:g}</GeoTransform>",
           '  <VRTRasterBand dataType="Float32" band="1">',
           f"    <NoDataValue>{DEM_NODATA!r}</NoDataValue>"]
    for tile, name in zip(grid["tiles"], names):
        out += ["    <ComplexSource>",
                f'      <SourceFilename relativeToVRT="1">{escape(name)}</SourceFilename>',
                "      <SourceBand>1</SourceBand>",
                f'      <SrcRect xOff="0" yOff="0" xSize="{tile["w"]}" ySize="{tile["h"]}"/>',
                f'      <DstRect xOff="{tile["col"]}" yOff="{tile["row"]}" xSize="{tile["w"]}" ySize="{tile["h"]}"/>',
                f"      <NODATA>{DEM_NODATA!r}</NODATA>",
                "    </ComplexSource>"]
    out += ["  </VRTRasterBand>", "</VRTDataset>", ""]
    tmp = path.with_suffix(".vrt.part")
    tmp.write_text("\n".join(out), encoding="utf-8")
    os.replace(tmp, path)


def _set_aside(path: Path, log) -> bool:
    """An older Get layers dem.tif the new DEM replaces: renamed to dem.previous.tif (dem.previous.2.tif, ... when that
    is taken), never deleted. False when it could not be moved (on Windows, open in QGIS)."""
    if not path.is_file():
        return True
    old = path.with_name("dem.previous" + path.suffix)
    k = 1
    while old.exists():
        k += 1
        old = path.with_name(f"dem.previous.{k}{path.suffix}")
    try:
        os.replace(path, old)
    except OSError as exc:
        log(f"Could not move the earlier {path.name} aside ({exc}). Close it in QGIS or any other program, then press "
            "Get layers again: what was downloaded is kept.")
        return False
    log(f"The earlier {path.name} is kept as {old.name}.")
    return True


def _drop_vrt(work: Path, log, why: str) -> bool:
    """<work>/dem.vrt is only a list of dem_tiles/, so it is removed (not kept) when its tiles are about to change or
    another DEM replaces it. False when it could not be removed."""
    vrt = work / "dem.vrt"
    if not vrt.is_file():
        return True
    try:
        vrt.unlink()
    except OSError as exc:
        log(f"Could not remove the earlier dem.vrt ({exc}). Close it in QGIS or any other program, then press Get "
            "layers again.")
        return False
    log(f"The earlier dem.vrt was removed: {why}.")
    return True


def download_dem(work: Path, dam: dict, log, fetch=None, cancel=None, retries: int = 5, pause: float = 5.0) -> dict:
    """<work>/dem.tif (one tile) or <work>/dem.vrt over <work>/dem_tiles/ (several), from USGS 3DEP, for the area and
    grid in dam["demDownload"]. Returns {"ok", "dem", "grid"} or {"ok": False, "stopped": True, ...}."""
    choice = dem_choice((dam or {}).get("demDownload"))
    grid = dem_grid(dam, choice)
    if grid is None:
        if choice.get("sizeMi") is not None and _drawn_box(dam):
            log(f"{choice['sizeMi']:g} mi to each side of the dam needs the dam's location, and this dam has none. "
                "Choose the drawn area, or set the dam's location. Nothing was downloaded.")
        else:
            log("No drawn area and no dam location, so nothing was downloaded.")
        return {"ok": False, "stopped": True}
    lon0, lat0, lon1, lat1 = grid["lonlat"]
    n = len(grid["tiles"])
    log(f"DEM area: {grid['what']} (longitude {lon0:.4f} to {lon1:.4f}, latitude {lat0:.4f} to {lat1:.4f}).")
    log(f"DEM grid: {grid['cell']:g} m, {grid['cols']:,} x {grid['rows']:,} cells, about {grid['gb']:.2f} GB "
        f"in {n} request{'s' if n != 1 else ''} to USGS 3DEP (EPSG:5070, metres).")
    if grid["gb"] > DEM_MAX_GB:
        log(f"Not downloaded: that is more than {DEM_MAX_GB:g} GB. Choose a coarser grid or a smaller area.")
        return {"ok": False, "stopped": True, "grid": {k: grid[k] for k in ("cols", "rows", "cell", "gb")}}
    if choice["cellM"] < 3 and grid["gb"] > 0.5:
        log("A fine grid over a large area takes a while (about 10-20 s per request); Cancel stops it, and Get layers "
            "again picks up where it stopped.")
    single = n == 1
    tiles_dir = work / DEM_TILES_DIR
    key = {"box": [round(v, 3) for v in grid["box"]], "cell": grid["cell"]}
    names: list[str] = []
    if not single:
        tiles_dir.mkdir(parents=True, exist_ok=True)
        req = tiles_dir / "request.json"
        try:
            same = json.loads(req.read_text(encoding="utf-8")) == key
        except (OSError, ValueError):
            same = False
        if not same:
            # dem.vrt lists these tiles: it goes first, so a stop part way never leaves it over tiles of another grid
            if not _drop_vrt(work, log, "the new area or grid replaces its tiles"):
                return {"ok": False, "stopped": True}
            for old in tiles_dir.glob("tile_*.tif"):
                old.unlink()
            req.write_text(json.dumps(key), encoding="utf-8")
    for i, tile in enumerate(grid["tiles"], 1):
        if cancel is not None and cancel.is_set():
            log(f"Cancelled after {i - 1} of {n} DEM requests. Get layers again resumes from there.")
            return {"ok": False, "stopped": True, "cancelled": True}
        name = f"tile_r{tile['row'] // DEM_TILE_PX:03d}_c{tile['col'] // DEM_TILE_PX:03d}.tif"
        dest = (work / "dem.download.part") if single else tiles_dir / name
        names.append(f"{DEM_TILES_DIR}/{name}")
        if not single and dest.is_file():
            continue
        part = dest.with_name(dest.name + ".part") if not single else dest
        for attempt in range(1, retries + 1):
            try:
                _save_url(_dem_url(tile["bbox"], tile["w"], tile["h"]), part, 300, fetch, limit=_TILE_LIMIT)
                break
            except OSError as exc:
                if attempt == retries:
                    log(f"DEM request {i} of {n} failed {retries} times ({exc}). Get layers again resumes from there.")
                    return {"ok": False, "stopped": True}
                log(f"DEM request {i} of {n} failed ({exc}); trying again.")
                if cancel is not None:
                    if cancel.wait(pause * attempt):
                        log(f"Cancelled after {i - 1} of {n} DEM requests. Get layers again resumes from there.")
                        return {"ok": False, "stopped": True, "cancelled": True}
                elif pause:
                    time.sleep(pause * attempt)
        if not single:
            os.replace(part, dest)
            if i == n or i % 10 == 0:
                log(f"DEM: {i} of {n} requests done.")
    # the desk reads dem.tif before dem.vrt (qgis_run.dem_path), so the one it does not write must go first
    if single:
        dem = work / "dem.tif"
        if not (_drop_vrt(work, log, "the new download is one dem.tif (its tiles stay in dem_tiles, so the same area "
                                     "and grid again rebuilds it at once)") and _set_aside(dem, log)):
            return {"ok": False, "stopped": True}
        os.replace(work / "dem.download.part", dem)
    else:
        dem = work / "dem.vrt"
        if not _set_aside(work / "dem.tif", log):
            return {"ok": False, "stopped": True}
        _write_vrt(dem, grid, names)
    log(f"DEM: {dem} (3DEP, {grid['cell']:g} m, {grid['cols']:,} x {grid['rows']:,} cells, EPSG:5070, metres).")
    return {"ok": True, "dem": str(dem), "grid": {k: grid[k] for k in ("cols", "rows", "cell", "gb")}}


def download_aoi(work: Path, dam: dict, log, fetch=None, cancel=None) -> dict:
    result = download_dem(work, dam, log, fetch=fetch, cancel=cancel)
    if result.get("cancelled") or (not result.get("ok") and "grid" in result):
        return result
    dem = Path(result["dem"]) if result.get("ok") else None
    if dem is None and not _dam_point(dam) and not _drawn_box(dam):
        return {"ok": False, "stopped": True}
    grid = dem_grid(dam, dem_choice((dam or {}).get("demDownload")))
    if grid is None:
        return {"ok": False, "stopped": True}
    minx, miny, maxx, maxy = grid["lonlat"]
    out_dir = work / "aoi"
    for layer, name in NHD_LAYERS:
        query = urllib.parse.urlencode({
            "where": "1=1",
            "geometry": f"{minx},{miny},{maxx},{maxy}",
            "geometryType": "esriGeometryEnvelope",
            "inSR": "4326",
            "spatialRel": "esriSpatialRelIntersects",
            "outFields": "*",
            "returnGeometry": "true",
            "f": "geojson",
        })
        url = f"{NHD}/{layer}/query?{query}"
        dest = out_dir / name
        try:
            _save_url(url, dest, 120, fetch)
            log(f"Wrote {dest}")
        except OSError as exc:
            log(f"{name} was not downloaded: {exc}")
    log("Dam lines and structure layers are not on that public service. Put them in the DamIT data folder. The dam inventory is the NID.")
    if dem and dem.is_file():
        write_settings(work, find_data_folder(), str(dem))
        return {"ok": True, "stopped": False, "dem": str(dem)}
    return {"ok": False, "stopped": True}


def use_data_folder(work: Path, log) -> dict:
    folder, where = find_data_folder_with_source()
    if not folder:
        log("No DamIT data folder is set.")
        log("Set DAMIT_DATA, or damit/data_folder in ~/.damit/config.json, to the folder the DamIT plugins share.")
        log("Or choose Download DEM and streams for this area (USGS 3DEP and NHD, United States only).")
        return {"ok": False, "stopped": True}
    log(f"DamIT data folder ({where}): {folder}")
    dem = data_dem(folder)
    if dem:
        log(f"Data folder DEM: {dem}")
    else:
        log("No DEM mosaic in the data folder's dem folder. A tile cache is not used as the one DEM.")
    settings = write_settings(work, folder, dem)
    log(f"Wrote {settings} so a headless chain can see the data folder.")
    return {"ok": True, "stopped": False, "dem": dem or "", "dataFolder": folder}
