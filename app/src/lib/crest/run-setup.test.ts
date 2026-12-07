// Run setup (run-setup.ts; field test 2026-12-01): the readiness checklist's rows, the model panel's rules, the Download
// DEM dialog's estimate, the units hint, the Run chain and the per-dam fields with the one-time move to Boann.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { runBlockers } from "./checklist.ts";
import {
  aoiBox,
  aoiPastDem,
  bearingValue,
  chainAfter,
  customMiles,
  damRow,
  DEFAULT_RUN_FIELDS,
  demEstimate,
  enginesRow,
  fixButton,
  guessUnits,
  LARGE_DEM_CELLS,
  migrationNote,
  modelOptionProblem,
  modelRow,
  newChain,
  outputRow,
  parseRunFields,
  parseRunFieldsMap,
  pathWarnings,
  qgisRow,
  runDisabledReason,
  terrainRow,
  TR60_REASON,
  unitsHint,
  type DemCheck,
  type EnginesInfo,
  type ModelState,
} from "./run-setup.ts";
import { blankDam, SAMPLE_DAMS } from "./samples.ts";
import type { DamRecord } from "./types.ts";

const sample = (): DamRecord => structuredClone(SAMPLE_DAMS[0]);
const empty = (): DamRecord => ({ ...blankDam(), heightFt: NaN, storageAcFt: NaN, crestFt: NaN, streambedFt: NaN, statedDatum: "" });

const ENGINES = (o: Partial<{ boann: boolean; lisflood: boolean; anuga: boolean | null; checking: boolean; hecras: boolean }> = {}): EnginesInfo => ({
  boann: { ok: o.boann ?? true, plugins: { DamSafety_Runner: "3.44.0" }, problem: o.boann === false ? "Boann needs DamSafety_Runner 3.44.0" : null },
  lisflood: { found: o.lisflood ?? true, ok: o.lisflood ?? true, path: "C:\\ds\\s\\bin\\lisflood.exe", problem: o.lisflood === false ? "LISFLOOD-FP is not installed on this computer" : null, fix: o.lisflood === false ? "install_lisflood" : null },
  anuga: { found: o.anuga !== false, ok: o.anuga === undefined ? true : o.anuga, checking: o.checking ?? false, problem: o.anuga === false ? "ANUGA is not installed on this computer" : null },
  hecras: { versions: o.hecras ? ["6.5"] : [], usable: o.hecras ?? false, reason: o.hecras ? null : "the Runner's HEC-RAS tier needs Linux with Wine (NDBREACH_HECRAS_*) for now" },
});

const CHECK = (o: Partial<DemCheck> = {}): DemCheck => ({
  ok: true,
  path: "C:\\dem\\nd.vrt",
  value: 325.05,
  value_m: null,
  units: null,
  guess: null,
  crs: "EPSG:26914",
  extent_lonlat: [-98, 46, -97, 47],
  cell: 1,
  problem: "",
  ...o,
});

const STATE = (o: Partial<ModelState> = {}): ModelState => ({ model: "boann", solver: "fast", purpose: "screening", units: "auto", ...o });

describe("readiness: QGIS & profile", () => {
  it("says timed out, distinctly from missing, and offers Check again", () => {
    const slow = qgisRow({ server: true, profile: "nd", check: { ok: false, found: 2, total: 4, missing: [], slow: ["nddam:runchain", "ndbreach:rundam"], at: "" } });
    assert.equal(slow.tone, "amber");
    assert.match(slow.text, /^Timed out — check again/);
    assert.match(slow.text, /not missing/);
    assert.deepEqual(slow.fixes.map((f) => f.label), ["Check again"]);
    const missing = qgisRow({ server: true, profile: "nd", check: { ok: false, found: 3, total: 4, missing: ["ndhazard:classify"], slow: ["nddam:runchain"], at: "" } });
    assert.equal(missing.tone, "red");
    assert.match(missing.text, /1 plugin algorithm missing: ndhazard:classify/);
    assert.match(missing.lines[0].text, /Timed out \(not missing\): nddam:runchain/);
  });

  it("is green after a passing check, names the profile, and red without a desk server", () => {
    const ok = qgisRow({ server: true, profile: "nd", check: { ok: true, found: 4, total: 4, missing: [], at: "" } });
    assert.equal(ok.tone, "green");
    assert.match(ok.text, /ND \(the DWR DamSafety plugins\)/);
    assert.equal(qgisRow({ server: true, profile: "us", check: null }).tone, "amber");
    assert.equal(qgisRow({ server: false, profile: "us", check: null }).tone, "red");
    assert.equal(qgisRow({ server: true, profile: "us", check: { ok: false, found: 0, total: 0, missing: [], at: "" } }).tone, "red");
  });
});

describe("readiness: Engines", () => {
  it("lists all four engines and takes its tone from the chosen model", () => {
    const r = enginesRow({ engines: ENGINES({ lisflood: false, anuga: false }), model: "boann", profile: "nd", server: true });
    assert.equal(r.tone, "green");
    assert.deepEqual(r.lines.map((l) => l.text.split(":")[0]), ["Boann", "LISFLOOD-FP", "ANUGA", "HEC-RAS"]);
    assert.deepEqual(r.fixes.map((f) => f.label), ["Install LISFLOOD-FP", "Locate LISFLOOD-FP…", "Install ANUGA", "Locate ANUGA…"]);
    assert.equal(enginesRow({ engines: ENGINES({ boann: false }), model: "boann", profile: "nd", server: true }).tone, "red");
    // e2e 2026-12-01: Boann cannot run on this PC (no CPU build, no compiler) but LISFLOOD-FP is there: offer it first.
    assert.deepEqual(enginesRow({ engines: ENGINES({ boann: false }), model: "boann", profile: "nd", server: true }).fixes[0], { label: "Use LISFLOOD-FP", action: { kind: "model", model: "lisflood" } });
    // A plain QGIS install: the plugins folder is not known, so Boann is not checked (amber), not missing.
    const unknown = ENGINES();
    unknown.boann = { ok: null, plugins: {}, problem: "the QGIS profile's plugins folder is not known here; a run says whether Boann runs" };
    assert.equal(enginesRow({ engines: unknown, model: "boann", profile: "us", server: true }).tone, "amber");
  });

  it("a missing LISFLOOD-FP stops the ND Runner (red) but only warns in the DamIT profile", () => {
    assert.equal(enginesRow({ engines: ENGINES({ lisflood: false }), model: "lisflood", profile: "nd", server: true }).tone, "red");
    assert.equal(enginesRow({ engines: ENGINES({ lisflood: false }), model: "lisflood", profile: "us", server: true }).tone, "amber");
  });

  it("ANUGA: checking is amber, missing is red for the ANUGA tier", () => {
    assert.equal(enginesRow({ engines: ENGINES({ anuga: null, checking: true }), model: "anuga", profile: "nd", server: true }).tone, "amber");
    assert.equal(enginesRow({ engines: ENGINES({ anuga: false }), model: "anuga", profile: "nd", server: true }).tone, "red");
    assert.equal(enginesRow({ engines: ENGINES(), model: "anuga", profile: "nd", server: true }).tone, "green");
  });

  it("HEC-RAS that is not usable is red with its reason", () => {
    const r = enginesRow({ engines: ENGINES({ hecras: false }), model: "hecras", profile: "nd", server: true });
    assert.equal(r.tone, "red");
    assert.match(r.text, /Linux with Wine/);
    assert.equal(enginesRow({ engines: null, model: "boann", profile: "nd", server: true }).tone, "amber");
  });
});

describe("readiness: Dam", () => {
  it("lists runBlockers with their Fix targets and is red while any is there", () => {
    const d = empty();
    const r = damRow(d);
    assert.equal(r.tone, "red");
    const items = runBlockers(d);
    assert.ok(items.length > 0);
    assert.deepEqual(
      r.fixes.slice(0, items.length).map((f) => f.action),
      items.map((i) => ({ kind: "focus", step: i.step, target: i.target })),
    );
  });

  it("a ready sample is not red", () => {
    const d = sample();
    assert.equal(runBlockers(d).length, 0);
    assert.notEqual(damRow(d).tone, "red");
  });
});

describe("readiness: Terrain and the units hint", () => {
  it("a DEM without a unit: value at the dam, looks like metres, one-click Use Metres", () => {
    const hint = unitsHint(CHECK({ value: 325.05 }), 1071);
    assert.equal(hint?.text, "value at the dam: 325.05 → looks like metres (crest 1,071 ft = 326.4 m) — use Metres");
    assert.equal(hint?.units, "meters");
    const r = terrainRow({ terrain: { kind: "local", path: "C:\\dem\\nd.vrt" }, check: CHECK(), units: "auto", crestFt: 1071 });
    assert.equal(r.tone, "amber");
    assert.deepEqual(r.fixes[0], { label: "Use Metres", action: { kind: "units", units: "meters" } });
    assert.equal(guessUnits(1066.4, 1071), "feet");
    assert.equal(guessUnits(500, 1071), null);
    assert.equal(unitsHint(CHECK({ units: "meters" }), 1071), null);
  });

  it("a DEM the server could not read is red with its problem, and offers Download DEM and Change", () => {
    const r = terrainRow({
      terrain: { kind: "local", path: "D:\\ND_1m.vrt" },
      check: CHECK({ ok: false, problem: "a source file is missing: E:\\tiles\\a.tif; plug in the drive or choose another DEM" }),
      units: "meters",
    });
    assert.equal(r.tone, "red");
    assert.match(r.text, /plug in the drive/);
    assert.deepEqual(r.fixes.map((f) => f.label), ["Download DEM…", "Change…"]);
  });

  it("green with a tagged DEM, amber when the chosen units disagree or the downstream area reaches past it", () => {
    const tagged = CHECK({ units: "meters", value_m: 325.05 });
    assert.equal(terrainRow({ terrain: { kind: "local", path: "x.tif" }, check: tagged, units: "auto" }).tone, "green");
    const wrong = terrainRow({ terrain: { kind: "local", path: "x.tif" }, check: tagged, units: "feet" });
    assert.equal(wrong.tone, "amber");
    assert.match(wrong.text, /DEM says metres but Units: Feet/);
    const past = terrainRow({ terrain: { kind: "local", path: "x.tif" }, check: tagged, units: "auto", aoi: [-97.5, 46.5, -96.5, 46.8] });
    assert.equal(past.tone, "amber");
    assert.ok(past.lines.some((l) => /extends past this DEM/.test(l.text)));
    assert.equal(aoiPastDem([-97.5, 46.5, -97.2, 46.8], [-98, 46, -97, 47]), false);
  });

  it("3DEP is amber (the flood model needs a file) and says it applies to all dams", () => {
    const r = terrainRow({ terrain: { kind: "3dep" }, check: null, units: "auto" });
    assert.equal(r.tone, "amber");
    assert.match(r.text, /applies to all dams/);
    assert.equal(r.fixes[0].action.kind, "download-dem");
  });
});

describe("model panel rules", () => {
  it("Final needs LISFLOOD-FP, the ANUGA tier or Boann FV1, a stated datum and known DEM units", () => {
    const d = { ...sample(), statedDatum: "" as const };
    const r = modelRow({ state: STATE({ purpose: "final" }), dam: d, engines: ENGINES(), demCheck: CHECK(), terrain: { kind: "local", path: "x" }, crestFt: 1071 });
    assert.equal(r.tone, "red");
    assert.match(r.text, /^Final needs LISFLOOD-FP, the ANUGA tier or Boann's shock-capturing solver \(FV1\)/);
    assert.equal(r.lines.length, 2);
    assert.ok(r.fixes.some((f) => f.label === "Use LISFLOOD-FP"));
    assert.ok(r.fixes.some((f) => f.action.kind === "focus" && f.action.target === '[data-fix="statedDatum"]'));
    assert.ok(r.fixes.some((f) => f.label === "Use Metres"));
    const ok = modelRow({
      state: STATE({ purpose: "final", model: "lisflood" }),
      dam: { ...sample(), statedDatum: "NAVD88" },
      engines: ENGINES(),
      demCheck: CHECK({ units: "meters" }),
      terrain: { kind: "local", path: "x" },
    });
    assert.equal(ok.tone, "green");
    assert.match(ok.text, /^Final: LISFLOOD-FP only/);
    // Boann's shock-capturing solver (FV1) is a final run; Boann fast is not
    const fv1 = (solver: string) =>
      modelRow({
        state: STATE({ purpose: "final", model: "boann", solver }),
        dam: { ...sample(), statedDatum: "NAVD88" },
        engines: ENGINES(),
        demCheck: CHECK({ units: "meters" }),
        terrain: { kind: "local", path: "x" },
      });
    assert.equal(fv1("shock").tone, "green");
    assert.equal(fv1("fast").tone, "red");
    // Units chosen by hand count as known, even when the DEM carries none.
    assert.equal(
      modelRow({ state: STATE({ purpose: "final", model: "anuga", units: "feet" }), dam: { ...sample(), statedDatum: "NAVD88" }, engines: ENGINES(), demCheck: CHECK(), terrain: { kind: "local", path: "x" } }).tone,
      "green",
    );
  });

  it("Screening runs on Boann; the height-multiple breach and an unusable HEC-RAS grey the flood model out", () => {
    assert.equal(modelRow({ state: STATE(), dam: sample(), engines: ENGINES(), demCheck: null, terrain: { kind: "3dep" } }).tone, "green");
    const tr60 = { ...sample(), method: "tr60" as const };
    const r = modelRow({ state: STATE(), dam: tr60, engines: ENGINES(), demCheck: null, terrain: { kind: "3dep" } });
    assert.equal(r.tone, "red");
    assert.equal(r.text, TR60_REASON);
    assert.deepEqual(r.fixes[0].action, { kind: "focus", step: "breach", target: '[data-fix="method"]' });
    assert.match(modelOptionProblem({ value: "hecras", engines: ENGINES(), method: "froehlich" }) ?? "", /Linux with Wine/);
    assert.equal(modelOptionProblem({ value: "hecras", engines: ENGINES({ hecras: true }), method: "froehlich" }), null);
    assert.equal(modelOptionProblem({ value: "boann", engines: ENGINES(), method: "froehlich" }), null);
    // The server refuses it too (qgis_run.run_model).
    const py = readFileSync(new URL("../../../desktop/damit_desktop/qgis_run.py", import.meta.url), "utf8");
    assert.match(py, /if _method_key\(dam\)\[0\] == "tr60":/);
  });
});

describe("readiness: Output and Run", () => {
  it("warns on Windows paths with spaces or long paths; red when the folder cannot be written", () => {
    assert.equal(pathWarnings("C:\\Users\\Pierre D\\DamITDams", true).length, 1);
    assert.equal(pathWarnings("C:\\Users\\Pierre D\\DamITDams", false).length, 0);
    assert.match(pathWarnings("C:\\" + "a".repeat(90), true)[0], /long/);
    const spaced = outputRow({ work: { path: "C:\\Users\\Pierre D\\DamITDams", writable: true, problem: "", warnings: [] }, typed: "", windows: true, server: true });
    assert.equal(spaced.tone, "amber");
    assert.equal(outputRow({ work: { path: "C:\\dams", writable: true, problem: "", warnings: [] }, typed: "", windows: true, server: true }).tone, "green");
    assert.equal(outputRow({ work: { path: "", writable: false, problem: "the work folder must be inside C:\\dams", warnings: [] }, typed: "x", windows: true, server: true }).tone, "red");
  });

  it("Run is disabled with the first red row's reason", () => {
    const rows = [
      qgisRow({ server: true, profile: "us", check: null }),
      damRow(empty()),
      modelRow({ state: STATE(), dam: { ...sample(), method: "tr60" }, engines: ENGINES(), demCheck: null, terrain: { kind: "3dep" } }),
    ];
    assert.match(runDisabledReason(rows) ?? "", /^Dam: /);
    assert.equal(runDisabledReason([qgisRow({ server: true, profile: "us", check: null })]), null);
  });

  it("the chain goes on after a done or partial step and skips the rest after a failure", () => {
    let steps = newChain();
    assert.deepEqual(steps.map((s) => `${s.n}. ${s.label}`), ["1. Write folder", "2. Screening", "3. Flood model", "4. Classify"]);
    let r = chainAfter(steps, 0, { ok: true, cancelled: false, partial: false }, "log 1", 2);
    assert.ok(r.next);
    steps = r.steps;
    r = chainAfter(steps, 1, { ok: false, cancelled: false, partial: true }, "log 2", 60);
    assert.ok(r.next);
    assert.equal(r.steps[1].status, "partial");
    r = chainAfter(r.steps, 2, { ok: false, cancelled: false, partial: false }, "no LISFLOOD-FP", 5);
    assert.equal(r.next, false);
    assert.deepEqual(r.steps.map((s) => s.status), ["done", "partial", "failed", "skipped"]);
    assert.equal(r.steps[2].log, "no LISFLOOD-FP");
  });

  it("a flood model stopped on a missing engine offers the matching button", () => {
    assert.equal(fixButton("install_lisflood")?.label, "Install LISFLOOD-FP");
    assert.equal(fixButton("install_anuga")?.label, "Install ANUGA");
    assert.deepEqual(fixButton("choose_engine")?.action, { kind: "model", model: "boann" });
    assert.deepEqual(fixButton("choose_lisflood")?.action, { kind: "model", model: "lisflood" });
    assert.equal(fixButton(""), null);
  });
});

describe("Download DEM estimate", () => {
  it("15 mi at 10 m (the default) is about 23 M cells, 93 MB, 25 requests, no warning", () => {
    const e = demEstimate({ area: { kind: "buffer", mi: 15 }, cellM: 10 });
    assert.equal(Math.ceil(e.widthM / 10), 4829);
    assert.equal(e.cells, 4829 * 4829);
    assert.equal(Math.round(e.mb), 93);
    assert.equal(e.requests, 25);
    assert.equal(e.warning, null);
  });

  it("warns above 50 M cells (1 m lidar tiles over 15 mi)", () => {
    const e = demEstimate({ area: { kind: "buffer", mi: 15 }, cellM: 1 });
    assert.ok(e.cells > LARGE_DEM_CELLS);
    assert.match(e.warning ?? "", /M cells/);
    assert.equal(demEstimate({ area: { kind: "buffer", mi: 5 }, cellM: 3 }).warning, null);
  });

  it("Auto uses the drawn downstream area and the dam plus 1 km, else the 15 mi buffer", () => {
    const d = sample();
    d.lat = 46.85;
    d.lon = -97.4;
    d.geometry = {
      ...(d.geometry ?? {}),
      aoi: { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[-97.4, 46.85], [-97.3, 46.85], [-97.3, 46.8], [-97.4, 46.8], [-97.4, 46.85]]] } },
    };
    const box = aoiBox(d);
    assert.deepEqual(box, [-97.4, 46.8, -97.3, 46.85]);
    const e = demEstimate({ area: { kind: "auto" }, cellM: 10, lat: d.lat, lon: d.lon, aoi: box });
    assert.ok(e.widthM > 9000 && e.widthM < 10000, String(e.widthM));
    assert.match(e.areaText, /drawn downstream area/);
    const none = demEstimate({ area: { kind: "auto" }, cellM: 10, lat: 46.85, lon: -97.4, aoi: null });
    assert.match(none.areaText, /15 mi/);
    assert.equal(customMiles("12.5"), 12.5);
    assert.equal(customMiles("0"), null);
    assert.equal(bearingValue(""), null);
    assert.equal(bearingValue("-90"), 270);
  });
});

describe("per-dam run fields", () => {
  it("moves an old LISFLOOD-FP or built-in choice to Boann once, with a note", () => {
    const old = parseRunFields({ model: "lisflood", maxRuns: "4" });
    assert.equal(old.model, "boann");
    assert.equal(old.migratedFrom, "lisflood");
    assert.equal(old.maxRuns, "4");
    assert.match(migrationNote(old) ?? "", /^Default engine is now Boann; your earlier choice was LISFLOOD-FP only/);
    assert.equal(parseRunFields({ model: "builtin" }).migratedFrom, "builtin");
    // Saved since (v 2): the choice stays.
    const kept = parseRunFields({ ...old, v: 2, model: "lisflood", migratedFrom: undefined });
    assert.equal(kept.model, "lisflood");
    assert.equal(kept.migratedFrom, undefined);
    assert.equal(migrationNote(kept), null);
    assert.equal(parseRunFields({ model: "anuga" }).model, "anuga");
  });

  it("drops what it does not know and keeps the rest per dam", () => {
    const m = parseRunFieldsMap({ a: { model: "nope", purpose: "final", depth: "C:\\d.tif", junk: 1 }, b: 7 });
    assert.equal(m.a.model, "boann");
    assert.equal(m.a.purpose, "final");
    assert.equal(m.a.depth, "C:\\d.tif");
    assert.equal((m.a as Record<string, unknown>).junk, undefined);
    assert.deepEqual(m.b, DEFAULT_RUN_FIELDS);
    assert.deepEqual(parseRunFieldsMap(null), {});
  });
});
