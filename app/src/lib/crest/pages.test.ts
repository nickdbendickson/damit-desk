// The step line's six pages over the eight steps (pages.ts, layout 2026-12-30): one navigation, progress that counts a
// plugin run, and the checklist listed once per item.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { stepChecklist } from "./checklist.ts";
import { analyze } from "./engine.ts";
import { neighbours, openView, PAGE_DONE, pageChecklist, pageFor, pageProgress, PAGES, pageState, partForFix, viewFor, type ReportPart } from "./pages.ts";
import { STEP_ORDER } from "./pipeline.ts";
import { blankDam, SAMPLE_DAMS } from "./samples.ts";
import type { DamRecord } from "./types.ts";

const sample = (): DamRecord => structuredClone(SAMPLE_DAMS[0]);
const PARTS: ReportPart[] = ["run", "class", "report"];
const classed = (d: DamRecord): DamRecord => ({ ...d, hazardResult: { suggestedClass: "High" } as DamRecord["hazardResult"] });

describe("pages", () => {
  it("six pages in the order the work goes, each view a step of the record", () => {
    assert.deepEqual(PAGES.map((p) => p.label), ["Dam", "Breach", "Quick screen", "Run", "Results", "Report"]);
    const steps = new Set(PAGES.flatMap((p) => p.views.map((v) => v.step)));
    for (const id of STEP_ORDER) assert.ok(steps.has(id), `${id} is on a page`);
    const keys = PAGES.flatMap((p) => p.views.map((v) => v.key));
    assert.equal(new Set(keys).size, keys.length, "view keys are unique");
  });

  it("every step, and every part of the Report step, is on exactly one page", () => {
    for (const id of STEP_ORDER) {
      if (id === "report") continue;
      const on = PAGES.filter((p) => p.views.some((v) => v.step === id));
      assert.equal(on.length, 1, id);
      for (const part of PARTS) assert.equal(pageFor(id, part), on[0].id, `${id} does not move with the Report part`);
    }
    assert.equal(pageFor("report", "run"), "run");
    assert.equal(pageFor("report", "class"), "results");
    assert.equal(pageFor("report", "report"), "report");
    assert.equal(viewFor("setup", "run").view.label, "Guided setup");
    assert.equal(viewFor("screen", "report").page.id, "results");
  });

  it("a page opens on the view last used there; Results opens on the model run until there is a class", () => {
    const d = sample();
    assert.equal(openView("dam", d).key, "setup");
    assert.equal(openView("dam", d, "record").key, "record");
    assert.equal(openView("dam", d, "nonsense").key, "setup");
    assert.equal(openView("results", d).key, "results");
    assert.equal(openView("results", classed(d)).key, "class");
    assert.equal(openView("results", d, "screen").key, "screen");
    assert.equal(openView("run", d).part, "run");
  });

  it("Back and Next follow the step line", () => {
    assert.equal(neighbours("dam").prev, null);
    assert.equal(neighbours("dam").next?.id, "breach");
    assert.equal(neighbours("quick").next?.id, "run");
    assert.equal(neighbours("report").next, null);
    assert.equal(neighbours("report").prev?.id, "results");
  });
});

describe("progress agrees with a plugin run", () => {
  it("a class from Classify finishes the quick screen, the run, the results and the report", () => {
    // Layout review 2026-12-30: after a full Run with class High the ring said 4 of 8, with Flood, Results and
    // Dashboard "Not started", because only the desk's own outline and an imported run counted.
    const d = sample();
    const a = analyze(d);
    const before = pageProgress(d, a);
    assert.equal(before.total, 6);
    assert.equal(PAGE_DONE.run(d, a), false);
    assert.equal(PAGE_DONE.report(d, a), false);
    const after = pageProgress(classed(d), a);
    assert.deepEqual(after.pages.filter((p) => !p.done).map((p) => p.id), []);
    assert.equal(after.done, 6);
  });

  it("a blank record is held on the Dam page, and nothing else reads done", () => {
    const d = blankDam();
    const a = { screen: { level: "Review" as const } };
    assert.equal(pageState("dam", d, a, "breach"), "blocked");
    assert.equal(pageState("dam", d, a, "dam"), "current");
    assert.equal(pageState("run", d, a, "dam"), "todo");
    assert.equal(pageProgress(d, a).done, 0);
  });

  it("a finished QGIS screening counts for the quick screen; a partial one does not", () => {
    const d = { ...sample(), outline: undefined, resultsOfRecord: undefined } as DamRecord;
    const a = analyze(d);
    assert.equal(PAGE_DONE.quick(d, a), false);
    const done = { ...d, screeningResult: { state: "done", label: "Significant", reason: null, areaAc: 1, maxDepthFt: 1, at: "2026-12-30T00:00:00Z" } } as DamRecord;
    assert.equal(PAGE_DONE.quick(done, a), true);
    const partial = { ...d, screeningResult: { state: "partial", label: null, reason: "time limit", areaAc: 1, maxDepthFt: 1, at: "2026-12-30T00:00:00Z" } } as DamRecord;
    assert.equal(PAGE_DONE.quick(partial, a), false);
  });
});

describe("the checklist by page", () => {
  it("lists each item once, under the page that fixes it", () => {
    const d = blankDam();
    const a = analyze(d);
    const by = pageChecklist(stepChecklist(d, a, a), d);
    const keys = Object.values(by).flat().map((i) => i.key);
    assert.equal(new Set(keys).size, keys.length, "no item twice");
    assert.ok(by.dam.some((i) => i.kind === "missing"), "missing inputs are on the Dam page");
    assert.ok(!by.dam.some((i) => i.key.startsWith("waits-")), "Guided setup's repeat of the missing inputs is left out");
    assert.ok(by.run.some((i) => i.key === "todo-report"), "Not classified is on the Run page");
    assert.deepEqual(by.report, []);
    assert.equal(partForFix(by.run.find((i) => i.key === "todo-report")!), "run");
    assert.equal(partForFix(by.dam[0]), null);
  });

  it("drops the to-dos a plugin run made moot", () => {
    const d = { ...sample(), outline: undefined, resultsOfRecord: undefined } as DamRecord;
    const a = analyze(d);
    const open = pageChecklist(stepChecklist(d, a, a), d);
    assert.ok(open.quick.some((i) => i.key === "todo-flood"));
    assert.ok(open.results.some((i) => i.key === "todo-results"));
    const c = classed(d);
    const done = pageChecklist(stepChecklist(c, a, a), c);
    assert.ok(!done.quick.some((i) => i.kind === "todo"));
    assert.ok(!done.results.some((i) => i.key === "todo-results"));
    assert.ok(!done.run.some((i) => i.key === "todo-report"));
  });
});

describe("the desk uses the pages", () => {
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  it("the step line and the status bar read pages.ts, and the old tabs and side panels are gone", () => {
    const chrome = read("../../components/crest/DeskChrome.tsx");
    for (const a of ["PAGES.map", "pageState(", "pageProgress(", 'aria-label="Steps"', 'aria-current={on ? "step" : undefined}']) assert.ok(chrome.includes(a), a);
    assert.ok(!chrome.includes('role="tablist"'));
    const desk = read("../../components/crest/desk.tsx");
    for (const gone of ["DeskTabs", "StepRail", "InspectorPanel", "Hide side panels", "SituationStrip"]) assert.ok(!desk.includes(gone), gone);
    for (const a of ["<StepLine", "<ChecksLine", "<StartPage", "pageChecklist("]) assert.ok(desk.includes(a), a);
  });
  it("Settings, About, Batch and the start page are dialogs that Escape closes", () => {
    const dialog = read("../../components/crest/Dialog.tsx");
    for (const a of ['role="dialog"', 'aria-modal="true"', "wizardEscapeCancels"]) assert.ok(dialog.includes(a), a);
    assert.ok(read("../../components/crest/SettingsPanel.tsx").includes("<Dialog"));
    const desk = read("../../components/crest/desk.tsx");
    for (const a of ['testId="batch-dialog"', 'testId="desk-about"', 'testId="start-page"']) assert.ok(desk.includes(a), a);
  });
  it("the Run step leads with Run and its progress, with the rule choice on it", () => {
    const desk = read("../../components/crest/desk.tsx");
    const panel = desk.slice(desk.indexOf('id="handoff-panel"'));
    const at = (t: string) => {
      const i = panel.indexOf(t);
      assert.ok(i >= 0, t);
      return i;
    };
    assert.ok(at('data-testid="run-all"') < at("<ReadinessList"), "Run comes before the readiness rows");
    assert.ok(at('data-testid="handoff-running"') < at("<ReadinessList"), "progress comes before the readiness rows");
    assert.ok(at("{rules}") < at('data-testid="handoff-one-step"'), "the rule choice is on the Run step, above the rarely used parts");
    assert.ok(desk.includes('data-testid="run-rules"'));
  });
  it("the part of the Report step and the views last used are kept for each dam, as the step is", () => {
    const store = read("../../components/crest/page-store.ts");
    assert.match(store, /byDam: Record<string, DamViews>/);
    assert.ok(!/setState\(\{ part \}\)/.test(store), "no window-wide part");
    const desk = read("../../components/crest/desk.tsx");
    assert.match(desk, /const part = useReportPart\(\);/);
    assert.match(desk, /rememberView\(page\.id, view\.key\), \[activeId, page\.id, view\.key\]/);
  });
});
