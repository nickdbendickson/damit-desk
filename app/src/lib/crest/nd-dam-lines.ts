/**
 * The ND DWR dam line of a dam (data/nd_dam_lines.json, built by scripts/build-nd-dam-lines.py from DWR's Damsline
 * layer), for "Use DWR line" on the Flood step and the run panel. North Dakota profile only.
 *
 * The line is found by the dam's DWR structure number, never by looking for the nearest one, and is held to the DamSafety
 * Runner's own rules (DamSafety_Runner core/dwr_lines.py choose): parts that meet are joined; a line shorter than 10 m,
 * more than 500 m from the record's point, or with its centre more than 1,000 m from it is not this dam's; of those
 * left, the one nearest the point. Put on the record it is an ordinary dam line: it can be redrawn or deleted.
 * Pure but for loadNdDamLines.
 */
import { loadBundle } from "./data-bundle.ts";
import { dwrJoined } from "./dam-search.ts";
import type { NdData } from "./nd-dams.ts";
import type { DamRecord } from "./types.ts";

type LonLat = [number, number];
export type NdDamLines = { v: number; source: { pulledUtc: string; attribution: string; structures: number }; lines: Record<string, number[][]> };

export const NEAR_M = 500;
export const CENTRE_M = 1000;
export const MIN_LEN_M = 10;
export const JOIN_M = 2;

let cache: Promise<NdDamLines> | null = null;
export function loadNdDamLines(): Promise<NdDamLines> {
  cache ??= loadBundle<NdDamLines>("nd_dam_lines");
  cache.catch(() => (cache = null));
  return cache;
}

/** [x0, y0, dx, dy, ...] in 1e-6 degree -> [[lon, lat], ...]. */
export function decodeLine(code: readonly number[]): LonLat[] {
  const out: LonLat[] = [];
  let x = 0;
  let y = 0;
  for (let i = 0; i + 1 < code.length; i += 2) {
    x += code[i];
    y += code[i + 1];
    out.push([x / 1e6, y / 1e6]);
  }
  return out;
}

/** The dam's DWR structure number: from its DWR- id, else from the DWR record joined on its NID ID. Null when neither. */
export function dwrStructureId(dam: Pick<DamRecord, "nid" | "nidId">, nd: NdData | null): string | null {
  for (const v of [dam.nidId, dam.nid]) {
    const id = String(v ?? "").trim().toUpperCase();
    const own = /^DWR-(\d+)$/.exec(id)?.[1] ?? (id && nd ? /^DWR-(\d+)$/.exec(dwrJoined(nd, id)?.number ?? "")?.[1] : undefined);
    if (own) return own;
  }
  return null;
}

type Xy = [number, number];
const dist = (a: Xy, b: Xy) => Math.hypot(a[0] - b[0], a[1] - b[1]);
type Part = { ll: LonLat[]; xy: Xy[] };

function joined(parts: Part[]): Part[] {
  const out = [...parts];
  const rev = (p: Part): Part => ({ ll: [...p.ll].reverse(), xy: [...p.xy].reverse() });
  const add = (a: Part, b: Part): Part => ({ ll: [...a.ll, ...b.ll.slice(1)], xy: [...a.xy, ...b.xy.slice(1)] });
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const [a, b] = [out[i], out[j]];
      const ends = [a.xy[0], a.xy[a.xy.length - 1], b.xy[0], b.xy[b.xy.length - 1]];
      const both =
        dist(ends[1], ends[2]) <= JOIN_M ? add(a, b)
        : dist(ends[1], ends[3]) <= JOIN_M ? add(a, rev(b))
        : dist(ends[0], ends[3]) <= JOIN_M ? add(b, a)
        : dist(ends[0], ends[2]) <= JOIN_M ? add(rev(b), a)
        : null;
      if (!both) continue;
      out[i] = both;
      out.splice(j, 1);
      j = i; // the longer line may now meet a part already passed
    }
  }
  return out;
}

function measure(xy: Xy[]): { length: number; near: number; centre: number } {
  let length = 0;
  let near = Infinity;
  for (let i = 1; i < xy.length; i++) {
    const [a, b] = [xy[i - 1], xy[i]];
    const L = dist(a, b);
    const t = L > 0 ? Math.max(0, Math.min(1, -(a[0] * (b[0] - a[0]) + a[1] * (b[1] - a[1])) / (L * L))) : 0;
    near = Math.min(near, Math.hypot(a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])));
    length += L;
  }
  let left = length / 2;
  let mid = xy[0];
  for (let i = 1; i < xy.length; i++) {
    const L = dist(xy[i - 1], xy[i]);
    if (L >= left && L > 0) {
      const f = left / L;
      mid = [xy[i - 1][0] + f * (xy[i][0] - xy[i - 1][0]), xy[i - 1][1] + f * (xy[i][1] - xy[i - 1][1])];
      break;
    }
    left -= L;
  }
  return { length, near, centre: Math.hypot(mid[0], mid[1]) };
}

export type DwrLine = { ok: true; id: string; coords: LonLat[]; lengthM: number } | { ok: false; id: string | null; reason: string };

/** The dam's DWR line, or why there is none to use. Distances are in metres around the record's own point. */
export function dwrLineOf(dam: Pick<DamRecord, "nid" | "nidId" | "lat" | "lon">, nd: NdData | null, data: NdDamLines): DwrLine {
  const id = dwrStructureId(dam, nd);
  if (!id) return { ok: false, id: null, reason: "This dam has no DWR number, so it has no DWR dam line." };
  const parts = data.lines[id];
  if (!parts) return { ok: false, id, reason: `DWR has no dam line for DWR-${id}.` };
  const { lat, lon } = dam;
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return { ok: false, id, reason: "The record has no latitude and longitude to check the DWR dam line against." };
  const kx = 111320 * Math.cos((lat * Math.PI) / 180);
  const project = (p: LonLat): Xy => [(p[0] - lon) * kx, (p[1] - lat) * 111132];
  const rows = joined(parts.map(decodeLine).map((ll) => ({ ll, xy: ll.map(project) })))
    .map((p) => ({ p, ...measure(p.xy) }))
    .sort((a, b) => a.near - b.near || b.length - a.length);
  const fits = rows.find((r) => r.length >= MIN_LEN_M && r.near <= NEAR_M && r.centre <= CENTRE_M);
  if (fits) return { ok: true, id, coords: fits.p.ll, lengthM: fits.length };
  const r = rows[0];
  const why =
    r.length < MIN_LEN_M ? "is too short to be a dam"
    : r.near > NEAR_M ? `is ${Math.round(r.near).toLocaleString("en-US")} m from the record's point (more than ${NEAR_M} m)`
    : `has its centre ${Math.round(r.centre).toLocaleString("en-US")} m from the record's point (more than ${CENTRE_M.toLocaleString("en-US")} m)`;
  return { ok: false, id, reason: `The DWR dam line of DWR-${id} ${why}, so it is not offered. Check the location, or draw the line.` };
}

/** Whether the record's dam line is this DWR line, vertex for vertex (a line moved on the map is a drawn one). */
export function isDwrLine(geometry: DamRecord["geometry"], line: DwrLine | null): boolean {
  const c = geometry?.damLine?.geometry?.type === "LineString" ? (geometry.damLine.geometry.coordinates as number[][]) : null;
  return Boolean(line?.ok && c && c.length === line.coords.length && c.every((p, i) => Math.abs(p[0] - line.coords[i][0]) < 2e-6 && Math.abs(p[1] - line.coords[i][1]) < 2e-6));
}

/** The record's geometry with the DWR line as its dam line; the points and the downstream area stay. */
export function withDwrLine(geometry: DamRecord["geometry"], line: Extract<DwrLine, { ok: true }>): NonNullable<DamRecord["geometry"]> {
  return { ...geometry, damLine: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line.coords } } };
}
