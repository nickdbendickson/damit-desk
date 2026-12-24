// One-click study report (study-report.ts): sections, the checks, mass balance wording, page breaks, a valid PDF.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { analyze } from "./engine.ts";
import { SAMPLE_DAMS, withSampleSeeds } from "./samples.ts";
import { studyChecks } from "./study.ts";
import { massBalanceLines, sketchPlan, studyReportName, studyReportPages, studyReportPdf, VALIDATION_SUMMARY, type ReportInput } from "./study-report.ts";
import type { DamRecord, ResultsOfRecord } from "./types.ts";

const sample = (): DamRecord => ({ ...structuredClone(SAMPLE_DAMS[0]), study: { type: "sunny", accuracy: "everyday" } });
const input = (o: Partial<ReportInput> = {}): ReportInput => {
  const dam = o.dam ?? sample();
  return {
    dam,
    result: analyze(dam),
    study: dam.study,
    checks: [],
    run: { engine: "Boann ACC (local inertial)", cellM: 4, purpose: "screening" },
    sourceLabel: "Desk estimate",
    version: "DamIT Desk 0.2.0+test",
    now: new Date("2026-12-07T18:00:00Z"),
    ...o,
  };
};
const allText = (o: ReportInput) => studyReportPages(o).flatMap((p) => p.texts.map((t) => t.text)).join("\n");

const RUN: ResultsOfRecord = {
  source: "lisflood",
  label: "Boann run",
  files: ["Depth (Max).tif"],
  importedAt: "2026-12-07T17:00:00Z",
  crs: "EPSG:26914",
  stats: {
    peakDepthFt: 12.3,
    peakDepthAllFt: 20,
    wetAc: 812,
    wetAcAll: 900,
    farthestKm: 14.2,
    maxVelocityFps: 9.1,
    arrivalMaxHr: 6.5,
    nearestWetM: 5,
    edgeWetCells: 0,
    coverKm: 20,
    cellM: 4,
    cells: 1000,
    breachLon: -97.39,
    breachLat: 46.98,
  },
  samples: [],
  warnings: [],
};

describe("study report", () => {
  it("has every section, the study and the dial in words", () => {
    const t = allText(input());
    for (const h of ["1. Study", "2. Inputs and where they came from", "3. Assumptions", "4. Pre-run checks", "5. Map", "6. Results", "7. Affected structures and roads", "8. Mass balance", "9. Engine validation summary"])
      assert.ok(t.includes(h), h);
    assert.match(t, /Dam break, sunny day · Everyday/);
    assert.match(t, /Boann ACC \(local inertial\) on 4 m cells/);
    assert.ok(t.includes(VALIDATION_SUMMARY[1]));
    assert.match(t, /Not an official hazard class/);
  });
  it("gives the terrain layer's area when that layer is the record, and marks starter receptors", () => {
    const terrain = { acres: 4561.9, label: "Routed terrain flood" };
    const t = allText(input({ terrain }));
    assert.match(t, /4,562 ac \(Routed terrain flood\)/);
    assert.match(t, / ft \(desk estimate, schematic strip\)/);
    assert.doesNotMatch(allText(input()), /schematic strip\)/);
    assert.match(allText(input({ terrain, ref: RUN })), /812 ac/, "an imported run's own area goes first");
    const dam = sample();
    const marked = allText(input({ dam, result: withSampleSeeds(dam, analyze(dam)) }));
    assert.match(marked, /\(sample seed\)/);
  });
  it("never prints a false zero or an all-clear for a flood that was not computed", () => {
    const dam: DamRecord = { ...sample(), statedDatum: "" };
    const t = allText(input({ dam }));
    assert.equal(t.match(/not computed/g)?.length, 3, "depth, area and reach");
    assert.match(t, /not estimated/);
    // With or without receptors on the record: a dam just filled from the inventory has none yet.
    for (const o of [t, allText(input({ dam: { ...dam, receptors: [] } }))]) {
      assert.match(o, /were not screened: Review \(elevations missing\)/);
      assert.doesNotMatch(o, /is wet in the source of record/);
    }
    const mapped = { ...dam, lat: 47, lon: -97.4, receptors: dam.receptors.map((r, i) => ({ ...r, lat: 47 + i / 1000, lon: -97.4 })) };
    assert.match(sketchPlan(mapped, analyze(mapped))!.key, /not screened/);
    const tied = { ...mapped, statedDatum: sample().statedDatum };
    assert.match(sketchPlan(tied, analyze(tied))!.key, /grey dry/);
    // A run without a velocity raster gives no speed, and the desk's is not passed off as the run's.
    const still = { ...RUN, stats: { ...RUN.stats, maxVelocityFps: null } };
    assert.doesNotMatch(allText(input({ ref: still })), /ft\/s \(desk estimate\)/);
  });
  it("names where each input came from", () => {
    const t = allText(input());
    assert.match(t, /Dam height/);
    assert.match(t, /entered|NID|DWR/);
  });
  it("names the flood model roughness and Atlas 14 rainfall when loaded", () => {
    const plain = allText(input());
    assert.match(plain, /one n, 0\.05/);
    assert.match(plain, /Rainfall, 24 h 100-yr/);
    assert.match(plain, /land-cover roughness not switched on/);
    const durations = ["60-min", "6-hr", "24-hr", "3-day"];
    const ari = [10, 25, 50, 100, 500, 1000];
    const rainfall = { source: "x", volume: "8", version: "2", region: "Midwestern States", durations, ari, depthIn: durations.map((_, i) => ari.map((_, j) => 1 + i + j / 10)) };
    const t = allText(input({ dam: { ...sample(), rainfall, landcover: { path: "/w/lc.tif", use: true, source: "NLCD 2021 Land Cover (CONUS)" } } }));
    assert.match(t, /by land-cover class/);
    assert.match(t, /NLCD 2021 Land Cover/);
    assert.match(t, /NOAA Atlas 14 Volume 8 version 2, Midwestern States/);
    const st = allText(input({ dam: { ...sample(), rainfall }, study: { type: "storm", accuracy: "everyday", storm: { duration: "24-hr", ari: 100, losses: "scs", hsg: "C", cn: 80 } } }));
    assert.match(st, /Design storm/);
    assert.match(st, /100-year, 24-hour storm: 3\.30 in/);
    assert.match(t, /24 hours/);
    assert.match(t, /3\.30 in/);
  });

  it("lists checks that did not pass, and says when all passed", () => {
    const d = sample();
    assert.match(allText(input()), /All study checks passed/);
    const checks = studyChecks({ dam: d, study: { type: "river", accuracy: "everyday" }, analysis: analyze(d), cellM: 4, demCheck: null, aoi: null });
    assert.match(allText(input({ checks })), /NOT PASSED: Enter the flood's peak flow/);
    const rv = allText(input({ study: { type: "river", accuracy: "everyday", river: { peakCfs: 5000, tpHr: 6, baseCfs: 0 } } }));
    assert.match(rv, /River flood/);
    assert.match(rv, /Peak 5,000 cfs at 6 h/);
    const ssDam = { ...sample(), streamstats: { source: "USGS StreamStats (regional regression)", state: "ND", drainageMi2: 16.6, regions: [], peaks: [{ aepPercent: 1, ari: 100, cfs: 847, sePercent: 55.2 }], outOfRange: [] } };
    const ssText = allText(input({ dam: ssDam, study: { type: "river", accuracy: "everyday", river: { peakCfs: 847, tpHr: 6, baseCfs: 0, peakSource: "USGS StreamStats 100-year (1% AEP)" } } }));
    assert.match(ssText, /100-year \(1% AEP\) 847 cfs\s+\(±55\.2%\)/);
    assert.match(ssText, /USGS StreamStats 100-year/);
  });
  it("streams and road crossings: the channel row and the crossing table", () => {
    const xDam = {
      ...sample(),
      crossings: {
        source: "USGS 3DHP flowlines, Census TIGER/Line roads",
        mainChannel: { order: 2, name: "Swan Creek", nearestM: 47 },
        channelWidthFt: 33.3,
        crossings: [{ lat: 46.95, lon: -97.35, road: "County Rd 5", roadClass: "local road", stream: "Swan Creek", streamOrder: 2, distM: 120 }],
      },
    };
    const t = allText(input({ dam: xDam }));
    assert.match(t, /Swan Creek, order 2, about 33 ft wide/);
    assert.match(t, /1 road crossing/);
    assert.match(t, /County Rd 5/);
    assert.match(t, /treats each road as a solid fill/);
  });
  it("mass balance: desk estimate, a run with water at the edge, a run without", () => {
    assert.match(massBalanceLines(null)[0], /No model run/);
    assert.match(massBalanceLines(RUN).join(" "), /stayed inside the model/);
    assert.match(massBalanceLines({ ...RUN, stats: { ...RUN.stats, edgeWetCells: 42 } }).join(" "), /42 wet cells on the outer edge/);
    assert.match(allText(input({ ref: RUN, sourceLabel: "Boann run" })), /812 ac/);
  });
  it("says there is no map when none was on screen, and places one when given", () => {
    assert.match(allText(input()), /No map: none was on screen/);
    const pages = studyReportPages(input({ map: { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), width: 800, height: 500 } }));
    assert.equal(pages.flatMap((p) => p.images).length, 1);
  });
  it("breaks onto more pages, numbered, and keeps text inside the page", () => {
    const d = sample();
    const many = Array.from({ length: 120 }, (_, i) => ({ ...d.receptors[0], id: `r${i}`, name: `House ${i}` }));
    const pages = studyReportPages(input({ dam: { ...d, receptors: many } }));
    assert.ok(pages.length >= 2);
    const last = pages[pages.length - 1].texts.map((t) => t.text);
    assert.ok(last.includes(`Page ${pages.length} of ${pages.length}`));
    for (const p of pages) for (const t of p.texts) assert.ok(t.y > 0 && t.y < 792, `${t.text} at ${t.y}`);
  });
  it("is a PDF file with the right name", () => {
    const pdf = studyReportPdf(input());
    assert.equal(new TextDecoder("latin1").decode(pdf.slice(0, 8)), "%PDF-1.4");
    assert.equal(studyReportName({ nid: "ND00199", id: "x" }), "nd00199_study_report.pdf");
  });
  it("location sketch: dam inside the frame, structures with points placed, wet ones named", () => {
    const d = sample();
    const seeds = d.receptors.map((r, i) => ({ ...r, lat: d.lat! - 0.01 * (i + 1), lon: d.lon! + 0.005 * i }));
    const dam = { ...d, receptors: seeds };
    const plan = sketchPlan(dam, analyze(dam))!;
    assert.ok(plan.dam.x > 0 && plan.dam.x < plan.w && plan.dam.y > 0 && plan.dam.y < plan.h);
    assert.equal(plan.marks.length, seeds.length);
    for (const m of plan.marks) assert.ok(m.x >= 0 && m.x <= plan.w && m.y >= 0 && m.y <= plan.h);
    assert.ok(plan.marks.some((m) => m.wet && m.label));
    assert.ok(plan.bar.px > 0);
    assert.equal(sketchPlan({ ...d, lat: undefined }, analyze(d)), null);
    assert.equal(sketchPlan(d, analyze(d)), null, "the generic seeds have no points: nothing to sketch");
  });
});
