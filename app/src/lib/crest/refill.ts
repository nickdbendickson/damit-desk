/**
 * "Apply to this record" with another dam, in the Record step's pickers: nd-dams.ts (North Dakota) and nid-dams.ts
 * (the national inventory). Each picker's prefillPatch clears the first dam's elevations, drawn geometry and
 * receptors itself. This is the rest of what belonged to the first dam, the same for both pickers: its imported run
 * as the source of record, its QGIS screening and classify results and the habitable-structure rule Structure Review
 * left for it, the flood model's dam point and cell size, its starting pool and its Manning's n, and what the New
 * study inputs loaded at its site (Atlas 14 rainfall, land cover, StreamStats peak flows, stream crossings, and a
 * river study's peak flow). Left on the record, the new dam was screened, run, exported and reported on them with
 * nothing said (DWR_Plugins #811).
 *
 * Pure module (no DOM, no fetch; study.ts is imported for its types only, it reaches back here through nd-dams.ts).
 * A run still loaded in the session is dropped by the picker (results-flow.ts dropRunsOf), or it would be adopted as
 * the record again, and the raster paths typed for the first dam's Classify are cleared by it too (run-store.ts
 * clearRefillRasters): they are kept per record in this browser, not on the record.
 */
import type { RiverChoice } from "./study.ts";
import type { DamRecord } from "./types.ts";

/**
 * What a refilled record goes back to. The starting pool and Manning's n a new record gets: a blank record with the
 * shared defaults applied (settings.ts applyDefaults). On a record with a study, the cell size of the study's own dial
 * position (study.ts refillDefaults), so a cell size typed for the first dam does not run the next one.
 */
export type FreshSettings = Pick<DamRecord, "startPool" | "roughness"> & { studyCellM?: number };

/** The confirm dialog's words for what otherDamReset clears, by the keys it returns in `replaced`. */
export const REFILL_LABEL: Record<string, string> = {
  resultsOfRecord: "imported model run used as the source of record (cleared)",
  screeningResult: "last QGIS screening result (cleared)",
  hazardResult: "last Classify result (cleared)",
  habitableRule: "habitable-structure rule from Structure Review (back to the default)",
  lisflood: "flood-model cell size and dam point (cleared)",
  lisfloodPoint: "flood-model dam point (cleared)",
  lisfloodCell: "flood-model cell size (back to the study's setting)",
  startPool: "starting pool (back to the shared default)",
  roughness: "Manning's n (back to the shared default)",
  demCheckedKeep: "your check of the crest against the DEM (cleared)",
  rainfall: "NOAA Atlas 14 rainfall (cleared)",
  landcover: "land cover (cleared)",
  streamstats: "StreamStats peak flows (cleared)",
  crossings: "streams and road crossings (cleared)",
  riverPeak: "river study's peak flow (cleared)",
  // Not on the record: the run panel's typed paths (run-jobs.ts refillListed, run-store.ts clearRefillRasters).
  rasterPaths: "raster paths typed for Classify (cleared)",
};

/**
 * True when the record already is the dam picked for it: its NID ID (from an earlier pick, else what is typed in its
 * NID box) is the picked dam's. Trimmed and in capitals, as the desk files a record (nid-dams.ts handoffIds): "nd00199"
 * typed in the NID box is ND00199's own record, and picking ND00199 for it must not drop its run and settings as
 * another dam's.
 */
export function isSameDam(picked: { nid: string }, current: Pick<DamRecord, "nid" | "nidId"> | undefined): boolean {
  const id = (v: string | undefined) => String(v ?? "").trim().toUpperCase();
  return current != null && id(picked.nid) !== "" && id(current.nidId ?? current.nid) === id(picked.nid);
}

const nOf = (r: DamRecord["roughness"]) => `${r?.nChannel ?? ""}|${r?.nFloodplain ?? ""}`;

/**
 * A river study's inflow without its peak flow: 0, which is "not set" and stops Run with a red check (study.ts
 * studyChecks), and no source. The peak was the first dam's river's, typed or taken from StreamStats there.
 */
export function riverWithoutPeak(river: RiverChoice): RiverChoice {
  const { peakSource: _source, ...rest } = river;
  void _source;
  return { ...rest, peakCfs: 0 };
}

/**
 * The part of the patch that drops the first dam's run, results and model settings from a record that is being filled
 * with another dam, and the entries the confirm dialog lists for it (only what the record actually holds).
 *
 * `fresh` is what the starting pool and Manning's n go back to; without it they go back to the built-in values (top of
 * dam, routing.ts DEFAULT_ROUGHNESS). On a record the New study wizard made (it has `study`) the cell size belongs to
 * the study's accuracy dial (study.ts studyRecordPatch): it goes back to the dial's own value (`fresh.studyCellM`; kept
 * as it is when the caller gives none), so the Study row and the dial still agree with the run. A cell size left blank
 * stays blank. The dam point is the first dam's and always goes.
 *
 * The study itself is the user's set-up and stays, without a river study's peak flow (riverWithoutPeak). What was
 * loaded at the first dam's site goes: its rainfall is fetched again by itself (StudyInputs.tsx fetches when the
 * record has none), the others on their buttons.
 */
export function otherDamReset(current: DamRecord, fresh?: FreshSettings): { patch: Partial<DamRecord>; replaced: string[] } {
  const cell = current.lisflood?.cellSizeM;
  const hasCell = typeof cell === "number" && cell > 0;
  const studyCell = current.study != null && hasCell ? (fresh?.studyCellM ?? cell) : undefined;
  const river = current.study?.river;
  const riverPeak = river != null && (river.peakCfs > 0 || river.peakSource != null);
  const patch: Partial<DamRecord> = {
    resultsOfRecord: undefined,
    sourceOfRecordChoice: undefined,
    screeningResult: undefined,
    hazardResult: undefined,
    // "reviewed" counts only reviewed structures as habitable; the new dam has none, so its Classify would count fewer.
    habitableRule: undefined,
    lisflood: studyCell != null ? { cellSizeM: studyCell } : undefined,
    startPool: fresh?.startPool,
    startPoolFt: undefined,
    roughness: fresh?.roughness,
    demCheckedKeep: undefined,
    rainfall: undefined,
    landcover: undefined,
    streamstats: undefined,
    crossings: undefined,
    ...(riverPeak ? { study: { ...current.study!, river: riverWithoutPeak(river) } } : {}),
  };
  const replaced: string[] = [];
  if (current.resultsOfRecord) replaced.push("resultsOfRecord");
  if (current.screeningResult) replaced.push("screeningResult");
  if (current.hazardResult) replaced.push("hazardResult");
  const point = current.lisflood?.pointX != null || current.lisflood?.pointY != null;
  if (current.study != null && hasCell) {
    if (point) replaced.push("lisfloodPoint");
    if (studyCell !== cell) replaced.push("lisfloodCell");
  } else if (point || cell != null) replaced.push("lisflood");
  if ((current.startPool ?? "top") !== (fresh?.startPool ?? "top") || current.startPoolFt != null) replaced.push("startPool");
  if (nOf(current.roughness) !== nOf(fresh?.roughness)) replaced.push("roughness");
  if (current.demCheckedKeep) replaced.push("demCheckedKeep");
  if (current.habitableRule === "reviewed") replaced.push("habitableRule");
  if (current.rainfall) replaced.push("rainfall");
  if (current.landcover) replaced.push("landcover");
  if (current.streamstats) replaced.push("streamstats");
  if (current.crossings) replaced.push("crossings");
  if (riverPeak) replaced.push("riverPeak");
  return { patch, replaced };
}
