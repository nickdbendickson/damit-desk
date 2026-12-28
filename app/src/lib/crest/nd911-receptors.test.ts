import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { analyze } from "./engine.ts";
import { floodStrip } from "./floodstrip.ts";
import { classifyReceptors, receptorKey } from "./classify-receptors.ts";
import { bandAt, fetchNd911, fetchStructures, nd911AutoPatch, nd911LeaveOutPatch, nd911Location, nd911LookupPatch, nd911State, wantsNd911Lookup, type Nd911Cache } from "./nd911.ts";
import { padPoints } from "./nd911-pads.ts";
import { loadNidData, prefillPatch } from "./nid-dams.ts";
import { analysisOfRecord, receptorPoints } from "./results.ts";
import { blankDam, SAMPLE_DAMS } from "./samples.ts";
import type { DamRecord, ReceptorSample, ReceptorSeed, ResultsOfRecord } from "./types.ts";

const PAGE = JSON.parse(readFileSync(new URL("./__fixtures__/nd911_nd00199.json", import.meta.url), "utf8"));
const fake = async () => ({ ok: true, status: 200, json: async () => PAGE });
const data = await loadNidData();

describe("real receptors: picked ND dams screen ND 911 points, samples keep the generic seeds", () => {
  const sample = SAMPLE_DAMS.find((d) => d.nid === "ND00199")!;
  const base = blankDam();
  const pick = prefillPatch(data.byNid.get("ND00199")!, data).patch;
  const fromPick: DamRecord = { ...base, ...pick };
  // Screening tests: the sample's tied elevations and geometry with the pick's receptor settings.
  const picked: DamRecord = {
    ...sample,
    receptors: pick.receptors!,
    receptorSource: pick.receptorSource,
    judgmentAsProbable: pick.judgmentAsProbable,
  };

  it("samples and blank records keep their generic seeds; a pick drops them", () => {
    assert.ok(sample.receptors.length > 0 && sample.receptorSource === undefined);
    assert.ok(base.receptors.length > 0 && base.receptorSource === undefined);
    assert.deepEqual(fromPick.receptors, []);
    assert.equal(fromPick.receptorSource, "nd911");
    assert.equal(fromPick.judgmentAsProbable, false, "judgment zone screens ND MEDIUM");
  });

  it("before the lookup the screen holds at Review instead of reading Low on an empty list", () => {
    const r = analyze(picked);
    assert.equal(r.screen.level, "Review");
    assert.match(r.screen.label, /911 points not looked up/);
  });

  it("looks up once, adds every point inside the strip once, and later removals stick", async () => {
    const r = analyze(picked);
    const strip = floodStrip(picked, r).strip!;
    assert.equal(wantsNd911Lookup(picked, nd911State(picked, strip, true)), true);
    const withCache: DamRecord = { ...picked, nd911: await fetchNd911(strip, fake, new Date("2026-10-31T00:00:00Z")) };
    const st = nd911State(withCache, strip, true);
    assert.equal(st.state, "ready");
    const p = nd911AutoPatch(withCache, st, r)!;
    assert.ok(p && p.nd911AutoAdded);
    const inside = st.state === "ready" ? st.table.rows.length : -1;
    assert.equal(p.receptors!.length, inside);
    assert.ok(p.receptors!.every((s) => s.source === "nd911"));
    const done: DamRecord = { ...withCache, ...p };
    assert.equal(nd911AutoPatch(done, nd911State(done, strip, true), r), null);
    assert.equal(wantsNd911Lookup(done, nd911State(done, strip, true)), false);
    const cleared: DamRecord = { ...done, ...nd911LeaveOutPatch(done, undefined, st.state === "ready" ? st.table : null) };
    assert.deepEqual(cleared.receptors, []);
    assert.equal(nd911AutoPatch(cleared, nd911State(cleared, strip, true), r), null);
    const screened = analyze(done);
    assert.doesNotMatch(screened.screen.label, /911 points not looked up/);
    assert.match(screened.screen.label, /911 ground heights not looked up/);
    assert.ok(!/flagged: judgment zone\)/.test(screened.screen.label) || /Medium/.test(screened.screen.label));
  });

  it("samples never auto-add", () => {
    const r = analyze(sample);
    const strip = floodStrip(sample, r).strip!;
    assert.equal(wantsNd911Lookup(sample, nd911State(sample, strip, true)), false);
  });
});

describe("911 homes are sampled at the house, not on the desk's straight valley", () => {
  const sample = SAMPLE_DAMS.find((d) => d.nid === "ND00199")!;
  const bare: DamRecord = { ...sample, classOfRecord: undefined, receptors: [], receptorSource: "nd911" };
  /** The dam after its first Flood step, pads read. `keepLoc` false: as a desk saved it before the homes kept their location. */
  const added = (withCache: DamRecord, keepLoc: boolean): DamRecord => {
    const r = analyze(withCache);
    const strip = floodStrip(withCache, r).strip!;
    const next = { ...withCache, ...nd911AutoPatch(withCache, nd911State(withCache, strip, true), r)! } as DamRecord;
    const receptors = next.receptors.map((s): ReceptorSeed => {
      const { lon, lat, ...rest } = s;
      return keepLoc ? { ...rest, lon, lat, padSource: "dem" } : { ...rest, padSource: "dem" };
    });
    assert.ok(receptors.length > 0);
    return { ...next, receptors };
  };
  const setUp = async (keepLoc = true) => {
    const strip = floodStrip(bare, analyze(bare)).strip!;
    return added({ ...bare, nd911: await fetchNd911(strip, fake, new Date("2026-10-31T00:00:00Z")) }, keepLoc);
  };
  /** The same dam picked in another state: three NSI structures at places the strip floods. */
  const setUpNsi = async (keepLoc = true) => {
    const dam: DamRecord = { ...bare, receptorSource: "nsi" };
    const strip = floodStrip(dam, analyze(dam)).strip!;
    const inside = (PAGE.features as { geometry: { coordinates: number[] } }[]).map((f) => f.geometry.coordinates).filter(([lon, lat]) => bandAt(strip, lon, lat));
    const nsi = JSON.parse(readFileSync(new URL("./__fixtures__/nsi_delhi_ia.json", import.meta.url), "utf8"));
    const features = nsi.features.slice(0, 3).map((f: object, i: number) => ({ ...f, geometry: { type: "Point", coordinates: inside[i] } }));
    const cache = await fetchStructures(dam, strip, async () => ({ ok: true, status: 200, json: async () => ({ type: "FeatureCollection", features }) }));
    return added({ ...dam, nd911: cache }, keepLoc);
  };
  const pointOf = (d: DamRecord, s: ReceptorSeed) => d.nd911!.points.find((p) => p.nguid === s.sourceRef)!;
  /** A run whose saved samples were read at `at`, all dry. */
  const run = (d: DamRecord, at: (s: ReceptorSeed) => { lon: number; lat: number }): ResultsOfRecord => ({
    source: "lisflood",
    label: "LISFLOOD-FP (test)",
    files: ["res.max"],
    importedAt: "2026-12-01T00:00:00.000Z",
    crs: "EPSG:32614",
    stats: { peakDepthFt: 9, peakDepthAllFt: 12, wetAc: 100, wetAcAll: 120, farthestKm: 5, maxVelocityFps: 4, arrivalMaxHr: 10, nearestWetM: 5, edgeWetCells: 0, coverKm: 20, cellM: 30, cells: 1, breachLon: 0, breachLat: 0 },
    samples: d.receptors.map((s): ReceptorSample => ({ id: s.id, covered: true, depthFt: 0, velocityFps: 0, arrivalHr: null, ...at(s) })),
    warnings: [],
  });

  for (const [what, make] of [["a 911 address point", setUp], ["an NSI structure", setUpNsi]] as const) {
    it(`a home added from ${what} keeps the point's own lon/lat and is placed there`, async () => {
      const d = await make();
      for (const s of d.receptors) assert.deepEqual([s.lon, s.lat], [pointOf(d, s).lon, pointOf(d, s).lat]);
      for (const p of receptorPoints(d, analyze(d))) assert.equal(p.placed, "mapped");
    });

    it(`${what}: a record saved before that takes the location back from its saved lookup`, async () => {
      const d = await make(false);
      assert.ok(d.receptors.every((s) => s.lon === undefined));
      const pts = receptorPoints(d, analyze(d));
      assert.equal(pts.length, d.receptors.length);
      d.receptors.forEach((s, i) => assert.deepEqual([pts[i].placed, pts[i].lon, pts[i].lat], ["mapped", pointOf(d, s).lon, pointOf(d, s).lat]));
      assert.ok(!analysisOfRecord({ ...d, resultsOfRecord: run(d, (s) => pointOf(d, s)) }, analyze(d)).result.screen.reasons.some((x) => /without a mapped location/.test(x)));
    });

    it(`${what}: a run's samples saved off the straight valley are not read as the house being dry`, async () => {
      const d = await make(false);
      // About 150 m north of the house: where an old record's straight valley could have put it.
      const old = { ...d, resultsOfRecord: run(d, (s) => ({ lon: pointOf(d, s).lon, lat: pointOf(d, s).lat + 0.00135 })) };
      const a = analysisOfRecord(old, analyze(old)).result;
      assert.equal(a.screen.level, "Review", a.screen.label);
      assert.ok(a.flood.receptors.every((r) => r.unresolved && /re-import the run/.test(r.rankReason)), a.flood.receptors[0].rankReason);
      const good = { ...d, resultsOfRecord: run(d, (s) => pointOf(d, s)) };
      assert.equal(analysisOfRecord(good, analyze(good)).result.screen.level, "Low");
    });

    it(`${what}: a home whose location is not on the record is unresolved, not sampled on the valley line`, async () => {
      const d = { ...(await make(false)), nd911: undefined };
      const at = new Map(receptorPoints(d, analyze(d)).map((p) => [p.id, p]));
      const a = analysisOfRecord({ ...d, resultsOfRecord: run(d, (s) => at.get(s.id)!) }, analyze(d)).result;
      assert.equal(a.screen.level, "Review", a.screen.label);
      assert.match(a.flood.receptors[0].rankReason, /look the .* up again/);
    });
  }

  it("a sample 9 m from the house is the house's; one 11 m away is not", async () => {
    const d = await setUp();
    const north = (m: number) => (s: ReceptorSeed) => ({ lon: s.lon!, lat: s.lat! + m / 110_574 });
    const near = analysisOfRecord({ ...d, resultsOfRecord: run(d, north(9)) }, analyze(d)).result;
    assert.equal(near.screen.level, "Low", near.screen.label);
    const far = analysisOfRecord({ ...d, resultsOfRecord: run(d, north(11)) }, analyze(d)).result;
    assert.equal(far.screen.level, "Review", far.screen.label);
  });

  it("a receptor entered by hand is still sampled where the desk's valley puts it, and the screen says so", async () => {
    const d0 = await setUp();
    const typed: ReceptorSeed = { id: "r1", name: "Farm on the bluff", kind: "house", station: 0, distanceKm: 1, lateral: 0, padFt: 200 };
    const d = { ...d0, receptors: [...d0.receptors, typed] };
    const at = new Map(receptorPoints(d, analyze(d)).map((p) => [p.id, p]));
    assert.equal(at.get("r1")!.placed, "desk valley");
    const a = analysisOfRecord({ ...d, resultsOfRecord: run(d, (s) => at.get(s.id)!) }, analyze(d)).result;
    assert.equal(a.screen.level, "Low", a.screen.label);
    assert.ok(a.screen.reasons.some((x) => /without a mapped location/.test(x)));
  });

  it("a new lookup does not lose the location of a home it no longer lists", async () => {
    const d = await setUp(false);
    const first = d.receptors[0];
    const fewer: Nd911Cache = { ...d.nd911!, points: d.nd911!.points.filter((p) => p.nguid !== first.sourceRef) };
    const next = { ...d, ...nd911LookupPatch(d, fewer) } as DamRecord;
    assert.equal(next.nd911, fewer);
    assert.deepEqual([next.receptors[0].lon, next.receptors[0].lat], [pointOf(d, first).lon, pointOf(d, first).lat]);
    // Every home has its location now, so the next lookup changes nothing but the lookup.
    assert.deepEqual(Object.keys(nd911LookupPatch(next, d.nd911!)), ["nd911"]);
  });

  it("a renewed lookup with a structure the checked run was never tested with takes the run's mark back", async () => {
    const d: DamRecord = { ...(await setUp()), nd911RunKey: "checked" };
    const old = d.nd911!;
    const [w, s, e, n] = old.bbox;
    const at = (lon: number, lat: number, nguid = "{NEW-1}") => ({ ...old.points[0], nguid, lon, lat });
    const inside = at(w + (e - w) * 0.37, s + (n - s) * 0.41);
    const mark = (points: Nd911Cache["points"], rec: DamRecord = d, bbox = old.bbox) => ({ ...rec, ...nd911LookupPatch(rec, { ...old, bbox, points }) }).nd911RunKey;
    assert.equal(mark(old.points), "checked", "nothing new: an ordinary look up again keeps the mark");
    assert.equal(mark(old.points.slice(1)), "checked", "one fewer is nothing new");
    assert.equal(mark([...old.points, inside]), undefined, "a new house inside the box the run was checked in");
    // A larger box brings structures the first lookup never covered: the run's own flood lies inside the first box.
    assert.equal(mark([...old.points, at(e + 0.01, n + 0.01)], d, [w, s, e + 0.02, n + 0.02]), "checked");
    // On the record already, or left out by the user: the screen knows it.
    const id = "nd911-NEW-1";
    assert.equal(mark([...old.points, inside], { ...d, nd911Removed: [...(d.nd911Removed ?? []), id] }), "checked");
    assert.equal(mark([...old.points, inside], { ...d, receptors: [...d.receptors, { ...d.receptors[0], id }] }), "checked");
    // The same structure at another place was not tested there, unless the screen has it.
    const p = { ...old.points[0], nguid: "{MOVED}" };
    const had: DamRecord = { ...d, nd911: { ...old, points: [...old.points, p] } };
    assert.equal(mark([...old.points, { ...p, lon: inside.lon, lat: inside.lat }], had), undefined);
    assert.equal(mark([...old.points, p], had), "checked");
    // No lookup to compare with, and a record with no mark: nothing is claimed, and nothing is added to the patch.
    assert.equal(mark([...old.points, inside], { ...d, nd911: undefined }), undefined);
    assert.ok(!("nd911RunKey" in nd911LookupPatch({ ...d, nd911RunKey: undefined }, { ...old, points: [...old.points, inside] })));
  });

  it("the pads are read at the house: its own location, else the saved lookup's", async () => {
    for (const keepLoc of [true, false]) {
      const d0 = await setUp(keepLoc);
      const d = { ...d0, receptors: d0.receptors.map((s) => ({ ...s, padSource: undefined })) };
      assert.deepEqual(padPoints(d).map((p) => [p.id, p.lon, p.lat]), d.receptors.map((s) => [s.id, pointOf(d, s).lon, pointOf(d, s).lat]));
      // The lookup gone: a home that kept its location is still read, one that did not cannot be.
      assert.equal(padPoints({ ...d, nd911: undefined }).length, keepLoc ? d.receptors.length : 0);
    }
  });

  it("a point with no site id is found again by its place, not by another point's", async () => {
    const d = await setUp(false);
    const [a, b] = d.nd911!.points;
    const noId: Nd911Cache = { ...d.nd911!, points: [{ ...a, nguid: "" }, { ...b, nguid: "" }, ...d.nd911!.points.slice(2)] };
    const seed = (p: typeof a): ReceptorSeed => ({ id: `nd911-${p.lon.toFixed(6)}_${p.lat.toFixed(6)}`, name: "911: no id", kind: "house", station: 0, distanceKm: 1, lateral: 0, padFt: 0, source: "nd911", sourceRef: "" });
    assert.deepEqual(nd911Location({ nd911: noId }, seed(a)), { lon: a.lon, lat: a.lat });
    assert.deepEqual(nd911Location({ nd911: noId }, seed(b)), { lon: b.lon, lat: b.lat });
    assert.equal(nd911Location({ nd911: noId }, { ...seed(a), source: undefined }), null, "not a 911 home");
  });

  it("damit:classify gets the same receptors before and after a home takes its location from the lookup", async () => {
    const d = await setUp(false);
    const before = classifyReceptors(d, analyze(d));
    const next = { ...d, ...nd911LookupPatch(d, d.nd911!) } as DamRecord;
    assert.ok(next.receptors.every((s) => s.lon !== undefined));
    const after = classifyReceptors(next, analyze(next));
    assert.equal(before.placement["911 address point"], d.receptors.length);
    assert.deepEqual(after.placement, before.placement);
    assert.equal(receptorKey(after), receptorKey(before), "a classify result would read out of date for no change on the ground");
  });
});
