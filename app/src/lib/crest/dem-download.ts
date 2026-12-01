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

/** EPSG:5070 (NAD83 / Conus Albers) x, y in metres: the same formula as the server's layers.albers_5070. */
export function albers5070(lon: number, lat: number): [number, number] {
  const a = 6378137.0;
  const f = 1 / 298.257222101;
  const e2 = f * (2 - f);
  const e = Math.sqrt(e2);
  const rad = (d: number) => (d * Math.PI) / 180;
  const m = (phi: number) => Math.cos(phi) / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const q = (phi: number) => {
    const s = Math.sin(phi);
    return (1 - e2) * (s / (1 - e2 * s * s) - (1 / (2 * e)) * Math.log((1 - e * s) / (1 + e * s)));
  };
  const m1 = m(rad(29.5));
  const m2 = m(rad(45.5));
  const q1 = q(rad(29.5));
  const n = (m1 * m1 - m2 * m2) / (q(rad(45.5)) - q1);
  const c = m1 * m1 + n * q1;
  const rho0 = (a * Math.sqrt(c - n * q(rad(23.0)))) / n;
  const rho = (a * Math.sqrt(c - n * q(rad(lat)))) / n;
  const theta = n * (rad(lon) - rad(-96.0));
  return [rho * Math.sin(theta), rho0 - rho * Math.cos(theta)];
}

/**
 * The download's size before it starts: cells on a side, requests and GB (float32). The drawn area is measured the way
 * the server does it (layers.dem_grid): its longitude/latitude box projected to EPSG:5070, where the grid lies, so
 * away from 96 W the box is turned and larger than the area itself.
 */
export function demEstimate(o: {
  size: string;
  cell: string;
  aoi?: [number, number, number, number] | null;
  /** false when the dam has no breach/reservoir point and no lat/lon: then only a drawn area can be downloaded */
  located?: boolean;
}): {
  cols: number;
  rows: number;
  requests: number;
  gb: number;
  tooBig: boolean;
  what: string;
  /** nothing to download: no drawn area (or a mi size chosen) and no dam location */
  none?: boolean;
} {
  const { sizeMi, cellM } = demDownloadValue(o.size, o.cell);
  let cols: number;
  let rows: number;
  let what: string;
  if (sizeMi === null && o.aoi) {
    let [lon0, lat0, lon1, lat1] = o.aoi;
    if (lon1 - lon0 < 0.01) [lon0, lon1] = [(lon0 + lon1) / 2 - 0.02, (lon0 + lon1) / 2 + 0.02];
    if (lat1 - lat0 < 0.01) [lat0, lat1] = [(lat0 + lat1) / 2 - 0.02, (lat0 + lat1) / 2 + 0.02];
    const pts: [number, number][] = [];
    for (let i = 0; i <= 8; i++) {
      for (const lat of [lat0, lat1]) pts.push(albers5070(lon0 + ((lon1 - lon0) * i) / 8, lat));
      for (const lon of [lon0, lon1]) pts.push(albers5070(lon, lat0 + ((lat1 - lat0) * i) / 8));
    }
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    // snapped out to the grid's lattice, as the server does
    cols = Math.ceil(Math.max(...xs) / cellM) - Math.floor(Math.min(...xs) / cellM);
    rows = Math.ceil(Math.max(...ys) / cellM) - Math.floor(Math.min(...ys) / cellM);
    what = "the drawn area";
  } else if (o.located === false) {
    return { cols: 0, rows: 0, requests: 0, gb: 0, tooBig: false, what: "", none: true };
  } else {
    // the server snaps this box to the lattice around the dam, so it may be one cell more
    const mi = sizeMi ?? DEM_DEFAULT_SIZE_MI;
    cols = rows = Math.ceil((2 * mi * MILE_M) / cellM);
    what = `${mi} mi to each side of the dam`;
  }
  const requests = Math.ceil(cols / DEM_TILE_PX) * Math.ceil(rows / DEM_TILE_PX);
  const gb = (cols * rows * 4) / 1e9;
  return { cols, rows, requests, gb, tooBig: gb > DEM_MAX_GB, what };
}

/** One line under the selects: what Get layers will download. */
export function demEstimateLine(e: ReturnType<typeof demEstimate>, cell: string): string {
  if (e.none) return "Get layers: this dam has no location and no drawn area yet, so there is nothing to download. Draw an area or set the dam's location.";
  const size = e.gb < 0.1 ? `${Math.max(1, Math.round(e.gb * 1000))} MB` : `${e.gb.toFixed(1)} GB`;
  const base = `Get layers: ${e.what} at ${Number(cell) || 10} m, about ${e.cols.toLocaleString("en-US")} × ${e.rows.toLocaleString("en-US")} cells, ${size}, ${e.requests} request${e.requests === 1 ? "" : "s"} to USGS 3DEP`;
  if (e.tooBig) return `${base}. That is more than ${DEM_MAX_GB} GB, so it will not start: choose a coarser grid or a smaller area.`;
  return e.requests > 20 ? `${base} (about ${Math.max(1, Math.round((e.requests * 15) / 60))} min; Get layers again resumes).` : `${base}.`;
}
