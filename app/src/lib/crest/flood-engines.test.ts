// The hand-off panel's engine choices (flood-engines.ts): Boann is offered, the defaults stay as they were.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { DEFAULT_FLOOD_MODEL, DEFAULT_SCREEN_ENGINE, FLOOD_MODELS, SCREEN_ENGINES, screenEngineValue } from "./flood-engines.ts";

describe("hand-off engine choices", () => {
  it("keeps LISFLOOD-FP the flood model default and appends Boann after the old choices", () => {
    assert.equal(DEFAULT_FLOOD_MODEL, "lisflood");
    assert.equal(FLOOD_MODELS[0].value, DEFAULT_FLOOD_MODEL);
    assert.deepEqual(
      FLOOD_MODELS.map((o) => o.value),
      ["lisflood", "anuga", "hecras", "builtin", "boann"],
    );
    assert.match(FLOOD_MODELS.find((o) => o.value === "boann")!.label, /^Boann/);
  });

  it("offers the same flood models the desk server knows (qgis_run.py MODELS)", () => {
    const py = readFileSync(new URL("../../../desktop/damit_desktop/qgis_run.py", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const block = py.slice(py.indexOf("MODELS = {"), py.indexOf("\n}\n", py.indexOf("MODELS = {")));
    const keys = [...block.matchAll(/^ {4}"([a-z]+)": \(/gm)].map((m) => m[1]);
    assert.deepEqual(keys, FLOOD_MODELS.map((o) => o.value));
  });

  it("keeps the screener's built-in engine the screening default, with Boann the one other choice", () => {
    assert.equal(DEFAULT_SCREEN_ENGINE, "builtin");
    assert.deepEqual(
      SCREEN_ENGINES.map((o) => o.value),
      ["builtin", "boann"],
    );
    assert.equal(SCREEN_ENGINES[0].value, DEFAULT_SCREEN_ENGINE);
  });

  it("sends boann only when Boann is chosen", () => {
    assert.equal(screenEngineValue("boann"), "boann");
    for (const v of ["builtin", "", "gpu", "Boann"]) assert.equal(screenEngineValue(v), "builtin");
  });

  it("the hand-off panel starts on the defaults and sends the screening engine with the screen job only", () => {
    const desk = readFileSync(new URL("../../components/crest/desk.tsx", import.meta.url), "utf8");
    const state = desk.slice(desk.indexOf("const handoff = {"), desk.indexOf("let handoffTimer"));
    assert.match(state, /model: DEFAULT_FLOOD_MODEL,/);
    assert.match(state, /screenEngine: DEFAULT_SCREEN_ENGINE,/);
    assert.match(desk, /screenEngine: path === "\/api\/screen" \? screenEngineValue\(handoff\.screenEngine\) : undefined,/);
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
