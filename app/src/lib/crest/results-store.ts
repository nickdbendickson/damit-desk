/** Imported runs for this session (rasters live in the results worker; only summaries and samples here). Not persisted. */
import { create } from "zustand";
import type { RunSummary } from "./raster-engine.ts";
import type { FloodStrip } from "./floodstrip.ts";
import type { ReceptorSample, ResultSource } from "./types.ts";

export type RunState = {
  key: string;
  damId: string;
  source: ResultSource;
  status: "loading" | "ready" | "error";
  progress?: string;
  error?: string;
  inputs: string[];
  summary?: RunSummary;
  samples?: ReceptorSample[];
  /** Context / points / strip the summary and samples were computed for. */
  ctxKey?: string;
  pointsKey?: string;
  strip?: FloodStrip | null;
  stripKey?: string;
  importedAt?: string;
};

type ResultsState = {
  runs: Record<string, RunState>;
  patch: (key: string, p: Partial<RunState> & Pick<RunState, "damId" | "source">) => void;
  remove: (key: string) => void;
};

export const runKey = (damId: string, source: ResultSource) => `${damId}:${source}`;

/** Every run loaded under one desk record, whatever its state (results-flow.ts dropRunsOf). */
export function runsOfDam(runs: Record<string, RunState>, damId: string): RunState[] {
  return Object.values(runs).filter((r) => r.damId === damId);
}

/**
 * Whose turn a run's key is in this session. Reading, rescanning, sampling and building the strip of a run take seconds,
 * and each answer is saved under the run's key, which names the desk record and not the dam. A new import or a drop
 * (also the one "Apply to this record" makes with another dam) starts a new turn; an answer asked for in an earlier one
 * is not saved. `patch` makes a run that is not there, so a late answer would bring a dropped run back.
 */
const turns = new Map<string, number>();

/** The present turn of this key: true for as long as no import or drop came after. */
export function thisTurn(key: string): () => boolean {
  const n = turns.get(key) ?? 0;
  return () => (turns.get(key) ?? 0) === n;
}

/** Starts a new turn of this key (an import or a drop) and returns its check. */
export function nextTurn(key: string): () => boolean {
  turns.set(key, (turns.get(key) ?? 0) + 1);
  return thisTurn(key);
}

const fills = new Map<string, number>();

/**
 * How often this desk record was filled with another dam in this session (run-import.ts dropRunsOf). A record keeps its
 * id when it is filled, so what was started for it before (a job's run, a search for rasters) is told apart by this.
 */
export const fillOf = (damId: string): number => fills.get(damId) ?? 0;
export const countFill = (damId: string): void => void fills.set(damId, fillOf(damId) + 1);

export const useResults = create<ResultsState>()((set) => ({
  runs: {},
  patch: (key, p) =>
    set((s) => {
      const base: RunState = s.runs[key] ?? { key, damId: p.damId, source: p.source, status: "loading", inputs: [] };
      return { runs: { ...s.runs, [key]: { ...base, ...p } } };
    }),
  remove: (key) =>
    set((s) => {
      const runs = { ...s.runs };
      delete runs[key];
      return { runs };
    }),
}));
