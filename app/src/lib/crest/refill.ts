/**
 * "Apply to this record" with another dam, in the Record step's pickers: nd-dams.ts (North Dakota) and nid-dams.ts
 * (the national inventory). Each picker's prefillPatch clears the first dam's elevations, drawn geometry and
 * receptors itself. This is the rest of what belonged to the first dam, the same for both pickers: its imported run
 * as the source of record, its QGIS screening and classify results, the flood model's dam point and cell size, its
 * starting pool and its Manning's n. Left on the record, the new dam was screened, exported and reported on them with
 * nothing said (DWR_Plugins #811).
 *
 * Pure module (no DOM, no fetch). A run still loaded in the session is dropped by the picker (results-flow.ts
 * dropRunsOf), or it would be adopted as the record again.
 */
import type { DamRecord } from "./types.ts";

/**
 * The starting pool and Manning's n a new record gets: a blank record with the shared defaults applied (settings.ts
 * applyDefaults). A refilled record goes back to them.
 */
export type FreshSettings = Pick<DamRecord, "startPool" | "roughness">;

/** The confirm dialog's words for what otherDamReset clears, by the keys it returns in `replaced`. */
export const REFILL_LABEL: Record<string, string> = {
  resultsOfRecord: "imported model run used as the source of record (cleared)",
  screeningResult: "last QGIS screening result (cleared)",
  hazardResult: "last Classify result (cleared)",
  lisflood: "flood-model cell size and dam point (cleared)",
  lisfloodPoint: "flood-model dam point (cleared)",
  startPool: "starting pool (back to the shared default)",
  roughness: "Manning's n (back to the shared default)",
  demCheckedKeep: "your check of the crest against the DEM (cleared)",
};

const nOf = (r: DamRecord["roughness"]) => `${r?.nChannel ?? ""}|${r?.nFloodplain ?? ""}`;

/**
 * The part of the patch that drops the first dam's run, results and model settings from a record that is being filled
 * with another dam, and the entries the confirm dialog lists for it (only what the record actually holds).
 *
 * `fresh` is what the starting pool and Manning's n go back to; without it they go back to the built-in values (top of
 * dam, routing.ts DEFAULT_ROUGHNESS). On a record the New study wizard made (it has `study`) the cell size is the
 * study's accuracy dial (study.ts studyRecordPatch) and stays with the study, so the Study row and the dial still agree
 * with the run; the dam point is the first dam's and always goes.
 */
export function otherDamReset(current: DamRecord, fresh?: FreshSettings): { patch: Partial<DamRecord>; replaced: string[] } {
  const cell = current.lisflood?.cellSizeM;
  const keepCell = current.study != null && typeof cell === "number" && cell > 0;
  const patch: Partial<DamRecord> = {
    resultsOfRecord: undefined,
    sourceOfRecordChoice: undefined,
    screeningResult: undefined,
    hazardResult: undefined,
    lisflood: keepCell ? { cellSizeM: cell } : undefined,
    startPool: fresh?.startPool,
    startPoolFt: undefined,
    roughness: fresh?.roughness,
    demCheckedKeep: undefined,
  };
  const replaced: string[] = [];
  if (current.resultsOfRecord) replaced.push("resultsOfRecord");
  if (current.screeningResult) replaced.push("screeningResult");
  if (current.hazardResult) replaced.push("hazardResult");
  const point = current.lisflood?.pointX != null || current.lisflood?.pointY != null;
  if (keepCell ? point : point || cell != null) replaced.push(keepCell ? "lisfloodPoint" : "lisflood");
  if ((current.startPool ?? "top") !== (fresh?.startPool ?? "top") || current.startPoolFt != null) replaced.push("startPool");
  if (nOf(current.roughness) !== nOf(fresh?.roughness)) replaced.push("roughness");
  if (current.demCheckedKeep) replaced.push("demCheckedKeep");
  return { patch, replaced };
}
