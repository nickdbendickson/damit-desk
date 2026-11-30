/**
 * The Structure Review map's flood-depth layer: the window of the depth raster classify read around the selected
 * structure (GET /api/review/depth: float32 cells, base64, in EPSG:4326 rows from gdalwarp), coloured in a few bins.
 * The raster's unit (feet or metres) is not something the desk can read from every raster, so the legend says
 * "raster units"; the layer is for seeing where the water is around a building, the depth that counts is in the list.
 */
import type { Bounds } from "./dashboard.ts";

/** Half-size of the window around a structure, metres (about two city blocks each way). */
export const DEPTH_HALF_M = 300;
export const DEPTH_CELLS = 240;

/** [label, colour] bins, shallow to deep (upper bound in the raster's unit). */
export const DEPTH_LEGEND: [string, string][] = [
  ["<1", "#BFDBFE"],
  ["1–3", "#60A5FA"],
  ["3–6", "#2563EB"],
  ["6–10", "#1E3A8A"],
  ["10+", "#7C3AED"],
];
const BIN_TOP = [1, 3, 6, 10, Infinity];
const RGB = DEPTH_LEGEND.map(([, c]) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]);

/** The lon/lat window (w, s, e, n) and cell counts around a point. */
export function depthWindow(at: [number, number]): { bbox: [number, number, number, number]; w: number; h: number } {
  const dLat = DEPTH_HALF_M / 111_320;
  const dLon = dLat / Math.max(Math.cos((at[1] * Math.PI) / 180), 0.01);
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  return { bbox: [r(at[0] - dLon), r(at[1] - dLat), r(at[0] + dLon), r(at[1] + dLat)], w: DEPTH_CELLS, h: DEPTH_CELLS };
}

/** RGBA pixels for float32 depth cells: dry, NoData and NaN transparent. */
export function depthPixels(cells: Float32Array, nodata: number): Uint8ClampedArray {
  const px = new Uint8ClampedArray(cells.length * 4);
  for (let i = 0; i < cells.length; i++) {
    const v = cells[i];
    if (!(v > 0.01) || v === nodata || !Number.isFinite(v)) continue;
    let b = 0;
    while (v >= BIN_TOP[b]) b++;
    const [r, g, bl] = RGB[b];
    px[i * 4] = r;
    px[i * 4 + 1] = g;
    px[i * 4 + 2] = bl;
    px[i * 4 + 3] = 255;
  }
  return px;
}

function decode(b64: string): Float32Array | null {
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (bytes.length % 4) return null;
    return new Float32Array(bytes.buffer);
  } catch {
    return null;
  }
}

/** The server's reply as an image overlay (a data URL; "" when nothing is wet in the window), or null when unusable. */
export function depthImage(raw: unknown): { url: string; bounds: Bounds; unit: string; wet: number } | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const w = o.width;
  const h = o.height;
  const b = o.bbox;
  if (typeof w !== "number" || typeof h !== "number" || typeof o.cells !== "string" || !Array.isArray(b) || b.length !== 4) return null;
  const cells = decode(o.cells);
  if (!cells || cells.length !== w * h) return null;
  const px = depthPixels(cells, typeof o.nodata === "number" ? o.nodata : -9999);
  let wet = 0;
  for (let i = 3; i < px.length; i += 4) if (px[i]) wet++;
  const bounds = { west: Number(b[0]), south: Number(b[1]), east: Number(b[2]), north: Number(b[3]) };
  const file = typeof o.file === "string" ? o.file : "";
  const unit = "raster units" + (file ? ` · ${file.split(/[\\/]/).pop()}` : "");
  if (!wet || typeof document === "undefined") return { url: "", bounds, unit, wet };
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  if (!g) return { url: "", bounds, unit, wet };
  g.putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
  return { url: c.toDataURL("image/png"), bounds, unit, wet };
}
