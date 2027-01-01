/**
 * The desk's pages (layout 2026-12-30): one step line of six pages over the eight pipeline steps, so there is one
 * navigation with one set of names. The four tabs and the left rail are gone; a page with more than one view shows a
 * small switch for them, and a view keeps its step's name (Record, Flood, Dashboard), which the desk's messages use
 * ("enter it on the Record step"). Pure: no DOM, no store.
 *
 *   Dam           Guided setup and Record
 *   Breach        Breach
 *   Quick screen  Flood and Dashboard: the desk's own estimate, before a model
 *   Run           the run panel (the Report step's "run" part)
 *   Results       the class and its receptors (the Report step's "class" part), the model run import, the desk screen
 *   Report        the paper report and the exports (the Report step's "report" part)
 *
 * The record still keeps one of the eight step ids (types.ts StepId); the Report step is shown in three parts, and
 * which part is on screen is desk state (components/crest/page-store.ts), not the record's.
 */
import type { CheckItem } from "./checklist.ts";
import { STEP_DONE, screeningHold, type PipelineAnalysis, type RailState } from "./pipeline.ts";
import { missingForNext } from "./nid-dams.ts";
import type { DamRecord, StepId } from "./types.ts";

export type PageId = "dam" | "breach" | "quick" | "run" | "results" | "report";

/** The Report step's three parts: the run panel, the class with its receptors, the report with its exports. */
export type ReportPart = "run" | "class" | "report";

export type PageView = { key: string; label: string; step: StepId; part?: ReportPart };

export type Page = { id: PageId; label: string; hint: string; views: readonly PageView[] };

export const PAGES: readonly Page[] = [
  {
    id: "dam",
    label: "Dam",
    hint: "The dam's record: size, elevations, datum and location",
    views: [
      { key: "setup", label: "Guided setup", step: "setup" },
      { key: "record", label: "Record", step: "record" },
    ],
  },
  { id: "breach", label: "Breach", hint: "The breach and its outflow", views: [{ key: "breach", label: "Breach", step: "breach" }] },
  {
    id: "quick",
    label: "Quick screen",
    hint: "The desk's own fast flood estimate, before any model run",
    views: [
      { key: "flood", label: "Flood", step: "flood" },
      { key: "dashboard", label: "Dashboard", step: "dashboard" },
    ],
  },
  { id: "run", label: "Run", hint: "Screening, the flood model and Classify in QGIS", views: [{ key: "run", label: "Run", step: "report", part: "run" }] },
  {
    id: "results",
    label: "Results",
    hint: "The class and what drove it, the model run, the desk screen",
    views: [
      { key: "class", label: "Class and receptors", step: "report", part: "class" },
      { key: "results", label: "Model run", step: "results" },
      { key: "screen", label: "Desk screen", step: "screen" },
    ],
  },
  { id: "report", label: "Report", hint: "The report and the files to hand on", views: [{ key: "report", label: "Report and exports", step: "report", part: "report" }] },
];

const page = (id: PageId): Page => PAGES.find((p) => p.id === id)!;

/** The view on screen for a step (and, on the Report step, its part). */
export function viewFor(step: StepId, part: ReportPart): { page: Page; view: PageView } {
  for (const p of PAGES) {
    const v = p.views.find((x) => x.step === step && (x.part ?? part) === part);
    if (v) return { page: p, view: v };
  }
  return { page: PAGES[0], view: PAGES[0].views[0] };
}

/** The page a step (and Report part) belongs to: each is on exactly one page. */
export function pageFor(step: StepId, part: ReportPart): PageId {
  return viewFor(step, part).page.id;
}

const classed = (d: DamRecord) => Boolean(d.hazardResult?.suggestedClass);

/**
 * The view a page opens: the one last used on it (`last` is that view's key), else its first. Results opens on the
 * model run while there is no class to show.
 */
export function openView(id: PageId, dam: DamRecord, last?: string | null): PageView {
  const p = page(id);
  const kept = last ? p.views.find((v) => v.key === last) : undefined;
  if (kept) return kept;
  if (id === "results" && !classed(dam)) return p.views.find((v) => v.key === "results")!;
  return p.views[0];
}

/** The pages before and after one, in step-line order. */
export function neighbours(id: PageId): { prev: Page | null; next: Page | null } {
  const i = PAGES.findIndex((p) => p.id === id);
  return { prev: i > 0 ? PAGES[i - 1] : null, next: i >= 0 && i < PAGES.length - 1 ? PAGES[i + 1] : null };
}

/**
 * When a page counts as done. A plugin run counts (layout review 2026-12-30: after a full Run with a class the ring
 * said 4 of 8 and Flood, Results and Dashboard read "Not started"): once Classify has returned a class, the quick
 * screen, the run and the results are behind it, whether or not the desk's own outline was built or a run imported.
 */
export const PAGE_DONE: Record<PageId, (d: DamRecord, a: PipelineAnalysis) => boolean> = {
  dam: (d, a) => STEP_DONE.setup(d, a) && STEP_DONE.record(d, a),
  breach: (d, a) => STEP_DONE.breach(d, a),
  quick: (d, a) => STEP_DONE.flood(d, a) || (d.screeningResult != null && screeningHold(d) == null) || classed(d),
  run: (d) => classed(d),
  results: (d, a) => STEP_DONE.results(d, a) || classed(d),
  report: (d, a) => STEP_DONE.report(d, a),
};

/** Why a page reads done, in words (the status bar's tooltip). */
export function pageDoneRule(id: PageId, classifyAlg = "damit:classify"): string {
  switch (id) {
    case "dam":
      return "height, storage, crest and datum entered";
    case "breach":
      return "breach bottom entered";
    case "quick":
      return "a flood layer on record, a finished QGIS screening, or a class";
    case "run":
      return `${classifyAlg} returned a class`;
    case "results":
      return "a model run imported, or a class returned";
    case "report":
      return `${classifyAlg} returned a class`;
  }
}

/** The step line's mark for one page: the one on screen, held by missing inputs, done, or not started. */
export function pageState(id: PageId, dam: DamRecord, a: PipelineAnalysis, current: PageId): RailState {
  if (id === current) return "current";
  if (id === "dam" && missingForNext(dam).length > 0) return "blocked";
  return PAGE_DONE[id](dam, a) ? "done" : "todo";
}

/** n of 6 pages done, and which. */
export function pageProgress(dam: DamRecord, a: PipelineAnalysis): { done: number; total: number; pages: { id: PageId; label: string; done: boolean }[] } {
  const pages = PAGES.map((p) => ({ id: p.id, label: p.label, done: PAGE_DONE[p.id](dam, a) }));
  return { done: pages.filter((p) => p.done).length, total: pages.length, pages };
}

/**
 * The checklist (checklist.ts stepChecklist) by page. An item is listed once: Guided setup's "needs height and
 * storage" repeats the Record items beside it, and the Dashboard's to-do repeats the Flood one. To-dos a plugin run
 * has made moot (build the desk outline, import a run) are left out once there is a class.
 */
export function pageChecklist(checks: Record<StepId, CheckItem[]>, dam: DamRecord): Record<PageId, CheckItem[]> {
  const done = classed(dam);
  const out: Record<PageId, CheckItem[]> = {
    dam: [...checks.record, ...checks.setup.filter((i) => !i.key.startsWith("waits-"))],
    breach: [...checks.breach],
    quick: [...checks.flood, ...checks.dashboard.filter((i) => i.key !== "todo-dashboard")].filter((i) => !(done && i.kind === "todo")),
    run: [...checks.screen.filter((i) => i.key.startsWith("screening-")), ...checks.report],
    results: [...checks.results.filter((i) => !(done && i.kind === "todo")), ...checks.screen.filter((i) => !i.key.startsWith("screening-"))],
    report: [],
  };
  return out;
}

/** The Report part a checklist item's Fix… needs on screen (its target is in the run panel), or null for other steps. */
export function partForFix(item: Pick<CheckItem, "step">): ReportPart | null {
  return item.step === "report" ? "run" : null;
}
