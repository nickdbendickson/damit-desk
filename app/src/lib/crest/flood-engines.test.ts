// The hand-off panel's engine choices (flood-engines.ts): Boann first and the default (PierreD, 2026-12-01: "default to
// boann"), LISFLOOD-FP next for final classifications, the built-in screening engine still selectable.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  BOANN_SOLVERS,
  DEFAULT_BOANN_SOLVER,
  DEFAULT_FLOOD_MODEL,
  DEFAULT_SCREEN_ENGINE,
  FLOOD_MODELS,
  SCREEN_ENGINES,
  boannSolverValue,
  defaultCellM,
  finalModelOk,
  floodRoute,
  floodRunSummary,
  runSetting,
  screenEngineValue,
} from "./flood-engines.ts";

describe("hand-off engine choices", () => {
  it("makes Boann the flood model default, first, with LISFLOOD-FP only next", () => {
    assert.equal(DEFAULT_FLOOD_MODEL, "boann");
    assert.equal(FLOOD_MODELS[0].value, DEFAULT_FLOOD_MODEL);
    assert.deepEqual(
      FLOOD_MODELS.map((o) => o.value),
      ["boann", "lisflood", "anuga", "hecras", "builtin"],
    );
    assert.match(FLOOD_MODELS[0].label, /^Boann \(fast screening engine: LISFLOOD-FP's ACC scheme on the GPU or CPU\)$/);
    assert.match(FLOOD_MODELS[1].label, /^LISFLOOD-FP only \(the engine for final classifications\)$/);
  });

  it("offers the same flood models the desk server knows (qgis_run.py MODELS)", () => {
    const py = readFileSync(new URL("../../../desktop/damit_desktop/qgis_run.py", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const block = py.slice(py.indexOf("MODELS = {"), py.indexOf("\n}\n", py.indexOf("MODELS = {")));
    const keys = [...block.matchAll(/^ {4}"([a-z]+)": \(/gm)].map((m) => m[1]);
    assert.deepEqual(keys, FLOOD_MODELS.map((o) => o.value));
  });

  it("makes Boann the screening default, with the screener's built-in engine still a choice", () => {
    assert.equal(DEFAULT_SCREEN_ENGINE, "boann");
    assert.deepEqual(
      SCREEN_ENGINES.map((o) => o.value),
      ["boann", "builtin"],
    );
    assert.equal(SCREEN_ENGINES[0].value, DEFAULT_SCREEN_ENGINE);
    assert.match(SCREEN_ENGINES[0].label, /^Boann/);
  });

  it("sends builtin only when the built-in engine is chosen, else boann (as the server reads it)", () => {
    assert.equal(screenEngineValue("builtin"), "builtin");
    for (const v of ["boann", "", "gpu", "Builtin"]) assert.equal(screenEngineValue(v), "boann");
    const py = readFileSync(new URL("../../../desktop/damit_desktop/layers.py", import.meta.url), "utf8");
    assert.match(py, /return "builtin" if str\(value or ""\)\.strip\(\)\.lower\(\) == "builtin" else "boann"/);
  });

  it("the hand-off panel starts on the defaults and sends the screening engine with the screen job only", () => {
    const desk = readFileSync(new URL("../../components/crest/desk.tsx", import.meta.url), "utf8");
    // Run setup (2026-12-01): the fields are per dam (run-setup.ts DEFAULT_RUN_FIELDS, run-store.ts), Boann first.
    const setup = readFileSync(new URL("./run-setup.ts", import.meta.url), "utf8");
    const defaults = setup.slice(setup.indexOf("export const DEFAULT_RUN_FIELDS"), setup.indexOf("};", setup.indexOf("export const DEFAULT_RUN_FIELDS")));
    assert.match(defaults, /model: DEFAULT_FLOOD_MODEL,/);
    assert.match(defaults, /screenEngine: DEFAULT_SCREEN_ENGINE,/);
    // the screening and its Re-run from a step (field test 2026-12-01)
    assert.match(desk, /screenEngine: path === "\/api\/screen" \|\| path === "\/api\/rerun_from" \? screenEngineValue\(fields\.screenEngine\) : undefined,/);
    assert.match(desk, /FLOOD_MODELS\.map\(/);
    assert.match(desk, /SCREEN_ENGINES\.map\(/);
  });

  it("suggests Boann on the screening hold card only after a time limit", () => {
    // A failed screening (possibly a Boann one that could not run) is not told to choose Boann.
    const desk = readFileSync(new URL("../../components/crest/desk.tsx", import.meta.url), "utf8");
    const card = desk.slice(desk.indexOf("function ScreeningState("), desk.indexOf("function ScreenStep("));
    assert.match(card, /r\.reason === "time limit"\s*\?\s*"choose Boann as the screening flood engine/);
    assert.equal(card.match(/choose Boann/g)?.length, 1);
  });
});

describe("Boann solver and run settings", () => {
  it("offers the server's Boann solvers with fast the default", () => {
    assert.equal(DEFAULT_BOANN_SOLVER, "fast");
    assert.equal(BOANN_SOLVERS[0].value, DEFAULT_BOANN_SOLVER);
    const py = readFileSync(new URL("../../../desktop/damit_desktop/qgis_run.py", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const block = py.slice(py.indexOf("BOANN_SOLVERS = {"), py.indexOf("\n}\n", py.indexOf("BOANN_SOLVERS = {")));
    const keys = [...block.matchAll(/^ {4}"([a-z]+)": \(/gm)].map((m) => m[1]);
    assert.deepEqual(keys, BOANN_SOLVERS.map((o) => o.value));
  });

  it("sends a listed solver, else fast", () => {
    for (const v of ["fast", "shock", "auto"]) assert.equal(boannSolverValue(v), v);
    // "subgrid" (Boann's retired sub-grid channel solver) is no longer offered: a saved one reads as fast
    for (const v of ["", "dg2", "Shock", "subgrid"]) assert.equal(boannSolverValue(v), "fast");
  });

  it("reads only positive numbers from the run-settings boxes", () => {
    assert.equal(runSetting("3"), 3);
    assert.equal(runSetting(" 48.5 "), 48.5);
    for (const v of ["", " ", "0", "-2", "abc"]) assert.equal(runSetting(v), undefined);
  });

  it("summarises what Run the flood model will run, with the Runner's defaults for blanks", () => {
    assert.equal(
      floodRunSummary({ model: "lisflood", solver: "fast" }),
      "LISFLOOD-FP only (the engine for final classifications) · 10 m cells · up to 6 runs · 96 h at most",
    );
    assert.match(floodRunSummary({ model: "unknown", solver: "fast" }), /^Boann, fast \(ACC\) · /);
    assert.equal(
      floodRunSummary({ model: "boann", solver: "shock", cellM: 4, maxRuns: 3, maxHr: 48 }),
      "Boann, shock-capturing (FV1) · 4 m cells · up to 3 runs · 48 h at most",
    );
    assert.match(floodRunSummary({ model: "boann", solver: "dg2" }), /^Boann, fast \(ACC\) · /);
    // the DWR Runner starts on 4 m cells (3.136.0); the DamIT Runner keeps 10 m
    assert.match(floodRunSummary({ model: "boann", solver: "fast", profile: "nd" }), / · 4 m cells · /);
    assert.match(floodRunSummary({ model: "boann", solver: "fast", route: "nd-cli" }), / · 4 m cells · /);
    assert.match(floodRunSummary({ model: "boann", solver: "fast", profile: "us" }), / · 10 m cells · /);
    assert.equal(defaultCellM("nd"), 4);
    assert.equal(defaultCellM("us"), 10);
  });

  it("final runs take LISFLOOD-FP, the ANUGA tier or Boann FV1", () => {
    assert.ok(finalModelOk("lisflood", "fast") && finalModelOk("anuga", "fast") && finalModelOk("boann", "shock"));
    for (const [m, s] of [["boann", "fast"], ["boann", "auto"], ["builtin", "fast"], ["hecras", "fast"]]) assert.ok(!finalModelOk(m, s), m + s);
  });

  it("the summary names the runner CLI route and what it does not take", () => {
    assert.equal(floodRoute({ profile: "nd", model: "boann" }), "rundam");
    assert.equal(floodRoute({ profile: "nd", model: "boann", pointX: 1, pointY: 2 }), "nd-cli");
    assert.equal(floodRoute({ profile: "nd", model: "lisflood", pointX: 1 }), "rundam");
    assert.equal(floodRoute({ profile: "us", model: "lisflood", pointX: 1, pointY: 2 }), "us-cli");
    assert.equal(floodRoute({ profile: "us", model: "boann", pointX: 1, pointY: 2 }), "rundam");
    assert.equal(
      floodRunSummary({ model: "boann", solver: "fast", cellM: 5, maxRuns: 3, maxHr: 48, route: "nd-cli" }),
      "Boann, fast (ACC) · 5 m cells · up to 3 runs · through the DWR runner CLI (Point X and Point Y), which sets its own longest duration",
    );
    assert.doesNotMatch(floodRunSummary({ model: "lisflood", solver: "fast", maxHr: 48, route: "us-cli" }), /48|runs/);
  });

  it("the panel sends the solver only with a Boann model job, and the run settings only with a model job", () => {
    const desk = readFileSync(new URL("../../components/crest/desk.tsx", import.meta.url), "utf8");
    const setup = readFileSync(new URL("./run-setup.ts", import.meta.url), "utf8");
    const defaults = setup.slice(setup.indexOf("export const DEFAULT_RUN_FIELDS"), setup.indexOf("};", setup.indexOf("export const DEFAULT_RUN_FIELDS")));
    assert.match(defaults, /boannSolver: DEFAULT_BOANN_SOLVER,/);
    assert.match(desk, /boannSolver: path === "\/api\/model" && fields\.model === "boann" \? boannSolverValue\(fields\.boannSolver\) : undefined,/);
    assert.match(desk, /run: path === "\/api\/model" \? \{ maxRuns: runSetting\(fields\.maxRuns\), durationMaxHr: runSetting\(fields\.durationMaxHr\) \} : undefined,/);
    assert.match(desk, /\{f\.model === "boann" \? \(/);
  });
});
