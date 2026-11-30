/**
 * The hand-off panel's engine choices (Nick, 2026-11-30: Boann is a choice; the defaults do not change). The values
 * are what the page sends: `model` for Run the flood model (desktop/damit_desktop/qgis_run.py MODELS) and
 * `screenEngine` for the screening (desktop/damit_desktop/layers.py screen_engine_choice). Boann is the suite's own
 * 2D flood engine: LISFLOOD-FP's ACC scheme on the Apple GPU through Metal on a Mac, else its CPU build.
 *
 * Install test 2026-11-30: the screening's built-in engine could not finish Absaraka (DWR-2801, a 12.9 km clip, 27 h of
 * flood) inside its 2-hour per-dam limit; the same screening on Boann finished in about 3 minutes.
 */
export type EngineOption = { value: string; label: string };

/** Run the flood model. LISFLOOD-FP stays first and the default; Boann is appended. */
export const FLOOD_MODELS: readonly EngineOption[] = [
  { value: "lisflood", label: "LISFLOOD-FP only" },
  { value: "anuga", label: "LISFLOOD-FP, then ANUGA" },
  { value: "hecras", label: "LISFLOOD-FP, then HEC-RAS 2D" },
  { value: "builtin", label: "Built-in screening engine (still needs a DEM)" },
  { value: "boann", label: "Boann (LISFLOOD-FP's ACC scheme; Mac GPU or any CPU)" },
];
export const DEFAULT_FLOOD_MODEL = "lisflood";

/** Write folder and run screening: the screening flood's engine. The built-in engine stays the default. */
export const SCREEN_ENGINES: readonly EngineOption[] = [
  { value: "builtin", label: "Built-in engine (the screener's default)" },
  { value: "boann", label: "Boann (Mac GPU or any CPU)" },
];
export const DEFAULT_SCREEN_ENGINE = "builtin";

/** What the screen job sends: "boann" only when Boann is chosen, else the default (the server reads it the same way). */
export function screenEngineValue(value: string): string {
  return value === "boann" ? "boann" : DEFAULT_SCREEN_ENGINE;
}
