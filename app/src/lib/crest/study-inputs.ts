/**
 * New study phase 2: the inputs the desk loads for a study (app/docs/new-study.md). Land cover (NLCD 2021 for the
 * study area, which the Runner turns into Manning's n with its own NLCD table) and NOAA Atlas 14 rainfall at the dam.
 * The server fetches them (desktop/damit_desktop/landcover.py, rainfall.py); this module keeps what the record holds,
 * reads it back from a .crest file, and words it for the wizard, the run panel and the study report.
 */

/** NLCD land cover for the study area. `use` on: the run sends it as land-cover roughness. */
export type StudyLandcover = {
  path: string;
  use: boolean;
  source: string;
  fetchedUtc?: string;
  cells?: number;
};

/** NOAA Atlas 14 depths at the dam (partial-duration series, inches): rows = durations, columns = ARI (years). */
export type StudyRainfall = {
  source: string;
  region?: string;
  volume?: string;
  version?: string;
  fetchedUtc?: string;
  url?: string;
  lat?: number;
  lon?: number;
  durations: string[];
  ari: number[];
  depthIn: number[][];
};

/** The durations and recurrence intervals the wizard and the report show (the full table stays on the record). */
export const RAIN_DURATIONS = ["60-min", "6-hr", "24-hr", "3-day"] as const;
export const RAIN_ARI = [10, 25, 50, 100, 500, 1000] as const;
const DURATION_WORDS: Record<string, string> = { "60-min": "1 hour", "6-hr": "6 hours", "24-hr": "24 hours", "3-day": "3 days" };

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max = 500) => (typeof v === "string" ? v.slice(0, max) : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export function parseLandcover(v: unknown): StudyLandcover | undefined {
  if (!isObj(v)) return undefined;
  const path = str(v.path, 2000);
  if (!path) return undefined;
  return {
    path,
    use: v.use === true,
    source: str(v.source) ?? "NLCD land cover",
    ...(str(v.fetchedUtc, 40) ? { fetchedUtc: str(v.fetchedUtc, 40) } : {}),
    ...(num(v.cells) !== undefined ? { cells: num(v.cells) } : {}),
  };
}

/** A rainfall table from the server or a file: kept only when its shape is whole (durations × ARI, all numbers). */
export function parseRainfall(v: unknown): StudyRainfall | undefined {
  if (!isObj(v)) return undefined;
  const durations = Array.isArray(v.durations) ? v.durations.filter((d): d is string => typeof d === "string").slice(0, 40) : [];
  const ari = Array.isArray(v.ari) ? v.ari.map((a) => Number(a)).filter((a) => Number.isFinite(a) && a > 0).slice(0, 20) : [];
  const rows = Array.isArray(v.depthIn) ? v.depthIn : [];
  if (!durations.length || !ari.length || rows.length !== durations.length) return undefined;
  const depthIn: number[][] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== ari.length) return undefined;
    const r = row.map((x) => Number(x));
    if (r.some((x) => !Number.isFinite(x) || x < 0)) return undefined;
    depthIn.push(r);
  }
  const lat = num(typeof v.lat === "string" ? Number(v.lat) : v.lat);
  const lon = num(typeof v.lon === "string" ? Number(v.lon) : v.lon);
  return {
    source: str(v.source) ?? "NOAA Atlas 14",
    ...(str(v.region, 80) ? { region: str(v.region, 80) } : {}),
    ...(str(v.volume, 10) ? { volume: str(v.volume, 10) } : {}),
    ...(str(v.version, 10) ? { version: str(v.version, 10) } : {}),
    ...(str(v.fetchedUtc, 40) ? { fetchedUtc: str(v.fetchedUtc, 40) } : {}),
    ...(str(v.url, 400) ? { url: str(v.url, 400) } : {}),
    ...(lat !== undefined ? { lat } : {}),
    ...(lon !== undefined ? { lon } : {}),
    durations,
    ari,
    depthIn,
  };
}

/** Depth (in) for a duration label and ARI, or null when the table has neither. */
export function rainDepth(r: StudyRainfall, duration: string, ari: number): number | null {
  const i = r.durations.indexOf(duration);
  const j = r.ari.indexOf(ari);
  return i < 0 || j < 0 ? null : (r.depthIn[i]?.[j] ?? null);
}

/** The shown rows: {label, depths in RAIN_ARI order (null where missing)}. */
export function rainRows(r: StudyRainfall): { duration: string; label: string; depths: (number | null)[] }[] {
  return RAIN_DURATIONS.filter((d) => r.durations.includes(d)).map((d) => ({
    duration: d,
    label: DURATION_WORDS[d] ?? d,
    depths: RAIN_ARI.map((a) => rainDepth(r, d, a)),
  }));
}

/** "Atlas 14 Volume 8 version 2, Midwestern States" from what the table says of itself. */
export function rainSourceText(r: StudyRainfall): string {
  const vol = r.volume ? ` Volume ${r.volume}${r.version ? ` version ${r.version}` : ""}` : "";
  return `NOAA Atlas 14${vol}${r.region ? `, ${r.region}` : ""}`;
}

/** The roughness the run will use, in words. */
export function roughnessText(lc: StudyLandcover | undefined, defaultN: number): string {
  if (lc?.use) return `from land cover (${lc.source}), the Runner's NLCD table of Manning's n; ${defaultN} where a class has none`;
  return `Manning's n ${defaultN} everywhere`;
}

/** A run time in plain words: "about 40 s", "about 12 min", "about 3 h 10 min". */
export function durationWords(secs: number): string {
  if (!Number.isFinite(secs) || secs <= 0) return "unknown";
  if (secs < 90) return `about ${Math.round(secs)} s`;
  const min = Math.round(secs / 60);
  if (min < 90) return `about ${min} min`;
  const h = Math.floor(min / 60);
  const rest = min - h * 60;
  return `about ${h} h${rest ? ` ${rest} min` : ""}`;
}

/** The pre-run estimate the server answers (GET /api/estimate), checked. */
export type RunEstimate = { secs: number; basis: string; otherSetting: boolean };

export function parseEstimate(raw: unknown): RunEstimate | null {
  if (!isObj(raw) || !isObj(raw.estimate)) return null;
  const secs = num(raw.estimate.secs);
  if (secs === undefined || secs <= 0) return null;
  return { secs, basis: str(raw.estimate.basis) ?? "", otherSetting: raw.estimate.otherSetting === true };
}
