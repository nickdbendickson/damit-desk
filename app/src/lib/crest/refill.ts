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
 * clearRefillRasters): they are kept per record in this browser, not on the record. So is the first dam's last
 * Structure Review outcome, kept by record id for the session (structure-review.ts dropReviewOf). An answer still on
 * its way for the first dam is not saved when it lands (siteOf; for a run being read or its rasters being searched for,
 * results-store.ts nextTurn and fillOf), and the New study wizard drops the river peak it
 * holds for the first dam whichever way the second is picked (wizardAfterPick).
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

/** An id as the desk files a record under it: trimmed and in capitals (nid-dams.ts handoffIds). */
const idOf = (v: string | undefined) => String(v ?? "").trim().toUpperCase();

/**
 * True when the record already is the dam picked for it: its NID ID (from an earlier pick, else what is typed in its
 * NID box) is the picked dam's. Trimmed and in capitals, as the desk files a record (nid-dams.ts handoffIds): "nd00199"
 * typed in the NID box is ND00199's own record, and picking ND00199 for it must not drop its run and settings as
 * another dam's. A blank NID pick, or the old "NEW" placeholder (nid-dams.ts PLACEHOLDER_NID, written out here so
 * this module imports nothing at run time), names no dam and does not hide the box, as in handoffIds; and no record
 * is the same dam as a blank id or as NEW.
 */
export function isSameDam(picked: { nid: string }, current: Pick<DamRecord, "nid" | "nidId"> | undefined): boolean {
  const named = (v: string) => v !== "" && v !== "NEW";
  const filed = [current?.nidId, current?.nid].map(idOf).find(named);
  return current != null && filed != null && filed === idOf(picked.nid);
}

/**
 * The dam and the place a lookup is asked for (StreamStats peak flows, stream crossings, the DEM crest read): the
 * record's ids and its location, or null for a record that is gone. Taken when the request starts and again when the
 * answer lands; the answer is saved only when the two are equal. One that lands after the record was filled with
 * another dam, or its point moved, is the first dam's, and the job hold on Apply (job-status.ts refillWait) does not
 * see these requests.
 */
export function siteOf(dam: Pick<DamRecord, "nid" | "nidId" | "lat" | "lon"> | undefined): string | null {
  return dam ? JSON.stringify([idOf(dam.nidId), idOf(dam.nid), dam.lat ?? null, dam.lon ?? null]) : null;
}

/** What every fill lists in `replaced`, held or not: the values it sets and the elevations it clears. */
const ALWAYS_LISTED = new Set(["name", "nid", "county", "year", "lat", "lon", "heightFt", "lengthFt", "storageAcFt", "drainageMi2", "crestFt", "streambedFt", "demCrestFt", "statedDatum", "spillwayFt", "normalPoolFt"]);

/**
 * True when a fill would replace nothing: a record as "+ New" or the New study wizard starts it, with no value, place or
 * drawing on it yet. Picking a dam then fills it at once. The pickers asked for "Apply to this record" first, below a
 * long list of fields to be replaced, and until then a new record read "Missing: height, storage, length" with the dam
 * already picked (PierreD, 2026-12-30). `listed` is the confirm dialog's own list (run-jobs.ts refillListed).
 */
export function fillsAtOnce(dam: DamRecord, listed: readonly string[]): boolean {
  const numbers = [dam.year, dam.heightFt, dam.lengthFt, dam.storageAcFt, dam.drainageMi2, dam.crestFt, dam.streambedFt, dam.demCrestFt, dam.spillwayFt, dam.normalPoolFt, dam.surfaceAreaAc, dam.lat, dam.lon];
  const words = [dam.nid, dam.nidId, dam.county, dam.statedDatum, dam.classOfRecord];
  return (
    ["", "New dam"].includes((dam.name ?? "").trim()) &&
    !dam.isNew &&
    !dam.geometry &&
    numbers.every((v) => v == null || !Number.isFinite(v)) &&
    words.every((v) => !String(v ?? "").trim()) &&
    listed.every((k) => ALWAYS_LISTED.has(k))
  );
}

/** What a lookup that is saved on the open record was asked for: the record, and its dam and place then (siteOf). */
export type Asked = { id: string; site: string | null };
export const askedOf = (dam: DamRecord): Asked => ({ id: dam.id, site: siteOf(dam) });

/**
 * Where such an answer lands. "here": the open record is still that dam at that place, so it is saved. "moved": the
 * same record, now filled with another dam or at another point; the answer is dropped, and asked for again where the
 * desk asks by itself. "away": another record is open.
 */
export function landsOn(asked: Asked, open: DamRecord): "here" | "moved" | "away" {
  return open.id !== asked.id ? "away" : siteOf(open) === asked.site ? "here" : "moved";
}

/**
 * The confirm dialog's words for what each picker's own prefillPatch clears on a record of another dam beside the
 * elevations and the drawn geometry (ownCleared). Not in REFILL_LABEL: these were cleared before DWR_Plugins #811
 * too, with nothing said.
 */
export const OWN_LABEL: Record<string, string> = {
  receptors: "structures and roads on the receptor list (cleared)",
  reachKm: "reach length (back to automatic)",
  judgmentAsProbable: "judgment zone (back to Medium by rule)",
};

/**
 * The OWN_LABEL entries for what the record holds. A dam added by hand and filled from a list for the first time is
 * on this path (a blank NID box is never the same dam): the structures typed on it go, and the dialog now says so
 * before Apply. The five starter receptors of a blank record (source "sample") are the desk's own and are not listed.
 */
export function ownCleared(current: Pick<DamRecord, "receptors" | "reachKm" | "judgmentAsProbable">): string[] {
  const out: string[] = [];
  if (current.receptors?.some((r) => r.source !== "sample")) out.push("receptors");
  if (current.reachKm) out.push("reachKm");
  if (current.judgmentAsProbable === true) out.push("judgmentAsProbable");
  return out;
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
 * The New study wizard after a dam was filled into its draft record, on its map or through its search box (the
 * pickers' "Apply to this record"): the river's inflow, which the wizard keeps in its own state until Create study,
 * and the dam step's note. With another dam than the draft was (`otherDam`: also a listed dam picked over a point
 * clicked on the map, which was another place) the peak flow typed or taken from StreamStats for the first one goes,
 * so Run is stopped by the red check for a peak that is not set; in a river study that had one, the note says so.
 */
export function wizardAfterPick(
  river: RiverChoice,
  picked: { nid: string; name?: string | null; otherNames?: string | null },
  o: { otherDam: boolean; list: string; riverStudy: boolean },
): { river: RiverChoice; note: string } {
  const nm = picked.name ?? picked.otherNames;
  const who = nm && !nm.includes(picked.nid) ? `${nm} (${picked.nid})` : (nm ?? picked.nid);
  const had = o.otherDam && o.riverStudy && (river.peakCfs > 0 || river.peakSource != null);
  return {
    river: o.otherDam ? riverWithoutPeak(river) : river,
    note: `Picked ${who} from the ${o.list}. Check its values on the Record step after Create study.${had ? " The river's peak flow entered before this dam was picked was cleared: enter it for this dam on Inputs." : ""}`,
  };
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
