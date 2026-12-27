/**
 * New study (Boann complete-program review, 2026-12-07, "Making it usable by novices"; PierreD's answers the same day:
 * Desk wizard and a separate Boann app, users = ND staff and consultants AND the public / other states, so the guard
 * rails are strict). A novice answers plain questions (what are you modelling, which dam, how sure must it be) and the
 * desk picks the engine, solver and grid for them. Pure parts only; the view is src/components/crest/NewStudy.tsx.
 *
 * - Study types: sunny-day dam break, PMF dam break, design storm, river flood. Only the two dam breaks run from the
 *   desk today; the other two are listed so the choice is visible and say plainly why they cannot run yet.
 * - The accuracy dial: Screen = Boann ACC on 10 m cells, Everyday = Boann ACC on 4 m, Final = Boann FV1
 *   (shock-capturing) on 4 m, 2 m where it fits. The same presets as `boann init --preset` (DWR_Plugins PR #658) and the
 *   desk's recommended settings (damit-desk PR #43: ND 4 m everyday, FV1 counts as Final). Solver names stay under
 *   Advanced in the run panel.
 * - Study checks: the pre-run checks that stop a bad setup (a "Study" row in the run panel's readiness list, so Run is
 *   disabled while one is red), each with the fix it offers.
 */
import { distanceM } from "./dam-search.ts";
import { locationProblem } from "./guided.ts";
import type { FreshSettings } from "./refill.ts";
import { aoiPastDem, demEstimate, LARGE_DEM_CELLS, type DemCheck, type Fix, type ReadyRow, type RowLine, type RunFields, type Tone } from "./run-setup.ts";
import { channelText, rainDepth } from "./study-inputs.ts";
import type { Analysis, DamRecord, FailureMode } from "./types.ts";

// ---- study types -----------------------------------------------------------------------------------------------

export type StudyType = "sunny" | "pmf" | "storm" | "river";
export const STUDY_TYPES: readonly StudyType[] = ["sunny", "pmf", "storm", "river"];

export type StudyTemplate = {
  type: StudyType;
  label: string;
  /** One plain sentence under the label. */
  plain: string;
  /** The failure mode the template sets on the record (dam breaks only). */
  failureMode?: FailureMode;
  /** null when the desk can run it; else why not, in words. */
  notYet: string | null;
};

export const STUDY_TEMPLATES: Record<StudyType, StudyTemplate> = {
  sunny: {
    type: "sunny",
    label: "Dam break, sunny day",
    plain: "The dam fails on a normal day with the reservoir full (piping through the embankment). The usual hazard-classification run.",
    failureMode: "piping",
    notYet: null,
  },
  pmf: {
    type: "pmf",
    label: "Dam break, flood (PMF)",
    plain: "The dam is overtopped and fails during the largest flood. For spillway and emergency action plan studies.",
    failureMode: "overtopping",
    notYet: null,
  },
  storm: {
    type: "storm",
    label: "Design storm (rain on the grid)",
    plain: "An Atlas 14 storm at the dam falls on the whole DEM, less what soaks in (curve number), and runs off over the terrain. Boann runs it directly.",
    notYet: null,
  },
  river: {
    type: "river",
    label: "River flood (inflow hydrograph)",
    plain: "A flood hydrograph (peak flow, time to peak) leaves the dam with no breach and flows down the valley. Boann runs it directly.",
    notYet: null,
  },
};

export const isStudyType = (v: unknown): v is StudyType => STUDY_TYPES.includes(v as StudyType);

// ---- the accuracy dial -----------------------------------------------------------------------------------------

export type Accuracy = "screen" | "everyday" | "final";
export const ACCURACIES: readonly Accuracy[] = ["screen", "everyday", "final"];
export const isAccuracy = (v: unknown): v is Accuracy => ACCURACIES.includes(v as Accuracy);

export type AccuracyPreset = {
  accuracy: Accuracy;
  label: string;
  plain: string;
  /** Under Advanced: what it runs. */
  detail: string;
  model: "boann";
  /** flood-engines.ts BOANN_SOLVERS value. */
  solver: "fast" | "shock";
  cellM: number;
  purpose: RunFields["purpose"];
};

export const ACCURACY_PRESETS: Record<Accuracy, AccuracyPreset> = {
  screen: {
    accuracy: "screen",
    label: "Screen",
    plain: "Quick look: is anyone downstream at all? Minutes.",
    detail: "Boann ACC (local inertial) on 10 m cells",
    model: "boann",
    solver: "fast",
    cellM: 10,
    purpose: "screening",
  },
  everyday: {
    accuracy: "everyday",
    label: "Everyday",
    plain: "The normal run for a hazard class. Finer cells, still fast.",
    detail: "Boann ACC (local inertial) on 4 m cells",
    model: "boann",
    solver: "fast",
    cellM: 4,
    purpose: "screening",
  },
  final: {
    accuracy: "final",
    label: "Final",
    plain: "For an emergency action plan or a contested class. Full shallow-water physics; slower.",
    detail: "Boann FV1 (shock-capturing, full shallow water) on 4 m cells; 2 m where it fits",
    model: "boann",
    solver: "shock",
    cellM: 4,
    purpose: "final",
  },
};

/** The run fields and cell size a dial position sets (the Purpose goes with it: Final checks datum and units). */
export function accuracyPatch(a: Accuracy): { fields: Partial<RunFields>; cellM: number } {
  const p = ACCURACY_PRESETS[a];
  return { fields: { model: p.model, boannSolver: p.solver, purpose: p.purpose, migratedFrom: undefined }, cellM: p.cellM };
}

/**
 * Which dial position the run panel's settings match, or "custom" when an Advanced choice moved off every preset. A
 * blank cell size is the Runner's own default (4 m ND, 10 m DamIT: flood-engines.ts defaultCellM), passed in as
 * `defaultCell`. Final at 2 m is still Final (the doc's "2 m where it fits").
 */
export function accuracyOf(f: Pick<RunFields, "model" | "boannSolver" | "purpose">, cellM: number | undefined, defaultCell: number): Accuracy | "custom" {
  const cell = cellM != null && cellM > 0 ? cellM : defaultCell;
  if (f.model !== "boann") return "custom";
  if (f.boannSolver === "shock" && f.purpose === "final" && (cell === 4 || cell === 2)) return "final";
  if (f.boannSolver === "fast" && f.purpose === "screening") {
    if (cell === 10) return "screen";
    if (cell === 4) return "everyday";
  }
  return "custom";
}

/**
 * What a record filled with another dam goes back to (refill.ts otherDamReset), as the pickers hand it over: the
 * starting pool and Manning's n of `blank`, a new record with the shared defaults applied, and on a record with a
 * study the cell size of the study's own dial position. A study with no dial position this desk knows (only a record
 * kept in the browser can hold one; a desk file's is read by parseStudy) gives none, and the cell size stays.
 */
export function refillDefaults(blank: Pick<DamRecord, "startPool" | "roughness">, current: Pick<DamRecord, "study">): FreshSettings {
  const cellM = current.study ? ACCURACY_PRESETS[current.study.accuracy]?.cellM : undefined;
  return { startPool: blank.startPool, roughness: blank.roughness, ...(cellM != null ? { studyCellM: cellM } : {}) };
}

// ---- the study on the record -----------------------------------------------------------------------------------

/** What the wizard writes on the record (DamRecord.study). */
export type StudyChoice = { type: StudyType; accuracy: Accuracy; createdUtc?: string; storm?: StormChoice; river?: RiverChoice };

// ---- the river flood -------------------------------------------------------------------------------------------

/** A river study's inflow hydrograph at the dam (desktop/damit_desktop/storm.py run_river). */
export type RiverChoice = {
  /** Peak flow above base flow, cfs; 0 = not set yet (a red check). */
  peakCfs: number;
  /** Hours from the start to the peak. */
  tpHr: number;
  /** Steady flow under the flood, cfs. */
  baseCfs: number;
  /** Where the peak came from, e.g. "USGS StreamStats 100-year (1% AEP)"; absent = entered. */
  peakSource?: string;
};
export const DEFAULT_RIVER: RiverChoice = { peakCfs: 0, tpHr: 6, baseCfs: 0 };
/** The hydrograph's shape exponent (storm.py RIVER_SHAPE_M: the gamma form of the NRCS unit hydrograph). */
export const RIVER_SHAPE_M = 3.7;

export function parseRiver(v: unknown): RiverChoice | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const num = (x: unknown, lo: number, hi: number, d: number) => (typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi ? x : d);
  const out: RiverChoice = { peakCfs: num(o.peakCfs, 0, 5e7, 0), tpHr: num(o.tpHr, 0.1, 240, DEFAULT_RIVER.tpHr), baseCfs: num(o.baseCfs, 0, 5e7, 0) };
  if (typeof o.peakSource === "string" && o.peakSource.trim()) out.peakSource = o.peakSource.slice(0, 200);
  return out;
}

/** The hydrograph's length (to 1 % of the peak) and flood volume above base flow, ac-ft (storm.py river_hydrograph). */
export function riverShape(r: RiverChoice): { hours: number; volumeAcFt: number } {
  const m = RIVER_SHAPE_M;
  const dt = r.tpHr / 12;
  let k = 0;
  let v = 0;
  let prev = 0;
  for (;;) {
    const x = (k * dt) / r.tpHr;
    const f = x > 0 ? (x * Math.exp(1 - x)) ** m : 0;
    if (k > 0) v += ((prev + f) / 2) * r.peakCfs * dt * 3600;
    prev = f;
    if (x > 1 && f < 0.01) break;
    k += 1;
  }
  v += (prev / 2) * r.peakCfs * dt * 3600;
  return { hours: (k + 1) * dt, volumeAcFt: v / 43560 };
}

/** The flood in one line: "Peak 5,000 cfs at 6 h (base 100 cfs), 32 h long, 3,300 ac-ft". */
export function riverText(r: RiverChoice): string {
  if (!(r.peakCfs > 0)) return "Peak flow not set yet";
  const s = riverShape(r);
  return `Peak ${fmt(r.peakCfs + r.baseCfs)} cfs at ${fmt(r.tpHr, r.tpHr % 1 ? 1 : 0)} h${r.baseCfs > 0 ? ` (base ${fmt(r.baseCfs)} cfs)` : ""}, ${fmt(s.hours, 0)} h long, ${fmt(s.volumeAcFt)} ac-ft above base`;
}

// ---- the design storm ------------------------------------------------------------------------------------------

/** A storm study's storm and losses (desktop/damit_desktop/storm.py builds and runs the Boann case from them). */
export type StormChoice = {
  /** An Atlas 14 duration label (storm.py STORM_DURATIONS). */
  duration: StormDuration;
  /** Recurrence interval, years. */
  ari: number;
  /** "scs": curve number (from land cover and the soil group, else `cn`); "none": all rain runs off. */
  losses: "scs" | "none";
  /** Hydrologic soil group for the whole area. */
  hsg: "A" | "B" | "C" | "D";
  /** The one curve number where there is no land cover. */
  cn: number;
};
export const STORM_DURATIONS = ["6-hr", "12-hr", "24-hr", "2-day", "3-day"] as const;
export type StormDuration = (typeof STORM_DURATIONS)[number];
export const STORM_ARI = [10, 25, 50, 100, 200, 500, 1000] as const;
export const STORM_DURATION_WORDS: Record<StormDuration, string> = { "6-hr": "6 hours", "12-hr": "12 hours", "24-hr": "24 hours", "2-day": "2 days", "3-day": "3 days" };
export const HSG_WORDS: Record<StormChoice["hsg"], string> = {
  A: "A: sand, gravel; soaks in fast",
  B: "B: silt loam, loam",
  C: "C: sandy clay loam; slow",
  D: "D: clay, high water table; very slow",
};
export const DEFAULT_STORM: StormChoice = { duration: "24-hr", ari: 100, losses: "scs", hsg: "C", cn: 80 };

export function parseStorm(v: unknown): StormChoice | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const duration = (STORM_DURATIONS as readonly string[]).includes(o.duration as string) ? (o.duration as StormDuration) : DEFAULT_STORM.duration;
  const ari = (STORM_ARI as readonly number[]).includes(o.ari as number) ? (o.ari as number) : DEFAULT_STORM.ari;
  const losses = o.losses === "none" ? "none" : "scs";
  const hsg = (["A", "B", "C", "D"] as const).find((h) => h === o.hsg) ?? DEFAULT_STORM.hsg;
  const cn = typeof o.cn === "number" && o.cn >= 30 && o.cn <= 100 ? o.cn : DEFAULT_STORM.cn;
  return { duration, ari, losses, hsg, cn };
}

/** The storm in one line: "100-year, 24-hour storm: 4.80 in (NOAA Atlas 14); curve-number losses, soil group C". */
export function stormText(st: StormChoice, rainfall: DamRecord["rainfall"]): string {
  const depth = rainfall ? rainDepth(rainfall, st.duration, st.ari) : null;
  const head = `${st.ari}-year, ${st.duration.replace("-hr", "-hour")} storm`;
  const rain = depth != null ? `${depth.toFixed(2)} in (${rainfall!.source.split(" (")[0]})` : "depth not loaded yet";
  const loss = st.losses === "none" ? "no losses (all rain runs off)" : `curve-number losses, soil group ${st.hsg}`;
  return `${head}: ${rain}; ${loss}`;
}

/** Square miles of a lon/lat box (spherical, good to a fraction of a percent at a county's size). */
export function boxAreaMi2(box: readonly number[] | null | undefined): number | null {
  if (!box || box.length !== 4) return null;
  const [w, s, e, n] = box;
  if (!(e > w && n > s)) return null;
  const R = 3958.8;
  const rad = Math.PI / 180;
  return R * R * (e - w) * rad * Math.abs(Math.sin(n * rad) - Math.sin(s * rad));
}

/** A saved study read back (desk files, old browsers): unknown values dropped. */
export function parseStudy(v: unknown): StudyChoice | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (!isStudyType(o.type) || !isAccuracy(o.accuracy)) return undefined;
  const out: StudyChoice = { type: o.type, accuracy: o.accuracy };
  if (typeof o.createdUtc === "string" && o.createdUtc.length <= 40) out.createdUtc = o.createdUtc;
  if (o.type === "storm") out.storm = parseStorm(o.storm) ?? { ...DEFAULT_STORM };
  if (o.type === "river") out.river = parseRiver(o.river) ?? { ...DEFAULT_RIVER };
  return out;
}

/** The record patch "Create study" applies: the study, the template's failure mode and the dial's cell size. */
export function studyRecordPatch(dam: DamRecord, s: StudyChoice): Partial<DamRecord> {
  const t = STUDY_TEMPLATES[s.type];
  const study: StudyChoice = { ...s };
  if (s.type === "storm") study.storm = { ...(s.storm ?? DEFAULT_STORM) };
  else delete study.storm;
  if (s.type === "river") study.river = { ...(s.river ?? DEFAULT_RIVER) };
  else delete study.river;
  const patch: Partial<DamRecord> = { study, lisflood: { ...dam.lisflood, cellSizeM: ACCURACY_PRESETS[s.accuracy].cellM } };
  if (t.failureMode) patch.failureMode = t.failureMode;
  return patch;
}

// ---- pre-run checks ----------------------------------------------------------------------------------------------

export type StudyCheck = { id: string; tone: Tone; text: string; fixes: Fix[] };

/** Metres from a point to a GeoJSON LineString's coordinates (lon/lat), or null without a usable line. */
export function distanceToLineM(lat: number, lon: number, coords: unknown): number | null {
  if (!Array.isArray(coords)) return null;
  const pts = coords.filter((c): c is number[] => Array.isArray(c) && typeof c[0] === "number" && typeof c[1] === "number");
  if (!pts.length) return null;
  if (pts.length === 1) return distanceM(lat, lon, pts[0][1], pts[0][0]);
  // Local flat metres around the point (dams are short; the error is far below the 150 m limit).
  const kx = 111_320 * Math.cos((lat * Math.PI) / 180);
  const ky = 110_574;
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const ax = (pts[i - 1][0] - lon) * kx;
    const ay = (pts[i - 1][1] - lat) * ky;
    const bx = (pts[i][0] - lon) * kx;
    const by = (pts[i][1] - lat) * ky;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/** How far the dam point may sit from the drawn dam line before the study stops (an embankment is rarely wider). */
export const DAM_POINT_OFF_LINE_M = 150;
const FT_M = 0.3048;
const fmt = (n: number, d = 0) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

/**
 * The study's pre-run checks, worst first. Red stops Run (the run panel's Study row). They add to the run panel's
 * own rows (Dam, Terrain, Model: datum, DEM units, engine), which still apply.
 */
export function studyChecks(o: {
  dam: DamRecord;
  study: StudyChoice;
  analysis: Pick<Analysis, "breach"> | null;
  cellM: number;
  demCheck: DemCheck | null;
  aoi: readonly number[] | null;
}): StudyCheck[] {
  const { dam, study } = o;
  const out: StudyCheck[] = [];
  const t = STUDY_TEMPLATES[study.type];
  const final = study.accuracy === "final";
  if (t.notYet) out.push({ id: "type", tone: "red", text: t.notYet, fixes: [] });

  const loc = locationProblem(dam);
  if (loc) out.push({ id: "location", tone: "red", text: loc, fixes: [{ label: "Fix: location", action: { kind: "focus", step: "record", target: '[data-fix="lat"]' } }] });

  const line = dam.geometry?.damLine?.geometry;
  if (!loc && line?.type === "LineString") {
    const d = distanceToLineM(dam.lat!, dam.lon!, line.coordinates);
    if (d != null && d > DAM_POINT_OFF_LINE_M)
      out.push({
        id: "dam-point",
        tone: "red",
        text: `The dam point is ${fmt(d)} m from the drawn dam line: it should sit on the embankment. Move the point or redraw the line.`,
        fixes: [{ label: "Fix: dam point", action: { kind: "focus", step: "flood", target: '[data-fix="map"]' } }],
      });
  }

  const c = o.demCheck;
  if (c?.ok && !c.crs)
    out.push({
      id: "crs",
      tone: "red",
      text: "The DEM has no coordinate system, so the flood cannot be placed on the map. Use a DEM with a stated CRS.",
      fixes: [{ label: "Change…", action: { kind: "change-terrain" } }, { label: "Download DEM…", action: { kind: "download-dem" } }],
    });
  if (c?.ok && aoiPastDem(o.aoi, c.extent_lonlat))
    out.push({
      id: "edge",
      tone: "red",
      text: "The downstream area runs past the DEM: the flood would be cut off at its edge. Download a DEM that covers it.",
      fixes: [{ label: "Download DEM…", action: { kind: "download-dem" } }],
    });

  if (study.type === "storm" || study.type === "river") {
    out.push(...(study.type === "storm" ? stormChecks(o) : riverChecks(o)), ...channelChecks(o));
    const rank: Record<Tone, number> = { red: 0, amber: 1, green: 2 };
    return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
  }

  // The breach must span at least one cell, or the model cannot carry the breach flow (the cell is wider than the gap).
  const bw = o.analysis?.breach?.bottomWidthFt;
  if (bw != null && Number.isFinite(bw) && bw > 0 && o.cellM > bw * FT_M) {
    const bwM = bw * FT_M;
    const finer = o.cellM > 4 && bwM >= 4 ? 4 : 2;
    const fixes: Fix[] = [];
    if (finer < o.cellM) fixes.push({ label: `Use ${finer} m cells`, action: { kind: "cell", cellM: finer } });
    out.push({
      id: "breach-cells",
      tone: final ? "red" : "amber",
      text: `${fmt(o.cellM)} m cells are wider than the breach (${fmt(bw)} ft = ${fmt(bwM, 1)} m at the bottom): the breach flow is smeared over a wider gap.${final ? " A final study needs the breach at least one cell wide." : ""}`,
      fixes,
    });
  }

  // Only for a drawn downstream area: without one the Runner sizes the domain itself (it grows it until the flood fits).
  if (o.aoi && dam.lat != null && dam.lon != null && !loc) {
    const est = demEstimate({ area: { kind: "auto" }, cellM: o.cellM, lat: dam.lat, lon: dam.lon, aoi: o.aoi });
    if (est.cells > LARGE_DEM_CELLS)
      out.push({
        id: "size",
        tone: "amber",
        text: `About ${fmt(est.cells / 1e6)} million cells at ${fmt(o.cellM)} m over ${est.areaText}: a long run. Screen first, or draw a smaller downstream area.`,
        fixes: study.accuracy === "screen" ? [] : [{ label: "Use Screen", action: { kind: "accuracy", accuracy: "screen" } }],
      });
  }

  if (t.failureMode && dam.failureMode !== t.failureMode)
    out.push({
      id: "failure-mode",
      tone: "amber",
      text: `A "${t.label}" study normally uses ${t.failureMode} failure; this record says ${dam.failureMode}.`,
      fixes: [{ label: "Fix: failure mode", action: { kind: "focus", step: "breach", target: '[data-fix="failureMode"]' } }],
    });

  out.push(...channelChecks(o));

  const rank: Record<Tone, number> = { red: 0, amber: 1, green: 2 };
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
}

/** Checks from the mapped streams and road crossings (study.ts crossings; fetched on a button, so silent until then):
 *  the grid cell against the main channel's width, and the road crossings a culvert must be confirmed at. */
function channelChecks(o: Parameters<typeof studyChecks>[0]): StudyCheck[] {
  const x = o.dam.crossings;
  if (!x) return [];
  const out: StudyCheck[] = [];
  const w = x.channelWidthFt;
  if (w != null && w > 0 && o.cellM > 0.5 * w * FT_M) {
    const finer = o.cellM > 4 ? 4 : 2;
    out.push({
      id: "channel-width",
      tone: "amber",
      text: `The main channel (${channelText(x)}) is about ${fmt(w, 0)} ft = ${fmt(w * FT_M, 1)} m wide; at ${fmt(o.cellM)} m cells it spans fewer than two cells, so the flood spreads wide instead of staying in-channel. Use finer cells for an in-channel run.`,
      fixes: finer < o.cellM ? [{ label: `Use ${finer} m cells`, action: { kind: "cell", cellM: finer } }] : [],
    });
  }
  if (x.crossings.length) {
    const near = x.crossings
      .slice(0, 3)
      .map((c) => `${c.road ?? "a road"}${c.stream ? ` over ${c.stream}` : ""}`)
      .join(", ");
    out.push({
      id: "road-crossings",
      tone: "amber",
      text: `${x.crossings.length} road crossing${x.crossings.length === 1 ? "" : "s"} over a mapped stream in the area (${near}${x.crossings.length > 3 ? ", …" : ""}). The model treats each road as a solid fill unless a culvert or bridge is cut there, so the flood can pond behind it. Confirm the crossings, or add culverts where the road holds water back.`,
      fixes: [],
    });
  }
  return out;
}

/** A storm study's own checks: terrain on this computer, Atlas 14 at the dam, the grid against the drainage area. */
function stormChecks(o: Parameters<typeof studyChecks>[0]): StudyCheck[] {
  const { dam } = o;
  const out: StudyCheck[] = [];
  const st = o.study.storm ?? DEFAULT_STORM;
  const c = o.demCheck;
  if (!c?.ok)
    out.push({
      id: "storm-dem",
      tone: "red",
      text: "A storm study runs on a DEM on this computer, and rain falls on all of it. Download one for the area, or choose one.",
      fixes: [{ label: "Download DEM…", action: { kind: "download-dem" } }, { label: "Change…", action: { kind: "change-terrain" } }],
    });
  if (!dam.rainfall)
    out.push({ id: "storm-rain", tone: "red", text: "No Atlas 14 rainfall at the dam yet: open Inputs (the desk loads it), or check the dam's location.", fixes: [] });
  else if (!dam.rainfall.ari.includes(st.ari) || !dam.rainfall.durations.includes(st.duration))
    out.push({ id: "storm-rain", tone: "red", text: `The rainfall table has no ${st.ari}-year ${st.duration} depth.`, fixes: [] });
  const area = boxAreaMi2(c?.ok ? c.extent_lonlat : null);
  const da = dam.drainageMi2;
  if (area != null && da != null && Number.isFinite(da) && da > area)
    out.push({
      id: "storm-drainage",
      tone: "amber",
      text: `Rain falls only on the DEM (about ${fmt(area, 1)} mi²), but ${fmt(da, 1)} mi² drains to the dam: water from upstream of the DEM is not in the run. Download a DEM over the whole drainage area, or read the result as local runoff only.`,
      fixes: [{ label: "Download DEM…", action: { kind: "download-dem" } }],
    });
  if (st.losses === "none")
    out.push({ id: "storm-losses", tone: "amber", text: "No losses: every drop runs off. That overstates the flood except on frozen or paved ground.", fixes: [] });
  else if (!dam.landcover?.path)
    out.push({ id: "storm-landcover", tone: "amber", text: `No land cover downloaded, so one curve number (${st.cn}) is used everywhere. Download the land cover in Inputs for curve numbers by cover and soil.`, fixes: [] });
  return out;
}

/** A river study's own checks: terrain on this computer and a peak flow. */
function riverChecks(o: Parameters<typeof studyChecks>[0]): StudyCheck[] {
  const out: StudyCheck[] = [];
  const r = o.study.river ?? DEFAULT_RIVER;
  if (!o.demCheck?.ok)
    out.push({
      id: "river-dem",
      tone: "red",
      text: "A river study runs on a DEM on this computer that covers the dam and the valley below it. Download one for the area, or choose one.",
      fixes: [{ label: "Download DEM…", action: { kind: "download-dem" } }, { label: "Change…", action: { kind: "change-terrain" } }],
    });
  if (!(r.peakCfs > 0))
    out.push({
      id: "river-peak",
      tone: "red",
      text: "Enter the flood's peak flow (cfs): for example the spillway design flow, or a StreamStats peak at the dam.",
      fixes: [],
    });
  return out;
}

/** The run panel's Study row: red while any check is red, the study and dial position in words when all pass. */
export function studyRow(o: Parameters<typeof studyChecks>[0]): ReadyRow {
  const checks = studyChecks(o);
  const t = STUDY_TEMPLATES[o.study.type];
  const p = ACCURACY_PRESETS[o.study.accuracy];
  const label = "Study";
  const name = `${t.label} · ${p.label}`;
  if (!checks.length) return { key: "study", label, tone: "green", text: `${name}: pre-run checks passed`, lines: [], fixes: [] };
  const first = checks[0];
  const lines: RowLine[] = checks.slice(1).map((c) => ({ tone: c.tone, text: c.text }));
  const fixes = checks.flatMap((c) => c.fixes);
  return { key: "study", label, tone: first.tone, text: `${name}: ${first.text}`, lines, fixes };
}

// ---- "click the dam" -------------------------------------------------------------------------------------------

/** How far from a map click an inventory dam is still offered as "this dam" (a click near the embankment). */
export const CLICK_PICK_M = 1500;

/** The inventory dam nearest a map click, within `maxM`, with its distance; null when none is that close. */
export function nearestDam<T extends { lat: number | null; lon: number | null }>(dams: readonly T[], lat: number, lon: number, maxM = CLICK_PICK_M): { dam: T; distanceM: number } | null {
  let best: { dam: T; distanceM: number } | null = null;
  for (const d of dams) {
    if (d.lat == null || d.lon == null) continue;
    // Cheap reject before the haversine: 0.05 deg is over 3.5 km at North Dakota's latitude.
    if (Math.abs(d.lat - lat) > 0.05 || Math.abs(d.lon - lon) > 0.1) continue;
    const m = distanceM(lat, lon, d.lat, d.lon);
    if (m <= maxM && (!best || m < best.distanceM)) best = { dam: d, distanceM: m };
  }
  return best;
}

/** The dams inside a lon/lat box [west, south, east, north], at most `max` (for the click map's markers). */
export function damsInView<T extends { lat: number | null; lon: number | null }>(dams: readonly T[], box: readonly [number, number, number, number], max = 400): T[] {
  const [w, s, e, n] = box;
  const out: T[] = [];
  for (const d of dams) {
    if (d.lat == null || d.lon == null) continue;
    if (d.lon >= w && d.lon <= e && d.lat >= s && d.lat <= n) {
      out.push(d);
      if (out.length >= max) break;
    }
  }
  return out;
}

// ---- wizard steps ----------------------------------------------------------------------------------------------

export type WizardStep = "type" | "dam" | "accuracy" | "inputs" | "checks";
export const WIZARD_STEPS: readonly { key: WizardStep; label: string }[] = [
  { key: "type", label: "What" },
  { key: "dam", label: "Which dam" },
  { key: "accuracy", label: "How sure" },
  { key: "inputs", label: "Inputs" },
  { key: "checks", label: "Checks" },
];

/** Fields a key typed into belongs to (an input that takes text, a textarea, a select), not to the dialog around them. */
const TEXT_INPUT_NOT = new Set(["radio", "checkbox", "button", "submit", "reset", "range", "color", "file", "image"]);

function typedInField(target: unknown): boolean {
  const el = target as { tagName?: unknown; type?: unknown } | null;
  const tag = typeof el?.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  return tag === "INPUT" && !TEXT_INPUT_NOT.has(typeof el?.type === "string" ? el.type.toLowerCase() : "text");
}

/**
 * Whether an Escape keydown that reached the New Study dialog cancels the wizard (and so removes the draft record).
 * Not when a control inside already took it (the dam pickers close their suggestion list on Escape; defaultPrevented
 * is the guard when the event still bubbles), and not when it was typed in a text field, where Escape belongs to the
 * field (audit #79: closing the dam search's list cancelled the wizard and deleted the draft).
 */
export function wizardEscapeCancels(e: { key: string; defaultPrevented?: boolean; target?: unknown }): boolean {
  return e.key === "Escape" && !e.defaultPrevented && !typedInField(e.target);
}

/** Why Next is not offered on a wizard step yet, or null. */
export function wizardNextBlocked(step: WizardStep, o: { type: StudyType | null; dam: Pick<DamRecord, "lat" | "lon"> | null }): string | null {
  if (step === "type") {
    if (!o.type) return "Pick what you are modelling";
    return STUDY_TEMPLATES[o.type].notYet;
  }
  if (step === "dam") return o.dam && !locationProblem(o.dam) ? null : "Pick a dam from the list or click it on the map";
  return null;
}
