/**
 * The DEM that Get layers downloads (hand-off panel, Layers = "Download DEM and streams for this area"): the area and
 * the grid size, picked on the panel (Nick, 2026-12-01). The server does the download (desktop/damit_desktop/layers.py
 * dem_choice / dem_grid / download_dem); this file holds the choices and the size estimate shown beside them, with the
 * same numbers: 2000-cell tiles, float32 cells, nothing over DEM_MAX_GB is started.
 */

/** "aoi" = the drawn area (else DEM_DEFAULT_SIZE_MI around the dam), else miles from the dam to each side of the box. */
export const DEM_SIZES: { value: string; label: string }[] = [
  { value: "aoi", label: "Drawn area (else 3 mi around the dam)" },
  { value: "3", label: "3 mi to each side of the dam" },
  { value: "5", label: "5 mi to each side" },
  { value: "10", label: "10 mi to each side" },
  { value: "15", label: "15 mi to each side" },
  { value: "20", label: "20 mi to each side" },
];

export const DEM_CELLS: { value: string; label: string }[] = [
  { value: "1", label: "1 m (lidar where 3DEP has it)" },
  { value: "2", label: "2 m" },
  { value: "3", label: "3 m" },
  { value: "5", label: "5 m" },
  { value: "10", label: "10 m" },
  { value: "30", label: "30 m" },
];

export const DEFAULT_DEM_SIZE = "aoi";
export const DEFAULT_DEM_CELL = "10";
export const DEM_DEFAULT_SIZE_MI = 3;
export const DEM_TILE_PX = 2000;
export const DEM_MAX_GB = 10;
const MILE_M = 1609.344;

/** The page's demDownload for /api/layers: sizeMi null = the drawn area. Unknown values fall back to the defaults. */
export function demDownloadValue(size: string, cell: string): { sizeMi: number | null; cellM: number } {
  const s = DEM_SIZES.some((o) => o.value === size) && size !== "aoi" ? Number(size) : null;
  const c = DEM_CELLS.some((o) => o.value === cell) ? Number(cell) : Number(DEFAULT_DEM_CELL);
  return { sizeMi: s, cellM: c };
}

/** [min lon, min lat, max lon, max lat] of a drawn area's coordinates, or null. */
export function lonLatBox(coords: unknown): [number, number, number, number] | null {
  const flat: number[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "number" && Number.isFinite(v)) flat.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
  };
  walk(coords);
  if (flat.length < 2) return null;
  const lons = flat.filter((_, i) => i % 2 === 0);
  const lats = flat.filter((_, i) => i % 2 === 1);
  return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
}

/**
 * The download's size before it starts: cells on a side, requests and GB (float32). For the drawn area the box is
 * estimated from its longitude/latitude span (the server works it out in EPSG:5070, so a few cells may differ).
 */
export function demEstimate(o: { size: string; cell: string; aoi?: [number, number, number, number] | null }): {
  cols: number;
  rows: number;
  requests: number;
  gb: number;
  tooBig: boolean;
  what: string;
} {
  const { sizeMi, cellM } = demDownloadValue(o.size, o.cell);
  let w: number;
  let h: number;
  let what: string;
  if (sizeMi === null && o.aoi) {
    const [lon0, lat0, lon1, lat1] = o.aoi;
    const mid = (lat0 + lat1) / 2;
    w = Math.max(lon1 - lon0, 0.04) * 111320 * Math.cos((mid * Math.PI) / 180);
    h = Math.max(lat1 - lat0, 0.04) * 110574;
    what = "the drawn area";
  } else {
    const mi = sizeMi ?? DEM_DEFAULT_SIZE_MI;
    w = h = 2 * mi * MILE_M;
    what = `${mi} mi to each side of the dam`;
  }
  const cols = Math.ceil(w / cellM);
  const rows = Math.ceil(h / cellM);
  const requests = Math.ceil(cols / DEM_TILE_PX) * Math.ceil(rows / DEM_TILE_PX);
  const gb = (cols * rows * 4) / 1e9;
  return { cols, rows, requests, gb, tooBig: gb > DEM_MAX_GB, what };
}

/** One line under the selects: what Get layers will download. */
export function demEstimateLine(e: ReturnType<typeof demEstimate>, cell: string): string {
  const size = e.gb < 0.1 ? `${Math.max(1, Math.round(e.gb * 1000))} MB` : `${e.gb.toFixed(1)} GB`;
  const base = `Get layers: ${e.what} at ${Number(cell) || 10} m, about ${e.cols.toLocaleString("en-US")} × ${e.rows.toLocaleString("en-US")} cells, ${size}, ${e.requests} request${e.requests === 1 ? "" : "s"} to USGS 3DEP`;
  if (e.tooBig) return `${base}. That is more than ${DEM_MAX_GB} GB, so it will not start: choose a coarser grid or a smaller area.`;
  return e.requests > 20 ? `${base} (about ${Math.max(1, Math.round((e.requests * 15) / 60))} min; Get layers again resumes).` : `${base}.`;
}
