// New study wizard (study.ts; Boann complete-program review 2026-12-07): study templates, the accuracy dial, the
// pre-run checks and the Study row of the run panel, "click the dam".
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { analyze } from "./engine.ts";
import { recordFromFile } from "./desk-file.ts";
import { DEFAULT_RUN_FIELDS, LARGE_DEM_CELLS, runDisabledReason, type DemCheck } from "./run-setup.ts";
import { SAMPLE_DAMS } from "./samples.ts";
import {
  ACCURACY_PRESETS,
  accuracyOf,
  boxAreaMi2,
  DEFAULT_RIVER,
  DEFAULT_STORM,
  accuracyPatch,
  damsInView,
  distanceToLineM,
  nearestDam,
  parseRiver,
  parseStorm,
  parseStudy,
  riverShape,
  riverText,
  stormText,
  studyChecks,
  studyRecordPatch,
  studyRow,
  wizardEscapeCancels,
  wizardNextBlocked,
  type StudyChoice,
} from "./study.ts";
import type { DamRecord } from "./types.ts";

const sample = (): DamRecord => structuredClone(SAMPLE_DAMS[0]);
const CHECK = (o: Partial<DemCheck> = {}): DemCheck => ({
  ok: true,
  path: "/dem/nd.vrt",
  value: 326,
  value_m: 326,
  units: "meters",
  crs: "EPSG:26914",
  extent_lonlat: [-98, 46, -96, 48],
  cell: 1,
  problem: "",
  ...o,
});
const RAIN = {
  source: "NOAA Atlas 14",
  durations: ["6-hr", "12-hr", "24-hr", "2-day", "3-day"],
  ari: [10, 25, 50, 100],
  depthIn: [
    [2, 2.5, 2.9, 3.3],
    [2.3, 2.8, 3.3, 3.8],
    [2.6, 3.2, 3.8, 4.3],
    [2.9, 3.6, 4.2, 4.8],
    [3.1, 3.8, 4.4, 5.0],
  ],
};
const SUNNY: StudyChoice = { type: "sunny", accuracy: "everyday" };
const checks = (dam: DamRecord, o: Partial<Parameters<typeof studyChecks>[0]> = {}) =>
  studyChecks({ dam, study: SUNNY, analysis: analyze(dam), cellM: 4, demCheck: CHECK(), aoi: null, ...o });

describe("accuracy dial", () => {
  it("Screen, Everyday and Final are Boann ACC 10 m, ACC 4 m and FV1 4 m (DWR #658 presets, desk #43 defaults)", () => {
    assert.deepEqual(
      Object.values(ACCURACY_PRESETS).map((p) => [p.accuracy, p.model, p.solver, p.cellM, p.purpose]),
      [
        ["screen", "boann", "fast", 10, "screening"],
        ["everyday", "boann", "fast", 4, "screening"],
        ["final", "boann", "shock", 4, "final"],
      ],
    );
  });
  it("a dial position round-trips through the run fields", () => {
    for (const a of ["screen", "everyday", "final"] as const) {
      const p = accuracyPatch(a);
      assert.equal(accuracyOf({ ...DEFAULT_RUN_FIELDS, ...p.fields }, p.cellM, 10), a);
    }
  });
  it("a blank cell size reads as the Runner default; Final on 2 m is still Final; anything else is custom", () => {
    assert.equal(accuracyOf({ model: "boann", boannSolver: "fast", purpose: "screening" }, undefined, 4), "everyday");
    assert.equal(accuracyOf({ model: "boann", boannSolver: "fast", purpose: "screening" }, undefined, 10), "screen");
    assert.equal(accuracyOf({ model: "boann", boannSolver: "shock", purpose: "final" }, 2, 4), "final");
    assert.equal(accuracyOf({ model: "lisflood", boannSolver: "fast", purpose: "final" }, 4, 4), "custom");
    assert.equal(accuracyOf({ model: "boann", boannSolver: "fast", purpose: "screening" }, 6, 4), "custom");
    assert.equal(accuracyOf({ model: "boann", boannSolver: "shock", purpose: "screening" }, 4, 4), "custom");
  });
});

describe("study on the record", () => {
  it("Create study sets the study, the template's failure mode and the dial's cell size", () => {
    const d = sample();
    const p = studyRecordPatch(d, { type: "pmf", accuracy: "screen" });
    assert.deepEqual(p.study, { type: "pmf", accuracy: "screen" });
    assert.equal(p.failureMode, "overtopping");
    assert.equal(p.lisflood?.cellSizeM, 10);
    assert.equal(studyRecordPatch(d, SUNNY).failureMode, "piping");
  });
  it("parseStudy keeps only known types and dial positions", () => {
    assert.deepEqual(parseStudy({ type: "sunny", accuracy: "final", createdUtc: "2026-12-07T18:00:00Z", x: 1 }), {
      type: "sunny",
      accuracy: "final",
      createdUtc: "2026-12-07T18:00:00Z",
    });
    assert.equal(parseStudy({ type: "tsunami", accuracy: "final" }), undefined);
    assert.equal(parseStudy({ type: "sunny", accuracy: "max" }), undefined);
    assert.equal(parseStudy("sunny"), undefined);
  });
  it("a desk file keeps the study", () => {
    const d = { ...sample(), study: { type: "sunny", accuracy: "final" } };
    const r = recordFromFile(JSON.parse(JSON.stringify(d)));
    assert.deepEqual(r?.study, { type: "sunny", accuracy: "final" });
  });
});

describe("pre-run checks", () => {
  it("the sample dam on Everyday passes", () => {
    assert.deepEqual(checks(sample()), []);
    const row = studyRow({ dam: sample(), study: SUNNY, analysis: analyze(sample()), cellM: 4, demCheck: CHECK(), aoi: null });
    assert.equal(row.tone, "green");
    assert.match(row.text, /Dam break, sunny day · Everyday: pre-run checks passed/);
  });
  it("a river study needs a DEM and a peak flow, and skips the breach checks", () => {
    const river = { type: "river" as const, accuracy: "final" as const, river: { ...DEFAULT_RIVER } };
    const c = checks(sample(), { study: river, cellM: 1000 });
    assert.equal(c.find((x) => x.id === "river-peak")?.tone, "red");
    assert.equal(c.find((x) => x.id === "breach-cells"), undefined);
    assert.deepEqual(checks(sample(), { study: { ...river, river: { peakCfs: 5000, tpHr: 6, baseCfs: 100 } } }), []);
    const noDem = checks(sample(), { study: { ...river, river: { peakCfs: 5000, tpHr: 6, baseCfs: 0 } }, demCheck: CHECK({ ok: false }) });
    assert.equal(noDem.find((x) => x.id === "river-dem")?.tone, "red");
  });
  it("the river hydrograph: its length and volume match the server's, and it reads back with defaults", () => {
    // storm.py river_hydrograph(5000, 6, 0): 43 points to 21 h, then base flow at 21.5 h; 3,296.3 ac-ft above base
    const s = riverShape({ peakCfs: 5000, tpHr: 6, baseCfs: 0 });
    assert.equal(s.hours, 21.5);
    assert.ok(Math.abs(s.volumeAcFt - 3296.33) < 0.01, String(s.volumeAcFt));
    assert.equal(riverText({ peakCfs: 5000, tpHr: 6, baseCfs: 100 }), `Peak 5,100 cfs at 6 h (base 100 cfs), 22 h long, ${Math.round(s.volumeAcFt).toLocaleString("en-US")} ac-ft above base`);
    assert.equal(riverText(DEFAULT_RIVER), "Peak flow not set yet");
    assert.deepEqual(parseRiver({ peakCfs: 800, tpHr: 3, baseCfs: 20 }), { peakCfs: 800, tpHr: 3, baseCfs: 20 });
    assert.deepEqual(parseRiver({ peakCfs: -1, tpHr: 0, baseCfs: "x" }), DEFAULT_RIVER);
    assert.deepEqual(parseStudy({ type: "river", accuracy: "screen" })?.river, DEFAULT_RIVER);
    assert.equal(studyRecordPatch(sample(), { type: "sunny", accuracy: "screen", river: DEFAULT_RIVER }).study?.river, undefined);
  });
  it("a storm study needs Atlas 14 rain at the dam and a DEM; then it warns on drainage area and land cover", () => {
    const storm = { type: "storm" as const, accuracy: "everyday" as const, storm: { ...DEFAULT_STORM } };
    const bare = checks(sample(), { study: storm });
    assert.equal(bare.find((c) => c.id === "storm-rain")?.tone, "red");
    assert.equal(bare.find((c) => c.id === "breach-cells"), undefined);
    const rained = { ...sample(), rainfall: RAIN, drainageMi2: 50000 };
    const c = checks(rained, { study: storm });
    assert.equal(c.filter((x) => x.tone === "red").length, 0);
    assert.match(c.find((x) => x.id === "storm-drainage")!.text, /Rain falls only on the DEM/);
    assert.match(c.find((x) => x.id === "storm-landcover")!.text, /one curve number \(80\)/);
    const none = checks(rained, { study: { ...storm, storm: { ...DEFAULT_STORM, losses: "none" } } });
    assert.equal(none.find((x) => x.id === "storm-losses")?.tone, "amber");
    const noDem = checks(rained, { study: storm, demCheck: CHECK({ ok: false }) });
    assert.equal(noDem.find((x) => x.id === "storm-dem")?.tone, "red");
    const missing = checks(rained, { study: { ...storm, storm: { ...DEFAULT_STORM, ari: 1000 } } });
    assert.match(missing.find((x) => x.id === "storm-rain")!.text, /no 1000-year 24-hr depth/);
  });
  it("the storm choice reads back with defaults and rides on the record only for storm studies", () => {
    assert.deepEqual(parseStorm({ duration: "6-hr", ari: 25, losses: "none", hsg: "B", cn: 70 }), { duration: "6-hr", ari: 25, losses: "none", hsg: "B", cn: 70 });
    assert.deepEqual(parseStorm({ duration: "9-hr", ari: 7, hsg: "Z", cn: 5 }), DEFAULT_STORM);
    assert.equal(parseStorm(null), undefined);
    assert.deepEqual(parseStudy({ type: "storm", accuracy: "screen" })?.storm, DEFAULT_STORM);
    assert.equal(parseStudy({ type: "sunny", accuracy: "screen", storm: DEFAULT_STORM })?.storm, undefined);
    assert.deepEqual(studyRecordPatch(sample(), { type: "storm", accuracy: "screen" }).study?.storm, DEFAULT_STORM);
    assert.equal(studyRecordPatch(sample(), { type: "sunny", accuracy: "screen", storm: DEFAULT_STORM }).study?.storm, undefined);
  });
  it("the storm in words", () => {
    assert.equal(stormText(DEFAULT_STORM, RAIN), "100-year, 24-hour storm: 4.30 in (NOAA Atlas 14); curve-number losses, soil group C");
    assert.equal(stormText({ ...DEFAULT_STORM, duration: "3-day", losses: "none" }, undefined), "100-year, 3-day storm: depth not loaded yet; no losses (all rain runs off)");
  });
  it("box area in square miles", () => {
    const a = boxAreaMi2([-97.5, 46.5, -97, 47])!;
    assert.ok(a > 800 && a < 835, String(a));
    assert.equal(boxAreaMi2([1, 1, 0, 2]), null);
    assert.equal(boxAreaMi2(null), null);
  });
  it("no location or a swapped one stops", () => {
    const d = { ...sample(), lat: undefined, lon: undefined };
    assert.equal(checks(d)[0].id, "location");
    const s = { ...sample(), lat: -97.39, lon: 46.98 };
    assert.match(checks(s)[0].text, /swapped/);
  });
  it("a dam point far from the drawn dam line stops; one on it passes", () => {
    const d = sample();
    const on = { type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: [[d.lon! - 0.001, d.lat!], [d.lon! + 0.001, d.lat!]] } };
    assert.equal(checks({ ...d, geometry: { damLine: on } }).find((c) => c.id === "dam-point"), undefined);
    const off = { ...on, geometry: { ...on.geometry, coordinates: [[d.lon! - 0.001, d.lat! + 0.01], [d.lon! + 0.001, d.lat! + 0.01]] } };
    const c = checks({ ...d, geometry: { damLine: off } }).find((x) => x.id === "dam-point");
    assert.equal(c?.tone, "red");
    assert.match(c!.text, /1,106 m from the drawn dam line/);
  });
  it("a DEM with no CRS, or a downstream area past the DEM, stops", () => {
    assert.equal(checks(sample(), { demCheck: CHECK({ crs: "" }) })[0].id, "crs");
    const past = checks(sample(), { aoi: [-99, 46.5, -97, 47.5] });
    assert.equal(past[0].id, "edge");
    assert.equal(past[0].tone, "red");
  });
  it("cells wider than the breach bottom: a warning on Everyday, a stop on Final, with a finer cell offered", () => {
    const d = sample();
    const a = analyze(d);
    const bw = a.breach.bottomWidthFt * 0.3048;
    const wide = Math.ceil(bw) + 1;
    const every = checks(d, { cellM: wide }).find((c) => c.id === "breach-cells");
    assert.equal(every?.tone, "amber");
    const fin = checks(d, { cellM: wide, study: { type: "sunny", accuracy: "final" } }).find((c) => c.id === "breach-cells");
    assert.equal(fin?.tone, "red");
    assert.equal(fin?.fixes[0].action.kind, "cell");
    assert.equal(checks(d, { cellM: Math.floor(bw) - 0.5 }).find((c) => c.id === "breach-cells"), undefined);
  });
  it("a huge domain warns and offers Screen", () => {
    const d = sample();
    const c = checks(d, { cellM: 1, aoi: [-97.9, 46.5, -96.9, 47.5], demCheck: CHECK({ extent_lonlat: [-99, 45, -95, 49] }) }).find((x) => x.id === "size");
    assert.equal(c?.tone, "amber");
    assert.ok(Number(c!.text.match(/About ([\d,]+) million/)![1].replace(/,/g, "")) * 1e6 > LARGE_DEM_CELLS);
    assert.deepEqual(c!.fixes[0].action, { kind: "accuracy", accuracy: "screen" });
  });
  it("a failure mode changed away from the template warns", () => {
    const c = checks({ ...sample(), failureMode: "overtopping" }).find((x) => x.id === "failure-mode");
    assert.equal(c?.tone, "amber");
  });
  it("a red check disables Run through the Study row", () => {
    const row = studyRow({ dam: sample(), study: { type: "river", accuracy: "everyday" }, analysis: analyze(sample()), cellM: 4, demCheck: CHECK(), aoi: null });
    assert.equal(row.tone, "red");
    assert.match(runDisabledReason([row])!, /^Study: River flood/);
    assert.match(runDisabledReason([row])!, /peak flow/);
  });
  it("a narrow channel against wide cells, and road crossings, warn once streams are fetched", () => {
    const d = sample();
    d.crossings = {
      source: "USGS 3DHP, Census TIGER/Line",
      mainChannel: { order: 2, name: "Swan Creek", nearestM: 47 },
      channelWidthFt: 20, // 6.1 m wide: 4 m cells span fewer than two
      crossings: [{ lat: 46.95, lon: -97.35, road: "County Rd 5", stream: "Swan Creek" }],
    };
    const cw = checks(d, { cellM: 10 }).find((c) => c.id === "channel-width");
    assert.equal(cw?.tone, "amber");
    assert.equal(cw?.fixes[0].action.kind, "cell");
    const rc = checks(d, { cellM: 10 }).find((c) => c.id === "road-crossings");
    assert.equal(rc?.tone, "amber");
    assert.match(rc!.text, /County Rd 5 over Swan Creek/);
    // channel checks also show for a storm study (grid vs the mapped channel still matters)
    assert.ok(checks(d, { cellM: 10, study: { type: "storm", accuracy: "everyday" } }).some((c) => c.id === "channel-width"));
    // no crossings record, no channel checks
    delete d.crossings;
    assert.equal(checks(d, { cellM: 10 }).find((c) => c.id === "channel-width"), undefined);
  });
});

describe("click the dam", () => {
  const list = [
    { nid: "ND00199", name: "Swan Buffalo 12", lat: 46.98364, lon: -97.39064 },
    { nid: "ND00001", name: "Far", lat: 47.5, lon: -100 },
    { nid: "ND00002", name: "No point", lat: null, lon: null },
  ];
  it("picks the listed dam within 1.5 km of the click, else none", () => {
    const n = nearestDam(list, 46.984, -97.395);
    assert.equal(n?.dam.nid, "ND00199");
    assert.ok(n!.distanceM < 500);
    assert.equal(nearestDam(list, 46.9, -97.39), null);
  });
  it("lists the dams in view", () => {
    assert.deepEqual(damsInView(list, [-98, 46, -97, 47]).map((d) => d.nid), ["ND00199"]);
  });
  it("distance to a line", () => {
    assert.equal(Math.round(distanceToLineM(47, -97, [[-97.01, 47], [-96.99, 47]])!), 0);
    assert.equal(distanceToLineM(47, -97, "x"), null);
  });
  it("the wizard's Next rules", () => {
    assert.match(wizardNextBlocked("type", { type: null, dam: null })!, /Pick what/);
    assert.equal(wizardNextBlocked("type", { type: "sunny", dam: null }), null);
    assert.equal(wizardNextBlocked("type", { type: "storm", dam: null }), null);
    assert.equal(wizardNextBlocked("type", { type: "river", dam: null }), null);
    assert.match(wizardNextBlocked("dam", { type: "sunny", dam: { lat: undefined, lon: undefined } })!, /click it on the map/);
    assert.equal(wizardNextBlocked("dam", { type: "sunny", dam: { lat: 46.9, lon: -97.4 } }), null);
  });
  it("Escape cancels the wizard only from the dialog itself, never from a search box or a picker's list (#79)", () => {
    assert.equal(wizardEscapeCancels({ key: "Escape", defaultPrevented: false, target: { tagName: "DIV" } }), true);
    assert.equal(wizardEscapeCancels({ key: "Escape", target: { tagName: "BUTTON" } }), true);
    assert.equal(wizardEscapeCancels({ key: "Escape", target: { tagName: "INPUT", type: "radio" } }), true);
    assert.equal(wizardEscapeCancels({ key: "Enter", target: { tagName: "DIV" } }), false);
    // the dam search's input: Escape closes its list (the picker stops the event), or belongs to the field
    assert.equal(wizardEscapeCancels({ key: "Escape", defaultPrevented: true, target: { tagName: "INPUT", type: "text" } }), false);
    assert.equal(wizardEscapeCancels({ key: "Escape", target: { tagName: "INPUT", type: "text" } }), false);
    assert.equal(wizardEscapeCancels({ key: "Escape", target: { tagName: "input", type: "search" } }), false);
    assert.equal(wizardEscapeCancels({ key: "Escape", target: { tagName: "INPUT" } }), false, "an input with no type is a text input");
    assert.equal(wizardEscapeCancels({ key: "Escape", target: { tagName: "TEXTAREA" } }), false);
    assert.equal(wizardEscapeCancels({ key: "Escape", target: { tagName: "SELECT" } }), false);
    assert.equal(wizardEscapeCancels({ key: "Escape", target: null }), true);
  });
});
