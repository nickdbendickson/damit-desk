// New study phase 2 inputs (study-inputs.ts): land cover and Atlas 14 rainfall on the record, read back from a file,
// worded for the wizard and the report; the run-time estimate.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { recordFromFile } from "./desk-file.ts";
import { emptyDam } from "./samples.ts";
import {
  aepWords,
  channelText,
  durationWords,
  parseCrossings,
  parseEstimate,
  parseLandcover,
  parseRainfall,
  parseStreamStats,
  rainDepth,
  rainRows,
  rainSourceText,
  RAIN_ARI,
  roughnessText,
  streamStatsState,
} from "./study-inputs.ts";

const DUR = ["5-min", "10-min", "15-min", "30-min", "60-min", "2-hr", "3-hr", "6-hr", "12-hr", "24-hr", "2-day", "3-day", "4-day", "7-day", "10-day", "20-day", "30-day", "45-day", "60-day"];
const ARI = [1, 2, 5, 10, 25, 50, 100, 200, 500, 1000];
const TABLE = {
  ok: true,
  source: "NOAA Atlas 14 (NWS Precipitation Frequency Data Server), partial-duration series",
  region: "Midwestern States",
  volume: "8",
  version: "2",
  lat: "46.8800",
  lon: "-97.3600",
  durations: DUR,
  ari: ARI,
  depthIn: DUR.map((_, i) => ARI.map((_, j) => 0.3 + i * 0.5 + j * 0.1)),
};

describe("rainfall", () => {
  it("keeps a whole table and reads the shown cells", () => {
    const r = parseRainfall(TABLE)!;
    assert.equal(r.depthIn.length, 19);
    assert.equal(r.lat, 46.88);
    assert.equal(rainDepth(r, "24-hr", 100), 0.3 + 9 * 0.5 + 6 * 0.1);
    assert.equal(rainDepth(r, "99-hr", 100), null);
    const rows = rainRows(r);
    assert.deepEqual(rows.map((x) => x.label), ["1 hour", "6 hours", "24 hours", "3 days"]);
    assert.equal(rows[2].depths.length, RAIN_ARI.length);
    assert.equal(rainSourceText(r), "NOAA Atlas 14 Volume 8 version 2, Midwestern States");
  });

  it("drops a ragged or non-numeric table", () => {
    assert.equal(parseRainfall({ ...TABLE, depthIn: TABLE.depthIn.slice(1) }), undefined);
    assert.equal(parseRainfall({ ...TABLE, depthIn: [["x"], ...TABLE.depthIn.slice(1)] }), undefined);
    assert.equal(parseRainfall({ ok: false, error: "Atlas 14 does not cover this location" }), undefined);
    assert.equal(parseRainfall(null), undefined);
  });
});

describe("land cover", () => {
  it("needs a path, and use is only a true true", () => {
    assert.equal(parseLandcover({ use: true }), undefined);
    assert.deepEqual(parseLandcover({ path: "/w/lc.tif", use: "yes", source: "NLCD 2021" }), { path: "/w/lc.tif", use: false, source: "NLCD 2021" });
  });

  it("words the roughness", () => {
    assert.equal(roughnessText(undefined, 0.05), "Manning's n 0.05 everywhere");
    assert.match(roughnessText({ path: "x", use: true, source: "NLCD 2021" }, 0.05), /from land cover \(NLCD 2021\)/);
    assert.equal(roughnessText({ path: "x", use: false, source: "NLCD 2021" }, 0.05), "Manning's n 0.05 everywhere");
  });
});

describe("desk file", () => {
  it("round-trips both inputs", () => {
    const d = { ...emptyDam(), landcover: { path: "/w/lc.tif", use: true, source: "NLCD 2021", cells: 42 }, rainfall: parseRainfall(TABLE) };
    const r = recordFromFile(JSON.parse(JSON.stringify(d)))!;
    assert.deepEqual(r.landcover, d.landcover);
    assert.deepEqual(r.rainfall, d.rainfall);
    const bad = recordFromFile(JSON.parse(JSON.stringify({ ...d, landcover: { use: true }, rainfall: { durations: [] } })))!;
    assert.equal(bad.landcover, undefined);
    assert.equal(bad.rainfall, undefined);
  });
});

describe("run-time estimate", () => {
  it("words a time", () => {
    assert.equal(durationWords(40), "about 40 s");
    assert.equal(durationWords(12 * 60), "about 12 min");
    assert.equal(durationWords(3 * 3600 + 600), "about 3 h 10 min");
    assert.equal(durationWords(2 * 3600), "about 2 h");
    assert.equal(durationWords(0), "unknown");
  });

  it("reads the server's answer", () => {
    assert.deepEqual(parseEstimate({ ok: true, estimate: { secs: 90, basis: "b", otherSetting: true } }), { secs: 90, basis: "b", otherSetting: true });
    assert.equal(parseEstimate({ ok: true, estimate: null }), null);
    assert.equal(parseEstimate({ estimate: { secs: -1 } }), null);
  });
});

describe("StreamStats peak flows", () => {
  // streamstats.at_point's reply at Swan Buffalo 12 (ND00199), 2026-12-08, trimmed
  const SS = {
    ok: true,
    source: "USGS StreamStats (regional regression)",
    drainageMi2: 16.6,
    regions: [{ name: "Peak_Region_C_2015_5096", code: "GC140", percent: 100 }],
    parameters: [{ code: "DRNAREA", value: 16.6, inRange: true }],
    outOfRange: [],
    peaks: [
      { code: "PK50AEP", aepPercent: 50, ari: 2, cfs: 66, sePercent: 82.9 },
      { code: "PK1AEP", aepPercent: 1, ari: 100, cfs: 847, sePercent: 55.2 },
      { code: "PK0_2AEP", aepPercent: 0.2, ari: 500, cfs: 1300 },
    ],
    citations: [{ title: "2015, Regional regression equations ... SIR 2015-5096", author: "Williams-Sether, T.,", url: "http://dx.doi.org/10.3133/sir20155096" }],
    state: "ND",
    fetchedUtc: "2026-12-08T16:06:14Z",
  };
  it("reads the reply, drops bad rows and refuses an error", () => {
    const got = parseStreamStats(SS)!;
    assert.equal(got.peaks.length, 3);
    assert.deepEqual(got.peaks[1], { aepPercent: 1, ari: 100, cfs: 847, sePercent: 55.2 });
    assert.deepEqual(got.peaks[2], { aepPercent: 0.2, ari: 500, cfs: 1300 });
    assert.equal(got.drainageMi2, 16.6);
    assert.match(got.citation!, /^Williams-Sether, T., 2015/);
    // Read again from a saved record (desk file): nothing is lost, the citation included.
    assert.ok(got.citation);
    assert.deepEqual(parseStreamStats(JSON.parse(JSON.stringify(got))), got);
    assert.equal(parseStreamStats({ ok: false, error: "x" }), undefined);
    assert.equal(parseStreamStats({ ...SS, peaks: [{ aepPercent: 1, ari: 100, cfs: -5 }] }), undefined);
  });
  it("words, the state asked for, and a desk file round trip", () => {
    assert.equal(aepWords({ aepPercent: 1, ari: 100 }), "100-year (1% AEP)");
    assert.equal(aepWords({ aepPercent: 0.2, ari: 500 }), "500-year (0.2% AEP)");
    assert.equal(streamStatsState("nd", undefined), "ND");
    assert.equal(streamStatsState("us", "mn00123"), "MN");
    assert.equal(streamStatsState("us", "DESK-014"), null);
    const rec = recordFromFile({ ...emptyDam(), streamstats: SS } as unknown as Record<string, unknown>);
    assert.equal(rec?.streamstats?.peaks[1].cfs, 847);
  });
});

describe("Streams and road crossings", () => {
  // crossings.at_point's reply at Swan Buffalo 12 (ND00199), trimmed
  const X = {
    ok: true,
    source: "USGS 3DHP flowlines, Census TIGER/Line roads",
    mainChannel: { order: 2, name: "Swan Creek", nearestM: 47 },
    channelWidthFt: 33.3,
    drainageMi2: 16.6,
    streamCount: 12,
    roadCount: 40,
    crossings: [
      { lat: 46.95, lon: -97.35, road: "County Rd 5", roadClass: "local road", stream: "Swan Creek", streamOrder: 2, distM: 120 },
      { lat: 46.96, lon: -97.34, road: "US Hwy 10", roadClass: "interstate or highway", stream: "Swan Creek", streamOrder: 2, distM: 1500 },
      { lat: 46.99, lon: -97.31 }, // keep: lat/lon present, the rest optional
    ],
    fetchedUtc: "2026-12-09T00:00:00Z",
  };
  it("reads the reply, keeps good rows and refuses an error", () => {
    const got = parseCrossings(X)!;
    assert.equal(got.mainChannel?.name, "Swan Creek");
    assert.equal(got.mainChannel?.order, 2);
    assert.equal(got.channelWidthFt, 33.3);
    assert.equal(got.crossings.length, 3);
    assert.equal(got.crossings[0].road, "County Rd 5");
    assert.equal(parseCrossings({ ok: false, error: "no streams" }), undefined);
    // a row with no coordinates is dropped
    const dropped = parseCrossings({ ...X, crossings: [{ road: "no geom" }] })!;
    assert.equal(dropped.crossings.length, 0);
  });
  it("words the channel and survives a missing channel", () => {
    assert.equal(channelText(parseCrossings(X)!), "Swan Creek, order 2, about 33 ft wide");
    assert.equal(channelText({ source: "x", crossings: [] }), "no mapped channel at the dam");
    assert.equal(channelText({ source: "x", mainChannel: { name: "Ditch" }, crossings: [] }), "Ditch");
  });
  it("a desk file round trip keeps the crossings", () => {
    const rec = recordFromFile({ ...emptyDam(), crossings: X } as unknown as Record<string, unknown>);
    assert.equal(rec?.crossings?.crossings[0].road, "County Rd 5");
    assert.equal(rec?.crossings?.mainChannel?.order, 2);
  });
});
