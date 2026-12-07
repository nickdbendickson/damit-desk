/**
 * The hand-off panel's engine choices (PierreD, 2026-11-30: Boann is a choice; PierreD, 2026-12-01: "default to boann").
 * The values are what the page sends: `model` for Run the flood model (desktop/damit_desktop/qgis_run.py MODELS) and
 * `screenEngine` for the screening (desktop/damit_desktop/layers.py screen_engine_choice). Boann is the suite's own
 * 2D flood engine, which the plugins carry: LISFLOOD-FP's ACC scheme on the GPU (Metal on a Mac) or the CPU.
 * LISFLOOD-FP itself is a separate program, the engine for final classifications.
 *
 * Install test 2026-11-30: the screening's built-in engine could not finish Absaraka (DWR-2801, a 12.9 km clip, 27 h of
 * flood) inside its 2-hour per-dam limit; the same screening on Boann finished in about 3 minutes.
 */
export type EngineOption = { value: string; label: string };

/** Run the flood model. Boann first and the default; LISFLOOD-FP (needs LISFLOOD-FP installed) next. */
export const FLOOD_MODELS: readonly EngineOption[] = [
  { value: "boann", label: "Boann (fast screening engine: LISFLOOD-FP's ACC scheme on the GPU or CPU)" },
  { value: "lisflood", label: "LISFLOOD-FP only (the engine for final classifications)" },
  { value: "anuga", label: "LISFLOOD-FP, then ANUGA" },
  { value: "hecras", label: "LISFLOOD-FP, then HEC-RAS 2D" },
  { value: "builtin", label: "Built-in screening engine (still needs a DEM)" },
];
export const DEFAULT_FLOOD_MODEL = "boann";

/** Write folder and run screening: the screening flood's engine. Boann is the default; the built-in engine stays. */
export const SCREEN_ENGINES: readonly EngineOption[] = [
  { value: "boann", label: "Boann (fast screening engine: LISFLOOD-FP's ACC scheme on the GPU or CPU)" },
  { value: "builtin", label: "Built-in engine (the screener's own; slow on large dams)" },
];
export const DEFAULT_SCREEN_ENGINE = "boann";

/** What the screen job sends: "builtin" only when the built-in engine is chosen, else Boann (the server reads it the same way). */
export function screenEngineValue(value: string): string {
  return value === "builtin" ? "builtin" : DEFAULT_SCREEN_ENGINE;
}

/**
 * Boann's solvers when the flood model is Boann (PierreD, 2026-11-30: "should there also be a solver options?"). The value
 * is what the page sends as `boannSolver` (desktop/damit_desktop/qgis_run.py BOANN_SOLVERS). Fast stays the default;
 * the research solvers (MUSCL, DG2, sub-grid FV, NIT) stay in QGIS. PierreD, 2026-12-07 (Boann settings review): fast on
 * 4 m cells is the everyday run, shock-capturing (FV1) on 4 m cells the final / EAP run; the retired sub-grid channel
 * solver is gone (a saved "subgrid" reads as fast).
 */
export const BOANN_SOLVERS: readonly EngineOption[] = [
  { value: "fast", label: "Fast (ACC, LISFLOOD-FP's scheme): the everyday run, 4 m cells" },
  { value: "shock", label: "Shock-capturing (FV1) on 4 m cells: final and EAP runs, steep winding valleys" },
  { value: "auto", label: "Recommended for this computer (Boann on a Mac GPU, else LISFLOOD-FP when installed)" },
];
export const DEFAULT_BOANN_SOLVER = "fast";

/** What the model job sends: a listed solver, else the default (the server reads it the same way). */
export function boannSolverValue(value: string): string {
  return BOANN_SOLVERS.some((o) => o.value === value) ? value : DEFAULT_BOANN_SOLVER;
}

/** The solvers' short names for the run summary. */
const SOLVER_SHORT: Record<string, string> = {
  fast: "fast (ACC)",
  shock: "shock-capturing (FV1)",
  auto: "recommended for this computer",
};

/** A positive number typed in a run-settings box, else undefined (blank or anything else = the Runner's default). */
export function runSetting(text: string): number | undefined {
  const n = Number(text.trim());
  return text.trim() !== "" && Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * The Runner's starting cell when none is typed: 4 m for the DWR Runner (3.136.0; the ND profile or the DWR runner
 * CLI route), 10 m for the DamIT Runner (desktop/damit_desktop/qgis_run.py ND_DEFAULT_CELL_M, RUNNER_DEFAULTS).
 */
export function defaultCellM(profile?: string, route?: string): number {
  return profile === "nd" || route === "nd-cli" ? 4 : 10;
}

/** Final runs: LISFLOOD-FP, the ANUGA tier, or Boann's shock-capturing solver (FV1; PierreD, 2026-12-07). */
export function finalModelOk(model: string, solver: string): boolean {
  return model === "lisflood" || model === "anuga" || (model === "boann" && boannSolverValue(solver) === "shock");
}

/**
 * One line of what "Run the flood model" will run, shown under the selects before Run. The Runner's own defaults
 * (desktop/damit_desktop/qgis_run.py RUNNER_DEFAULTS) fill what is blank: 4 m cells (ND) or 10 m (DamIT), up to 6 runs,
 * 96 h at most.
 * route: "rundam" (the default), "nd-cli" when Point X and Point Y send the run to the DWR runner CLI, which takes the
 * cell size and the most runs but has no longest-duration setting, or "us-cli" for the DamIT runner CLI, which takes
 * none of them (qgis_run._cli_run_settings).
 */
export function floodRunSummary(o: {
  model: string;
  solver: string;
  cellM?: number;
  maxRuns?: number;
  maxHr?: number;
  route?: "rundam" | "nd-cli" | "us-cli";
  profile?: string;
}): string {
  const model = FLOOD_MODELS.find((m) => m.value === o.model) ?? FLOOD_MODELS[0];
  const engine = model.value === "boann" ? `Boann, ${SOLVER_SHORT[boannSolverValue(o.solver)]}` : model.label;
  if (o.route === "us-cli") return `${engine} · through the DamIT runner CLI (Point X and Point Y), with its own run settings`;
  const cell = o.cellM && o.cellM > 0 ? o.cellM : defaultCellM(o.profile, o.route);
  const runs = o.maxRuns && o.maxRuns > 0 ? o.maxRuns : 6;
  if (o.route === "nd-cli") {
    return `${engine} · ${cell} m cells · up to ${runs} runs · through the DWR runner CLI (Point X and Point Y), which sets its own longest duration`;
  }
  const hr = o.maxHr && o.maxHr > 0 ? o.maxHr : 96;
  return `${engine} · ${cell} m cells · up to ${runs} runs · ${hr} h at most`;
}

/**
 * Which way "Run the flood model" goes, as the desk can tell before Run: both Point X and Point Y send it to the
 * runner CLI, except Boann in the DamIT profile, which always runs through rundam (qgis_run.run_model). The server
 * still falls back to rundam when it finds no runner CLI.
 */
export function floodRoute(o: { profile: string; model: string; pointX?: number; pointY?: number }): "rundam" | "nd-cli" | "us-cli" {
  const point = Number.isFinite(o.pointX) && Number.isFinite(o.pointY);
  if (!point) return "rundam";
  if (o.profile === "nd") return "nd-cli";
  return o.model === "boann" ? "rundam" : "us-cli";
}
