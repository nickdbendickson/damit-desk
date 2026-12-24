/**
 * Layout for the downstream corridor diagram (charts.tsx ValleyMap): a plan strip scaled to the wet reach, plus one
 * row per receptor. Pure numbers so it can be tested without React.
 */
import type { Analysis, ReceptorKind } from "./types.ts";

type Flood = Analysis["flood"];
type FloodReceptor = Flood["receptors"][number];

/** Wet = flooded at 0.1 ft or more; dry = inside the reach and not wet; unscreened = past the reach or the downstream area. */
export type ReceptorStatus = "wet" | "dry" | "unscreened";

export const WET_FT = 0.1;

export type CorridorRow = {
  n: number;
  id: string;
  name: string;
  kind: ReceptorKind;
  kindLabel: string;
  status: ReceptorStatus;
  statusLabel: string;
  /** "4.2 ft deep", "Dry", "Past the 20.0 km reach", … */
  detail: string;
  distanceKm: number;
  /** Bar length, 0..1 of the frame (1 for receptors past it). */
  barFrac: number;
  arrival: string;
  /** Plan view position, frame km along and -1..1 across (fraction of the plot half-height). Null = not drawn. */
  plan: { km: number; across: number } | null;
};

export type CorridorLayout = {
  /** Distance the plan view and bars run to (km). */
  frameKm: number;
  tickStepKm: number;
  ticks: number[];
  /** Farthest station at 0.1 ft or more (km); 0 when nothing is wet. */
  wetEndKm: number;
  /** Still 0.1 ft deep at the last computed station: the flood runs on past the desk reach. */
  wetAtReachEnd: boolean;
  reachKm: number;
  stations: { km: number; halfM: number; depthFt: number }[];
  maxHalfM: number;
  rows: CorridorRow[];
  summary: {
    reach: string;
    wet: string;
    firstArrival: string;
    deepest: string;
  };
};

const KIND_LABEL: Record<ReceptorKind, string> = {
  house: "House",
  mobile: "Mobile home",
  barn: "Barn or shed",
  road: "Road crossing",
};

const STATUS_LABEL: Record<ReceptorStatus, string> = {
  wet: "Wet",
  dry: "Dry",
  unscreened: "Not screened",
};

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100];

/** Tick step giving at most ~10 intervals over km. */
export function tickStep(km: number): number {
  for (const s of STEPS) if (km / s <= 10) return s;
  return STEPS[STEPS.length - 1];
}

export function formatArrival(hr: number | null | undefined): string {
  if (hr == null || !Number.isFinite(hr)) return "—";
  const min = hr * 60;
  if (min < 1) return "< 1 min";
  if (min < 90) return `${Math.round(min)} min`;
  return `${hr.toFixed(1)} h`;
}

export function receptorStatus(r: Pick<FloodReceptor, "unresolved" | "flooded">): ReceptorStatus {
  if (r.unresolved) return "unscreened";
  return r.flooded ? "wet" : "dry";
}

function km1(v: number) {
  return v.toFixed(1);
}

export function corridorLayout(flood: Flood): CorridorLayout {
  const reachKm = Math.max(flood.lengthM / 1000, 0);
  const stations = [...flood.stations]
    .map((s) => ({
      km: Number.isFinite(s.xKm) ? s.xKm : s.s * reachKm,
      halfM: s.halfM,
      depthFt: s.depthFt,
    }))
    .sort((a, b) => a.km - b.km);
  const wet = stations.filter((s) => s.depthFt >= WET_FT);
  const wetEndKm = wet.length ? wet[wet.length - 1].km : 0;
  const last = stations[stations.length - 1];
  // A reach ended by the 0.1 ft wet limit stops where the water does; a user or drawn-area reach that is still wet
  // at its last station cuts the flood short.
  const wetAtReachEnd = !!last && last.depthFt >= WET_FT && flood.reachSource !== "wet";

  const sorted = [...flood.receptors].sort(
    (a, b) => a.distanceKm - b.distanceKm || a.name.localeCompare(b.name),
  );
  const screened = sorted.filter((r) => !r.unresolved);
  const farReceptor = screened.reduce((m, r) => Math.max(m, r.distanceKm), 0);

  // Frame: the wet reach and every screened receptor, plus a margin, on a whole tick; never past the computed reach.
  const want = Math.max(wetEndKm, farReceptor) * 1.1;
  let frameKm = reachKm;
  if (want > 0 && reachKm > 0) {
    const step = tickStep(want);
    frameKm = Math.min(Math.ceil(want / step - 1e-9) * step, reachKm);
  }
  if (!(frameKm > 0)) frameKm = reachKm > 0 ? reachKm : 1;
  const tickStepKm = tickStep(frameKm);
  const ticks: number[] = [];
  for (let k = 0; k <= frameKm + 1e-9; k += tickStepKm) ticks.push(Number(k.toFixed(6)));

  const shown = stations.filter((s) => s.km <= frameKm + 1e-9);
  const maxHalfM = Math.max(...shown.map((s) => s.halfM), 1);
  const maxD = Math.max(flood.maxDepthFt, 0.2);
  const nearest = (km: number) => {
    let best = shown[0];
    for (const s of shown) if (Math.abs(s.km - km) < Math.abs(best.km - km)) best = s;
    return best;
  };
  /** Half-width of the drawn water band at km, as a fraction of the plot half-height (same rule as the drawing). */
  const waterFracAt = (km: number) => {
    if (!shown.length) return 0;
    const s = nearest(km);
    return s.depthFt >= WET_FT ? (s.halfM / maxHalfM) * Math.min(1, s.depthFt / maxD) : 0;
  };
  /**
   * Plan position across the valley: the seed's lateral position, then kept inside the drawn water band when the
   * receptor is wet and outside it when dry, so the schematic never shows a wet pin on dry ground or the reverse.
   */
  const acrossFor = (r: FloodReceptor, status: ReceptorStatus) => {
    let a = Math.max(-1, Math.min(1, (r.lateral * halfAt(r.distanceKm) * 0.72) / maxHalfM));
    const wf = waterFracAt(r.distanceKm);
    const sign = a < 0 ? -1 : 1;
    if (status === "wet" && Math.abs(a) > wf * 0.8) a = sign * wf * 0.8;
    if (status === "dry" && Math.abs(a) < wf + 0.14) a = sign * Math.min(1, wf + 0.14);
    return a;
  };
  const halfAt = (km: number) => {
    if (!shown.length) return maxHalfM;
    let best = shown[0];
    for (const s of shown) if (Math.abs(s.km - km) < Math.abs(best.km - km)) best = s;
    return best.halfM;
  };

  const rows: CorridorRow[] = sorted.map((r, i) => {
    const status = receptorStatus(r);
    let detail: string;
    if (status === "wet")
      detail = `${r.depthFt.toFixed(1)} ft ${r.kind === "road" ? "over the road" : "deep"}`;
    else if (status === "dry") detail = "Above the flood";
    else if (r.outsideAoi) detail = "Outside the downstream area";
    else detail = `Past the ${km1(reachKm)} km reach`;
    const inFrame = status !== "unscreened" && r.distanceKm <= frameKm + 1e-9;
    return {
      n: i + 1,
      id: r.id,
      name: r.name,
      kind: r.kind,
      kindLabel: KIND_LABEL[r.kind] ?? r.kind,
      status,
      statusLabel: STATUS_LABEL[status],
      detail,
      distanceKm: r.distanceKm,
      barFrac: Math.max(0, Math.min(1, r.distanceKm / frameKm)),
      arrival: status === "wet" ? formatArrival(r.arrivalHr) : "—",
      plan: inFrame
        ? {
            km: r.distanceKm,
            across: acrossFor(r, status),
          }
        : null,
    };
  });

  const wetRows = sorted.filter((r) => receptorStatus(r) === "wet");
  const arrivals = wetRows
    .map((r) => r.arrivalHr)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const deepest = wetRows.reduce((m, r) => Math.max(m, r.depthFt), 0);
  return {
    frameKm,
    tickStepKm,
    ticks,
    wetEndKm,
    wetAtReachEnd,
    reachKm,
    stations: shown,
    maxHalfM,
    rows,
    summary: {
      reach: wetEndKm > 0 ? `${wetAtReachEnd ? "≥ " : ""}${km1(wetEndKm)} km` : stations.length ? "Nothing wet" : "—",
      wet: `${wetRows.length} of ${screened.length}`,
      firstArrival: arrivals.length ? formatArrival(Math.min(...arrivals)) : "—",
      deepest: wetRows.length ? `${deepest.toFixed(1)} ft` : "—",
    },
  };
}
