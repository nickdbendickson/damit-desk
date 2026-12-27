/**
 * The run panel's saved state (run setup, 2026-12-01): the work folder and the DEM's elevation units for the whole
 * desk, and every other run-panel field per dam (run-setup.ts RunFields), kept in this browser across reloads.
 * Before, only the work folder, the DEM and its units were kept ("damit-desk-handoff-paths"); they are read from there
 * once. The DEM itself is the desk's terrain choice now (dem-source.ts, Flood step), not a run-panel field.
 *
 * Also where "Run…" came from, so the panel can offer to go back there.
 */
import { create } from "zustand";

import { setLocalDemScale } from "./dem-source.ts";
import { DEFAULT_RUN_FIELDS, isDemUnits, parseRunFieldsMap, type DemUnits, type RunFields } from "./run-setup.ts";
import type { StepId } from "./types.ts";
import { refillRasters, type FlaggedRasters, type RasterKey } from "./run-jobs.ts";

const KEY = "damit-desk-run-setup";
/** The old key (work, dem, demUnits), read once. */
export const LEGACY_KEY = "damit-desk-handoff-paths";

export type RunStore = {
  work: string;
  demUnits: DemUnits;
  fields: Record<string, RunFields>;
  /** A DEM typed in the old run panel's DEM field, offered once as the terrain ("Use it"). */
  legacyDem: string;
  /** The step "Run…" was opened from, for "Back to …". */
  from: StepId | null;
  /** Raster paths found outside a dam's own folder when the desk switched to it, per dam, waiting for Keep / Clear
   * (run-jobs.ts unansweredRasters). Not kept across reloads. */
  foreign: Record<string, FlaggedRasters>;
};

function read(): Pick<RunStore, "work" | "demUnits" | "fields" | "legacyDem"> {
  const out = { work: "", demUnits: "auto" as DemUnits, fields: {} as Record<string, RunFields>, legacyDem: "" };
  if (typeof window === "undefined") return out;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) {
      const v = JSON.parse(raw) as Record<string, unknown>;
      if (typeof v.work === "string") out.work = v.work;
      if (isDemUnits(v.demUnits)) out.demUnits = v.demUnits;
      if (typeof v.legacyDem === "string") out.legacyDem = v.legacyDem;
      out.fields = parseRunFieldsMap(v.fields);
      return out;
    }
    const old = window.localStorage.getItem(LEGACY_KEY);
    if (old) {
      const v = JSON.parse(old) as Record<string, unknown>;
      if (typeof v.work === "string") out.work = v.work;
      if (isDemUnits(v.demUnits)) out.demUnits = v.demUnits;
      if (typeof v.dem === "string") out.legacyDem = v.dem;
    }
  } catch {
    /* no storage here (private window, blocked site data): the fields start blank */
  }
  return out;
}

export const useRunStore = create<RunStore>(() => ({ ...read(), from: null, foreign: {} }));

/** Metres per unit of the desk's DEM units choice ("auto" reads metres, as 3DEP and the band-tagged DEMs are). */
export const METRES_PER_UNIT: Record<DemUnits, number> = { auto: 1, meters: 1, feet: 0.3048, us_feet: 1200 / 3937 };
setLocalDemScale(METRES_PER_UNIT[useRunStore.getState().demUnits]);

useRunStore.subscribe((s) => {
  setLocalDemScale(METRES_PER_UNIT[s.demUnits]);
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ work: s.work, demUnits: s.demUnits, fields: s.fields, legacyDem: s.legacyDem }));
  } catch {
    /* storage full or blocked: the values last for this window only */
  }
});

export function runFields(damId: string): RunFields {
  return useRunStore.getState().fields[damId] ?? DEFAULT_RUN_FIELDS;
}

export function setRunFields(damId: string, patch: Partial<RunFields>): void {
  useRunStore.setState((s) => ({ fields: { ...s.fields, [damId]: { ...(s.fields[damId] ?? DEFAULT_RUN_FIELDS), ...patch, v: 2 } } }));
}

export function setDemUnits(units: DemUnits): void {
  useRunStore.setState({ demUnits: units });
}

export function setWork(work: string): void {
  useRunStore.setState({ work });
}

/** Flag (or, with {}, forget) the raster paths of a dam that wait for Keep / Clear. */
export function setForeignRasters(damId: string, flagged: FlaggedRasters): void {
  useRunStore.setState((s) => {
    const { [damId]: _old, ...rest } = s.foreign;
    void _old;
    return { foreign: Object.keys(flagged).length ? { ...rest, [damId]: flagged } : rest };
  });
}

/**
 * A record filled with another dam (NdDamPicker / NidDamPicker, "Apply to this record"): the raster paths typed for
 * the first dam are cleared with the rest of it, and the confirm dialog says so (run-jobs.ts refillListed), so
 * Classify never reads the first dam's depth raster for the new one. They are not left waiting for Keep / Clear as
 * those of a dam switched to are: the flags last for this session only while the paths are saved in this browser, so
 * after a reload an unanswered path was sent to Classify unasked. `nid` is the new dam's NID ID. Returns the fields
 * cleared.
 */
export function clearRefillRasters(damId: string, nid: string | undefined): RasterKey[] {
  const keys = Object.keys(refillRasters(runFields(damId), nid)) as RasterKey[];
  if (keys.length) setRunFields(damId, Object.fromEntries(keys.map((k) => [k, ""])));
  setForeignRasters(damId, {});
  return keys;
}
