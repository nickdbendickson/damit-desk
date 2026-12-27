// Structures a later flood reaches (a terrain layer, a changed input, an imported run) after the first lookup: added,
// or counted against the screen, never silently left out. Structures the user took out stay out.
// From DWR_Plugins #811 (dwr_crest nd911-gap.test.ts), run here for both structure sources: the ND 911 address points
// of a North Dakota dam and the NSI structures of a dam picked in any other state.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { deskFileText, openDeskFile } from "./desk-file.ts";
import { analyze, EMPTY_LIST_LABEL } from "./engine.ts";
import { exportDamJson } from "./export.ts";
import { floodStrip, type FloodStrip } from "./floodstrip.ts";
import { loadNdData, prefillPatch as ndPrefill } from "./nd-dams.ts";
import {
  bandAt,
  fetchStructures,
  nd911AddPatch,
  nd911AutoPatch,
  nd911Bands,
  nd911Bbox,
  nd911Check,
  nd911Gap,
  nd911LeaveOutPatch,
  nd911LookupPatch,
  nd911Pending,
  nd911RunKey,
  nd911RunMark,
  nd911State,
  sameRun,
  seedId,
  wantsNd911Lookup,
} from "./nd911.ts";
import { loadNidData, prefillPatch as nidPrefill } from "./nid-dams.ts";
import type { OutlineState } from "./outline.ts";
import { analysisOfRecord } from "./results.ts";
import { SAMPLE_DAMS } from "./samples.ts";
import { gapHold, reviewHolds, withHomesGap } from "./screen-holds.ts";
import { migrateDesk, persistedDesk } from "./store.ts";
import { triageDam } from "./triage.ts";
import type { DamRecord, HomesGap, ResultsOfRecord } from "./types.ts";

const PAGE = JSON.parse(readFileSync(new URL("./__fixtures__/nd911_nd00199.json", import.meta.url), "utf8"));
const NSI = JSON.parse(readFileSync(new URL("./__fixtures__/nsi_delhi_ia.json", import.meta.url), "utf8"));
/** The 911 fixture's places as NSI structures: the NSI fixture's records, one at each address point. */
const NSI_PAGE = {
  type: "FeatureCollection",
  features: (PAGE.features as { geometry: unknown }[]).map((f, i) => ({
    type: "Feature",
    properties: { ...NSI.features[i % NSI.features.length].properties, fd_id: 900000 + i },
    geometry: f.geometry,
  })),
};
const answer = (body: unknown) => async () => ({ ok: true, status: 200, json: async () => body });

const SOURCES = [
  { source: "nd911", points: "911 address points", one: "a 911 address point", short: "911", page: PAGE },
  { source: "nsi", points: "NSI structures", one: "an NSI structure", short: "NSI", page: NSI_PAGE },
] as const;

const count = (n: number) => `${n} structure${n === 1 ? "" : "s"}`;
/** A confined, complete terrain layer: the one that lets the triage say "clearly trivial". */
const confined = {
  state: "ready",
  outline: { type: "FeatureCollection", features: [] },
  stats: {
    hitsCorridor: false,
    extent: { wetAc: 40, outerAc: 8, innerAc: 4, sensitivity: 0.3, edgeM: 4000, outShiftM: 20, inShiftM: 10, basis: "routed-probe", stoppedInBasin: false, reachedEdge: false, volumeRatio: 3.5, truncated: false },
  },
  builtAt: "",
  message: null,
  layer: "outline",
} as unknown as OutlineState;

const nd = await loadNdData();
const nid = await loadNidData();

for (const { source, points, one, short, page } of SOURCES) {
  const bare: DamRecord = {
    ...SAMPLE_DAMS.find((d) => d.nid === "ND00199")!,
    classOfRecord: undefined,
    receptors: [],
    receptorSource: source,
  };
  const desk = analyze(bare);
  const strip = floodStrip(bare, desk).strip!;
  const looked: DamRecord = { ...bare, ...nd911LookupPatch(bare, await fetchStructures(bare, strip, answer(page))) };
  /** A terrain layer over the whole looked-up box: it floods homes the straight strip misses. */
  const boxed = (pad = 0): FloodStrip => {
    const [w, s, e, n] = looked.nd911!.bbox;
    const ring = [[w - pad, s - pad], [e + pad, s - pad], [e + pad, n + pad], [w - pad, n + pad], [w - pad, s - pad]];
    return { ...strip, features: [{ ...strip.features[0], geometry: { type: "Polygon", coordinates: [ring] } }] } as unknown as FloodStrip;
  };
  const layer = boxed();
  const padded = (d: DamRecord): DamRecord => ({ ...d, receptors: d.receptors.map((r) => ({ ...r, padSource: "dem", padFt: 40 })) });
  /** The dam after its first Flood step: the homes inside the strip are on it. */
  const first = padded({ ...looked, ...nd911AutoPatch(looked, nd911State(looked, strip, true), desk)! });
  /** The same, saved by a desk that did not record what the user removed. */
  const legacy: DamRecord = { ...first, nd911Removed: undefined };
  const newHomes = looked.nd911!.points.length - first.receptors.length;
  const gapOn = (d: DamRecord, area: FloodStrip | null, against = "routed flood", fromRun = false) => nd911Gap(d, nd911State(d, area, true, against), against, fromRun);
  const run = (over: Partial<ResultsOfRecord> = {}): ResultsOfRecord => ({
    source: "lisflood",
    label: "LISFLOOD-FP (test)",
    files: ["res.max"],
    importedAt: "2026-12-01T00:00:00.000Z",
    crs: "EPSG:32614",
    stats: { peakDepthFt: 9, peakDepthAllFt: 12, wetAc: 100, wetAcAll: 120, farthestKm: 5, maxVelocityFps: 4, arrivalMaxHr: 10, nearestWetM: 5, edgeWetCells: 0, coverKm: 20, cellM: 30, cells: 1, breachLon: 0, breachLat: 0 },
    samples: first.receptors.map((r) => ({ id: r.id, covered: true, depthFt: 0, velocityFps: 0, arrivalHr: null, lon: r.lon!, lat: r.lat! })),
    warnings: [],
    ...over,
  });

  describe(`${points}: a later flood reaches homes the first lookup did not add`, () => {
    it("the fixture has some", () => {
      assert.ok(first.receptors.length > 0 && newHomes > 0, `${first.receptors.length} in the strip, ${newHomes} more in the layer`);
      assert.deepEqual(first.nd911Removed, [], "the first lookup starts the left-out list, empty");
      assert.equal(gapOn(first, strip, "flood strip"), null);
    });

    it("they are added, and the ones already there keep their classification", () => {
      const d = { ...first, receptors: first.receptors.map((r) => ({ ...r, habitable: false })) };
      const p = nd911AutoPatch(d, nd911State(d, layer, true, "routed flood"), desk)!;
      assert.ok(p, "nothing was added for the new layer");
      assert.equal(p.receptors!.length, looked.nd911!.points.length);
      assert.deepEqual(p.receptors!.slice(0, d.receptors.length), d.receptors);
      const next = { ...d, ...p };
      assert.equal(nd911AutoPatch(next, nd911State(next, layer, true), desk), null, "nothing left to add");
      assert.equal(gapOn(next, layer), null);
    });

    it("until the Flood step has added them the screen holds at the count", () => {
      const g = gapOn(first, layer)!;
      assert.equal(g.homes, newHomes);
      assert.equal(withHomesGap(analyze(first), g).screen.label, `Review (${count(newHomes)} not screened)`);
    });

    it("a home the user removed stays out, with the strip and with the layer, until it is added again", () => {
      const id = first.receptors[0].id;
      const st = nd911State(first, strip, true);
      const out = { ...first, ...nd911LeaveOutPatch(first, [id], st.state === "ready" ? st.table : null) };
      assert.ok(!out.receptors.some((r) => r.id === id));
      assert.deepEqual(out.nd911Removed, [id]);
      assert.equal(nd911AutoPatch(out, nd911State(out, strip, true), desk), null);
      const more = { ...out, ...nd911AutoPatch(out, nd911State(out, layer, true), desk)! };
      assert.ok(!more.receptors.some((r) => r.id === id), "the new layer brought a removed home back");
      assert.equal(more.receptors.length, looked.nd911!.points.length - 1);
      assert.equal(gapOn(more, layer), null, "a home left out on purpose does not hold the screen");
      const t = nd911State(more, layer, true);
      assert.ok(t.state === "ready");
      assert.deepEqual(nd911Pending(more, t.table), []);
      const back = { ...more, ...nd911AddPatch(more, t.table.rows.filter((r) => !r.added), desk, t.table) };
      assert.ok(back.receptors.some((r) => r.id === id) && !back.nd911Removed!.includes(id));
    });

    it("taking every home out with the list not shown still keeps them out", () => {
      const out = { ...first, ...nd911LeaveOutPatch(first, undefined, null) };
      assert.deepEqual(out.receptors, []);
      assert.deepEqual(out.nd911Removed, first.receptors.map((r) => r.id));
      assert.equal(nd911AutoPatch(out, nd911State(out, strip, true), desk), null);
    });

    it("a flood past the looked-up box is looked up again, and holds the screen until it is", () => {
      const wide = boxed(0.02);
      const st = nd911State(first, wide, true, "routed flood");
      assert.equal(st.state, "lookup");
      assert.equal(wantsNd911Lookup(first, st), true);
      const g = gapOn(first, wide)!;
      assert.equal(g.homes, null, "how many is not known");
      const s = withHomesGap(analyze(first), g).screen;
      assert.equal(s.level, "Review");
      assert.equal(s.label, `Review (${short} structures not all checked)`);
      assert.match(s.reasons[0], new RegExp(`^The routed flood reaches past the ${points} saved with this dam`));
      assert.ok(nd911Bbox(wide)[0] < looked.nd911!.bbox[0]);
      // Offline the points cannot be looked up: the hold is the same.
      assert.equal(nd911Gap(first, nd911State(first, wide, false, "routed flood"), "routed flood", false)!.homes, null);
    });
  });

  describe(`${points}: a record saved before removals were kept`, () => {
    it("is never added to by itself: a home missing from it may have been removed on purpose", () => {
      assert.equal(nd911AutoPatch(legacy, nd911State(legacy, layer, true), desk), null);
      assert.equal(wantsNd911Lookup(legacy, nd911State(legacy, boxed(0.02), true)), false);
    });

    it("holds the screen, the run of record, the report's dam.json and the triage at the count", () => {
      const before = analyze(legacy);
      assert.equal(before.screen.level, "Low", before.screen.label);
      const g = gapOn(legacy, layer)!;
      assert.equal(g.homes, newHomes);
      const a = withHomesGap(before, g);
      assert.equal(a.screen.level, "Review");
      assert.equal(a.screen.label, `Review (${count(newHomes)} not screened)`);
      assert.equal(
        a.screen.reasons[0],
        `${count(newHomes)} inside the routed flood are not screened: the flood reaches ${points} that are not on this record. Open the Flood step to add them, or to leave them out.`,
      );
      assert.equal(before.screen.level, "Low", "the analysis handed in is not changed");
      const j = JSON.parse(exportDamJson(legacy, a));
      assert.equal(j.screened.level, "Review");
      assert.equal(j.screened.level_label, a.screen.label);
      assert.ok(j.screened.notes.includes(a.screen.reasons[0]));
      const none = { state: "build", message: "" } as OutlineState;
      const t = triageDam(legacy, a, none);
      assert.notEqual(t.recommendation, "trivial");
      assert.ok(t.reasons.includes(a.screen.reasons[0]), JSON.stringify(t.reasons));
    });

    it("a dam the triage would call clearly trivial is uncertain while homes are missing", () => {
      // A small release, with the homes on the record near enough to the dam for the desk to reach them.
      const small = { ...legacy, storageAcFt: 20, receptors: legacy.receptors.map((r) => ({ ...r, distanceKm: 0.3 })) };
      assert.equal(triageDam(small, analyze(small), confined).recommendation, "trivial");
      const g: HomesGap = { homes: 2, against: "routed flood", source };
      const t = triageDam(small, withHomesGap(analyze(small), g), confined);
      assert.equal(t.recommendation, "uncertain");
      assert.equal(t.reasons[0], "Nothing is flooded in the desk's screen, but the screen is held at Review.");
      assert.equal(t.reasons[1], gapHold(g).reason);
    });

    it("a dam that needs a Runner run says the homes are missing too", () => {
      // The homes on the record back on the channel bed: they flood.
      const wet = { ...legacy, receptors: legacy.receptors.map((r) => ({ ...r, padFt: 0 })) };
      const g: HomesGap = { homes: 2, against: "routed flood", source };
      const t = triageDam(wet, withHomesGap(analyze(wet), g), confined);
      assert.equal(t.recommendation, "needs-runner");
      assert.ok(t.reasons.includes(gapHold(g).reason), JSON.stringify(t.reasons));
    });

    it("the user settles it by adding them or by leaving them out, and the record is then kept up to date", () => {
      const st = nd911State(legacy, layer, true);
      assert.ok(st.state === "ready");
      const rows = st.table.rows.filter((r) => !r.added);
      assert.deepEqual(nd911Pending(legacy, st.table), rows);
      const added = { ...legacy, ...nd911AddPatch(legacy, rows, desk, st.table) };
      assert.equal(gapOn(added, layer), null);
      assert.deepEqual(added.nd911Removed, []);
      const left = { ...legacy, ...nd911LeaveOutPatch(legacy, rows.map((r) => seedId(r.nguid, r.lon, r.lat)), st.table) };
      assert.equal(left.receptors.length, legacy.receptors.length);
      assert.equal(gapOn(left, layer), null);
      assert.equal(nd911AutoPatch(left, nd911State(left, layer, true), desk), null);
      assert.deepEqual([added.nd911RemovedPartial, left.nd911RemovedPartial], [undefined, undefined], "a settled list is whole");
      // Only some of them: still not settled, still held. The list is started, as partial, and nothing is added by itself.
      assert.ok(rows.length > 1);
      const some = { ...legacy, ...nd911AddPatch(legacy, rows.slice(0, 1), desk, st.table) };
      assert.deepEqual(some.nd911Removed, []);
      assert.equal(some.nd911RemovedPartial, true);
      assert.equal(nd911AutoPatch(some, nd911State(some, layer, true), desk), null, "nothing is added by itself yet");
      assert.equal(gapOn(some, layer)!.homes, rows.length - 1);
    });

    it("homes taken out one at a time stay out, and the count goes down to nothing", () => {
      const st = nd911State(legacy, layer, true);
      assert.ok(st.state === "ready");
      // One that was on the record, then each missing one by itself.
      const ids = [legacy.receptors[0].id, ...st.table.rows.filter((r) => !r.added).map((r) => seedId(r.nguid, r.lon, r.lat))];
      const wide = boxed(0.02);
      let d = legacy;
      ids.forEach((id, i) => {
        const now = nd911State(d, layer, true);
        assert.ok(now.state === "ready");
        d = { ...d, ...nd911LeaveOutPatch(d, [id], now.table) };
        assert.ok(d.nd911Removed!.includes(id), "what the user left out was not kept");
        assert.ok(!d.receptors.some((r) => r.id === id));
        assert.equal(gapOn(d, layer)?.homes ?? 0, newHomes - i, "a home taken out is not counted as missing");
        const last = i === ids.length - 1;
        assert.equal(!!d.nd911RemovedPartial, !last);
        assert.equal(nd911AutoPatch(d, nd911State(d, layer, true), desk), null);
        // Until the last one is settled the desk adds nothing and looks nothing up by itself; after it, it does again.
        assert.equal(wantsNd911Lookup(d, nd911State(d, wide, true)), last);
      });
      assert.deepEqual([...d.nd911Removed!].sort(), [...ids].sort());
      assert.equal(gapOn(d, layer), null);
      assert.ok(!("nd911RemovedPartial" in JSON.parse(JSON.stringify(d))), "a whole list is saved without the mark");
    });

    it("every home taken out at once is kept too, and the homes never added stay counted", () => {
      const st = nd911State(legacy, layer, true);
      assert.ok(st.state === "ready");
      const d = { ...legacy, ...nd911LeaveOutPatch(legacy, undefined, st.table) };
      assert.deepEqual(d.receptors, []);
      assert.deepEqual(d.nd911Removed, legacy.receptors.map((r) => r.id));
      assert.equal(d.nd911RemovedPartial, true);
      assert.equal(gapOn(d, layer)!.homes, newHomes);
      assert.equal(nd911AutoPatch(d, nd911State(d, layer, true), desk), null);
      // Adding the rest settles it: the ones taken out stay out, and the list is whole.
      const now = nd911State(d, layer, true);
      assert.ok(now.state === "ready");
      const done = { ...d, ...nd911AddPatch(d, nd911Pending(d, now.table), desk, now.table) };
      assert.equal(done.receptors.length, newHomes);
      assert.deepEqual(done.nd911Removed, d.nd911Removed);
      assert.equal(done.nd911RemovedPartial, undefined);
      assert.equal(gapOn(done, layer), null);
    });

    it("the partial list is saved with the record: a desk file, the Report step's dam.json and the desk's own storage", () => {
      const st = nd911State(legacy, layer, true);
      assert.ok(st.state === "ready");
      const id = legacy.receptors[0].id;
      const d = { ...legacy, ...nd911LeaveOutPatch(legacy, [id], st.table) };
      const file = openDeskFile(deskFileText([d], d.id));
      const json = openDeskFile(exportDamJson(d, analyze(d)));
      assert.ok(file.ok && json.ok && json.kind === "record");
      assert.deepEqual([file.notes, json.notes], [[], []]);
      const stored = migrateDesk(JSON.parse(JSON.stringify(persistedDesk({ dams: [d], activeId: d.id, step: "flood" }))), 6).dams[0];
      for (const back of [file.dams[0], json.dams[0], stored]) {
        assert.deepEqual(back.nd911Removed, [id]);
        assert.equal(back.nd911RemovedPartial, true);
        assert.equal(nd911AutoPatch(back, nd911State(back, layer, true), desk), null);
        assert.equal(gapOn(back, layer)!.homes, newHomes);
      }
    });

    it("a mark that is not true or false is dropped with a note", () => {
      const st = nd911State(legacy, layer, true);
      assert.ok(st.state === "ready");
      const d = { ...legacy, ...nd911LeaveOutPatch(legacy, [legacy.receptors[0].id], st.table) };
      const j = JSON.parse(deskFileText([d], d.id));
      j.dams[0].nd911RemovedPartial = "yes";
      const file = openDeskFile(JSON.stringify(j));
      assert.ok(file.ok);
      assert.equal(file.dams[0].nd911RemovedPartial, undefined);
      assert.equal(file.notes.filter((n) => /"nd911RemovedPartial" was not a usable value/.test(n)).length, 1, JSON.stringify(file.notes));
    });
  });

  describe(`${points}: what the hold does to the class`, () => {
    const g: HomesGap = { homes: 3, against: "routed flood", source };
    it("a High stays High and says what is missing; anything lower reads Review", () => {
      const a = analyze(first);
      const at = (level: "High" | "Medium", label: string) => withHomesGap({ ...a, screen: { ...a.screen, level, label } }, g).screen;
      assert.deepEqual([at("High", "High").level, at("High", "High").label], ["High", "High (3 structures not screened)"]);
      assert.equal(at("High", "High (flagged)").label, "High (flagged; 3 structures not screened)");
      assert.deepEqual([at("Medium", "Medium").level, at("Medium", "Medium").label], ["Review", "Review (3 structures not screened; Medium on the desk screen)"]);
    });

    it("the words say which structures, one or many", () => {
      assert.equal(gapHold(g).tag, "3 structures not screened");
      assert.equal(gapHold(g).reason, `3 structures inside the routed flood are not screened: the flood reaches ${points} that are not on this record. Open the Flood step to add them, or to leave them out.`);
      assert.equal(gapHold({ ...g, homes: 1 }).tag, "1 structure not screened");
      assert.equal(gapHold({ ...g, homes: 1 }).reason, `1 structure inside the routed flood is not screened: the flood reaches ${one} that is not on this record. Open the Flood step to add it, or to leave it out.`);
      assert.equal(gapHold({ ...g, homes: null, why: "Why." }).tag, `${short} structures not all checked`);
      assert.equal(gapHold({ ...g, homes: null, why: "Why." }).reason, "Why.");
    });

    it("the desk's own holds come first, and the gap is one more reason", () => {
      // The crest 20 ft off the DEM: analyze() holds the screen, and the label stays that hold's.
      const off = { ...first, demCrestFt: first.crestFt + 20 };
      const a = withHomesGap(analyze(off), g);
      assert.equal(a.screen.label, "Review (crest does not match the DEM)");
      assert.equal(a.screen.reasons[0], gapHold(g).reason);
      assert.deepEqual(reviewHolds(off, a).map((h) => h.tag), ["crest does not match the DEM", "3 structures not screened"]);
      assert.deepEqual(reviewHolds(off, analyze(off)).map((h) => h.tag), ["crest does not match the DEM"]);
    });

    it("an empty list gives its label to the gap and keeps its reason", () => {
      const none = { ...legacy, receptors: [] };
      const before = analyze(none);
      assert.equal(before.screen.label, EMPTY_LIST_LABEL);
      const all = looked.nd911!.points.length;
      const a = withHomesGap(before, gapOn(none, layer)!);
      assert.equal(a.screen.label, `Review (${count(all)} not screened)`);
      assert.deepEqual(a.screen.reasons.slice(1), before.screen.reasons);
      // Under a run of record there is nothing to rank: the desk's held screen stands and the gap is said once.
      const r = { ...none, resultsOfRecord: run({ samples: [] }) };
      const s = analysisOfRecord(r, withHomesGap(analyze(r), gapOn(r, layer, "LISFLOOD-FP (test) run", true)!)).result.screen;
      assert.equal(s.label, `Review (${count(all)} not screened)`);
      assert.equal(s.reasons.filter((l) => / not screened: the flood reaches /.test(l)).length, 1, JSON.stringify(s.reasons));
    });

    // analyze() holds each of these itself, but for an NSI dam before its first lookup: that one is held by its empty
    // list only (screen-holds.ts), as before this change.
    it("no gap for a sample dam, before the first lookup, or with no elevations", () => {
      assert.equal(gapOn({ ...first, receptorSource: undefined }, layer), null);
      assert.equal(gapOn({ ...first, nd911AutoAdded: undefined }, layer), null);
      assert.equal(gapOn({ ...first, crestFt: Number.NaN }, null), null);
      assert.equal(gapOn(first, null)!.homes, null);
      const a = analyze(first);
      assert.equal(withHomesGap(a, null), a, "no gap: the analysis is handed back as it is");
    });

    it("on a dam whose structures are not looked up by the desk, adding and removing keep no list", () => {
      const own = { ...first, receptorSource: undefined, nd911AutoAdded: undefined, nd911Removed: undefined, receptors: [] };
      const st = nd911State(own, strip, true);
      assert.ok(st.state === "ready");
      const p = nd911AddPatch(own, st.table.rows, desk, st.table);
      assert.deepEqual(Object.keys(p), ["receptors"]);
      assert.equal(p.receptors!.length, st.table.rows.length);
      const q = nd911LeaveOutPatch({ ...own, ...p }, undefined, st.table);
      assert.deepEqual(q, { receptors: [] });
      assert.equal(nd911AutoPatch(own, st, desk), null);
    });
  });

  describe(`${points}: an imported run of record floods its own homes`, () => {
    it("homes in the run's flood that are not on the record hold the run's Low", () => {
      const d = { ...legacy, resultsOfRecord: run() };
      assert.equal(analysisOfRecord(d, analyze(d)).result.screen.label, "Low");
      const g = gapOn(d, layer, "LISFLOOD-FP (test) run", true)!;
      assert.equal(g.homes, newHomes);
      const s = analysisOfRecord(d, withHomesGap(analyze(d), g)).result.screen;
      assert.equal(s.level, "Review", s.label);
      assert.equal(s.label, `Review (${count(newHomes)} not screened)`);
      assert.equal(s.reasons.filter((l) => l === gapHold(g).reason).length, 1, JSON.stringify(s.reasons));
      // The run's own High stands, with the count beside it.
      const wet = { ...d, resultsOfRecord: run({ samples: run().samples.map((x) => ({ ...x, depthFt: 9, velocityFps: 5 })) }) };
      const h = analysisOfRecord(wet, withHomesGap(analyze(wet), g)).result.screen;
      assert.deepEqual([h.level, h.label], ["High", `High (${count(newHomes)} not screened)`]);
      const tri = triageDam(d, analysisOfRecord(d, withHomesGap(analyze(d), g)).result, confined);
      assert.equal(tri.recommendation, "uncertain");
      assert.equal(tri.reasons[0], gapHold(g).reason);
    });

    it("the run's High with another hold on the record reads Review, with both reasons", () => {
      const deep = run({ samples: run().samples.map((x) => ({ ...x, depthFt: 9, velocityFps: 5 })) });
      const off = { ...legacy, demCrestFt: legacy.crestFt + 20, resultsOfRecord: deep };
      const g = gapOn(off, layer, "LISFLOOD-FP (test) run", true)!;
      const s = analysisOfRecord(off, withHomesGap(analyze(off), g)).result.screen;
      assert.deepEqual([s.level, s.label], ["Review", "Review (crest does not match the DEM; High on the imported run)"]);
      assert.equal(s.reasons.filter((l) => l === gapHold(g).reason).length, 1, JSON.stringify(s.reasons));
    });

    it("a run that is not loaded holds unless its flood was checked before", () => {
      const d = { ...first, resultsOfRecord: run() };
      const g = gapOn(d, strip, "flood strip", false)!;
      assert.equal(g.homes, null);
      const held = withHomesGap(analyze(d), g).screen;
      assert.match(held.reasons[0], /import the run again/i);
      assert.equal(held.label, `Review (${short} structures not all checked)`);
      const checked = { ...d, nd911RunKey: nd911RunMark(d, d.resultsOfRecord!) };
      assert.equal(gapOn(checked, strip, "flood strip", false), null);
      assert.equal(nd911RunMark(d, run({ importedAt: "2027-01-01T00:00:00.000Z", samples: [] })), checked.nd911RunKey, "the same run again");
      const other = run({ files: ["other.max"] });
      assert.ok(gapOn({ ...checked, resultsOfRecord: other }, strip, "flood strip", false), "another run is not covered by the first one's check");
    });
  });

  describe(`${points}: the run of record is marked as checked only when its own flood was tested`, () => {
    const against = "LISFLOOD-FP (test) run";
    /** A record whose run floods structures that are not on it (the layer is the run's own flood here). */
    const d: DamRecord = { ...legacy, resultsOfRecord: run() };
    const key = nd911RunMark(d, d.resultsOfRecord!);
    /** The next session: the run is the record but its rasters are not loaded, and the desk shows its own strip. */
    const nextSession = (rec: DamRecord, saved: string | undefined) => {
      const next = { ...rec, nd911RunKey: saved };
      const c = nd911Check(next, floodStrip(next, analyze(next)).strip, true, "flood strip", false);
      assert.equal(c.runKey, saved, "a session without the rasters leaves the mark as it is");
      return analysisOfRecord(next, withHomesGap(analyze(next), c.gap)).result.screen;
    };

    it("nothing missing against the run's own flood: marked, and the next session has no hold", () => {
      const c = nd911Check(d, strip, true, against, true);
      assert.deepEqual(c, { gap: null, runKey: key });
      assert.equal(nextSession(d, c.runKey).label, "Low");
    });

    it("structures missing: counted, not marked, and the next session holds", () => {
      const c = nd911Check(d, layer, true, against, true);
      assert.equal(c.gap!.homes, newHomes);
      assert.equal(c.runKey, undefined);
      assert.equal(nextSession(d, c.runKey).label, `Review (${short} structures not all checked)`);
    });

    it("a run marked before whose own flood now reaches structures off the record loses the mark, so the next session holds too", () => {
      // The mark was only ever written. A later check of the same run's flood that found structures missing (the
      // lookup renewed, a record saved without its left-out list) held in that session, and the next one read Low.
      const marked: DamRecord = { ...d, nd911RunKey: key };
      assert.equal(nextSession(d, key).label, "Low", "marked, and nothing known against it");
      const c = nd911Check(marked, layer, true, against, true);
      assert.equal(c.gap!.homes, newHomes);
      assert.equal(c.runKey, undefined, "the mark is taken back");
      assert.equal(analysisOfRecord(marked, withHomesGap(analyze(marked), c.gap)).result.screen.label, `Review (${count(newHomes)} not screened)`);
      const next = nextSession(marked, c.runKey);
      assert.equal(next.label, `Review (${short} structures not all checked)`);
      assert.match(next.reasons[0], /import the run again/i);
      // The same when the run's flood has outgrown the saved lookup: how many are missing is not known.
      const past = nd911Check(marked, boxed(0.01), true, against, true);
      assert.equal(past.gap!.homes, null);
      assert.equal(past.runKey, undefined);
      // Once they are on the record (the Flood step adds them), the same flood marks the run again.
      const st = nd911State(marked, layer, true, against);
      assert.ok(st.state === "ready");
      const added = { ...marked, nd911RunKey: undefined, ...nd911AddPatch(marked, nd911Pending(marked, st.table), desk, st.table) };
      assert.deepEqual(nd911Check(added, layer, true, against, true), { gap: null, runKey: nd911RunMark(added, added.resultsOfRecord!) });
    });

    it("while the run stays checked, a lookup for another flood still covers the box it was checked in", async () => {
      // The desk's own flood, a terrain layer or a changed input asks for a box of its own while the rasters are not
      // loaded. That box took the place of the one the run was checked in, and a house new in the service there was
      // then never compared: the next, larger lookup saved it, the mark stayed, and the dam read Low.
      const marked: DamRecord = { ...d, nd911RunKey: key };
      const [w, s, e, n] = marked.nd911!.bbox;
      const square = (box: number[]) => {
        const [a, b, c, f] = box;
        return { ...strip, features: [{ ...strip.features[0], geometry: { type: "Polygon", coordinates: [[[a, b], [c, b], [c, f], [a, f], [a, b]]] } }] } as unknown as FloodStrip;
      };
      const base = page.features as { properties: Record<string, unknown>; geometry: { type: string; coordinates: number[] } }[];
      const house = [w + (e - w) * 0.93, s + (n - s) * 0.07];
      const added = { ...base[0], properties: { ...base[0].properties, ...(source === "nsi" ? { fd_id: 1999999 } : { Site_NGUID: "{NEW-HOUSE}" }) }, geometry: { type: "Point", coordinates: house } };
      /** The service: what lies in the box asked for, with the new house once it is built. */
      const asked: number[][] = [];
      const service = (built: boolean) => async (url: string) => {
        const q = new URL(url).searchParams;
        const ring = (q.get("bbox") ?? "").split(",").map(Number);
        const box = q.get("geometry")?.split(",").map(Number) ?? [Math.min(...ring.filter((_, i) => i % 2 === 0)), Math.min(...ring.filter((_, i) => i % 2)), Math.max(...ring.filter((_, i) => i % 2 === 0)), Math.max(...ring.filter((_, i) => i % 2))];
        asked.push(box);
        const features = [...base, ...(built ? [added] : [])].filter((x) => { const [lon, lat] = x.geometry.coordinates; return lon >= box[0] && lon <= box[2] && lat >= box[1] && lat <= box[3]; });
        return { ok: true, status: 200, json: async () => ({ type: "FeatureCollection", features }) };
      };
      const look = async (r: DamRecord, area: FloodStrip, built: boolean): Promise<DamRecord> => ({ ...r, ...nd911LookupPatch(r, await fetchStructures(r, area, service(built))) });
      const within = (outer: number[], inner: number[]) => outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];

      // A flood in the north-west that also leaves the saved box, then one over all of it: the house came in between.
      const west = square([w - 0.01, s + (n - s) * 0.5, w + (e - w) * 0.5, n + 0.01]);
      const wide = square([w - 0.01, s - 0.01, e + 0.01, n + 0.01]);
      const second = await look(marked, west, false);
      assert.ok(within(asked[0], marked.nd911!.bbox), "the box asked for covers the one the run was checked in");
      assert.ok(nd911State(second, west, true).state === "ready", "and the flood it was asked for");
      assert.equal(second.nd911RunKey, key, "nothing new in it: the run stays checked");
      assert.equal(nextSession(second, second.nd911RunKey).label, "Low");
      const third = await look(second, wide, true);
      assert.ok(third.nd911!.points.some((p) => Math.abs(p.lon - house[0]) < 1e-5), "the new house is in the saved lookup");
      assert.equal(third.nd911RunKey, undefined, "the run was never tested with it");
      assert.equal(nextSession(third, third.nd911RunKey).label, `Review (${short} structures not all checked)`);
      // The house is found by the second lookup already when it was there then.
      assert.equal((await look(marked, west, true)).nd911RunKey, undefined);

      // With no run checked at this dam point, the lookup is for the flood alone, as before.
      for (const r of [{ ...marked, nd911RunKey: undefined }, { ...marked, resultsOfRecord: undefined }, { ...marked, lat: marked.lat! + 0.002 }]) {
        asked.length = 0;
        const next = await look(r, west, false);
        assert.ok(!within(asked[0], marked.nd911!.bbox));
        // And a mark from before does not come back with the dam point: the lookup no longer covers that flood.
        assert.equal(next.nd911RunKey, undefined);
      }
    });

    it("the mark is for the dam point and direction the run's flood was cut at: moved, the run counts as not checked", () => {
      // A run's flood is its wet cells below the dam line. With the dam point or the direction corrected in a session
      // without the rasters, the same files give another flood, and the old mark still matched: Low, nothing said.
      const marked: DamRecord = { ...first, resultsOfRecord: run(), nd911RunKey: nd911RunMark(first, run()) };
      assert.equal(nextSession(marked, marked.nd911RunKey).label, "Low");
      const site = { type: "Feature" as const, properties: {}, geometry: { type: "Point" as const, coordinates: [first.lon! + 0.002, first.lat!] } };
      const turned = { ...first.geometry, reservoirPoint: { ...site, geometry: { ...site.geometry, coordinates: [first.lon! + 0.01, first.lat! - 0.01] } }, damLine: undefined };
      const moves: [string, Partial<DamRecord>][] = [
        ["latitude retyped", { lat: first.lat! + 0.002 }],
        ["longitude retyped", { lon: first.lon! - 0.002 }],
        ["breach point drawn", { geometry: { ...first.geometry, breachPoint: site } }],
        ["direction turned", { geometry: turned }],
      ];
      for (const [what, move] of moves) {
        const moved = { ...marked, ...move };
        assert.notEqual(nd911RunMark(moved, moved.resultsOfRecord!), marked.nd911RunKey, what);
        const s = nextSession(moved, moved.nd911RunKey);
        assert.equal(s.label, `Review (${short} structures not all checked)`, what);
        assert.match(s.reasons[0], /import the run again/i, what);
        // With the run loaded and its strip cut again at the new dam line, the check marks it for that line.
        const again = nd911Check(moved, strip, true, against, true);
        assert.deepEqual(again, { gap: null, runKey: nd911RunMark(moved, moved.resultsOfRecord!) }, what);
        assert.equal(nextSession(moved, again.runKey).label, "Low", what);
      }
      // An edit that moves neither keeps the mark, and so does a move too small to tell (under 0.1 m).
      for (const same of [{ name: "Renamed" }, { heightFt: first.heightFt + 1 }, { lat: first.lat! + 1e-8 }])
        assert.equal(nd911RunMark({ ...marked, ...same }, marked.resultsOfRecord!), marked.nd911RunKey, JSON.stringify(same));
    });

    it("a flood with nothing in it tests nothing, so the run is not marked on it", () => {
      // No feature holds every lookup box, so the list reads "ready" with no row. A run with no wet cell below the dam
      // line gives no strip today (results.ts stripFromGrid), so the desk does not get here; the rule does not rest on it.
      const empty = { ...strip, features: [] } as FloodStrip;
      const c = nd911Check({ ...first, resultsOfRecord: run() }, empty, true, against, true);
      assert.deepEqual(c, { gap: null, runKey: undefined });
      assert.equal(nextSession({ ...first, resultsOfRecord: run() }, c.runKey).level, "Review");
    });

    it("blank elevations test nothing, so the run is not marked: the hold is there again next session", () => {
      // Clearing the crest to type it again, the datum set back to blank, or the same dam filled from the NID again.
      const blanks: Partial<DamRecord>[] = [{ crestFt: Number.NaN }, { streambedFt: Number.NaN }, { statedDatum: "" }];
      for (const blank of blanks) {
        const c = nd911Check({ ...d, ...blank }, layer, true, against, true);
        assert.deepEqual(c, { gap: null, runKey: undefined }, JSON.stringify(Object.keys(blank)));
        // A mark already there is left as it was: nothing was tested either way.
        assert.equal(nd911Check({ ...d, ...blank, nd911RunKey: key }, layer, true, against, true).runKey, key);
        // With the elevations back and the run no longer loaded, its flood still counts as not checked.
        const s = nextSession(d, c.runKey);
        assert.equal(s.level, "Review", `${Object.keys(blank)}: ${s.label}`);
        assert.match(s.reasons[0], /import the run again/i);
      }
    });

    it("another run loaded over the record's is not the record's own flood: not marked, and it holds", () => {
      // The run loaded is not the one the record names (results.ts recordFlood "other"), so fromRun is false and the
      // flood shown is the terrain layer or the desk strip, as in a session without the rasters.
      const c = nd911Check(d, strip, true, "flood strip", false, "other");
      assert.equal(c.runKey, undefined);
      assert.equal(c.gap!.homes, null);
      assert.match(c.gap!.why!, /the run loaded in this session is not the run on this record/);
      assert.match(c.gap!.why!, /Import that run again on Results/);
      // A saved run that was checked before stays checked: its own flood was tested then.
      assert.deepEqual(nd911Check({ ...d, nd911RunKey: key }, strip, true, "flood strip", false, "other"), { gap: null, runKey: key });
      // Which run is which: by what the files hold, never by when it was imported, what was sampled, or the order
      // its files were picked in.
      assert.equal(sameRun(run(), run({ importedAt: "2027-01-01T00:00:00.000Z", samples: [] })), true);
      assert.equal(sameRun(run({ files: ["res.max", "res.Vmax"] }), run({ files: ["res.Vmax", "res.max"] })), true);
      assert.equal(sameRun(run({ files: ["res.max", "res.Vmax"] }), run({ files: ["res.max"] })), false, "the depth raster alone is another import");
      assert.equal(sameRun(run(), run({ files: ["other.max"] })), false);
      assert.equal(sameRun(run(), run({ stats: { ...run().stats, wetAcAll: 121 } })), false);
      assert.equal(sameRun(undefined, run()), false);
      assert.equal(sameRun(run(), null), false);
    });

    it("the hold says why the run's own flood could not be tested, and never to import a run that is loaded", () => {
      const why = (flood?: "own" | "building" | "empty" | "other" | "absent" | null) => nd911Check(d, strip, true, "flood strip", false, flood).gap!.why!;
      const start = "The structures inside the LISFLOOD-FP (test) flood are not checked";
      for (const f of [undefined, null, "absent", "own"] as const) assert.equal(why(f), `${start}: the run's rasters are not loaded, so it is not known whether it reaches structures that are not on this record. Import the run again on Results, then open the Flood step.`);
      // The record's own run is loaded but gives no strip: importing it again changes nothing.
      assert.match(why("empty"), /^The structures inside the LISFLOOD-FP \(test\) flood are not checked: the run gives no flood strip below the dam /);
      assert.match(why("empty"), /Check the dam location and the downstream direction/);
      assert.doesNotMatch(why("empty"), /rasters are not loaded/);
      assert.equal(why("building"), `${start} yet: the run is being read and its flood strip built.`);
      for (const f of ["empty", "other", "building"] as const) {
        const c = nd911Check(d, strip, true, "flood strip", false, f);
        assert.deepEqual([c.gap!.homes, c.runKey], [null, undefined], f);
        assert.equal(analysisOfRecord(d, withHomesGap(analyze(d), c.gap)).result.screen.label, `Review (${short} structures not all checked)`, f);
      }
    });

    it("no run of record, a dam that is not picked, or one before its first lookup: nothing to mark", () => {
      assert.deepEqual(nd911Check(first, strip, true, "flood strip", false), { gap: null, runKey: undefined });
      assert.equal(nd911Check(legacy, layer, true, "routed flood", false).gap!.homes, newHomes);
      assert.deepEqual(nd911Check({ ...d, receptorSource: undefined }, layer, true, against, true), { gap: null, runKey: undefined });
      assert.deepEqual(nd911Check({ ...d, nd911AutoAdded: undefined }, layer, true, against, true), { gap: null, runKey: undefined });
    });
  });

  describe(`${points}: the check runs on every edit of the record, on every step`, () => {
    it("the structures are placed in a flood once for that flood and lookup, not again on each edit", () => {
      const cache = looked.nd911!;
      const bands = nd911Bands(layer, cache);
      assert.equal(bands.length, cache.points.length);
      assert.deepEqual(bands, cache.points.map((p) => bandAt(layer, p.lon, p.lat)));
      // An edit gives a new record object; the built layer and the saved lookup are still the same objects.
      const edited = { ...first, name: "Edited", receptors: [...first.receptors] };
      assert.equal(edited.nd911, cache);
      assert.equal(nd911Bands(layer, edited.nd911!), bands, "worked out again for the same flood and lookup");
      assert.deepEqual(nd911Check(edited, layer, true, "routed flood", false), nd911Check(first, layer, true, "routed flood", false));
      // Another flood, or a new lookup, is placed for itself.
      assert.notEqual(nd911Bands(strip, cache), bands);
      assert.equal(nd911Bands(strip, cache).filter(Boolean).length, first.receptors.length);
      assert.notEqual(nd911Bands(layer, { ...cache }), bands);
      const fewer = { ...cache, points: cache.points.slice(1) };
      assert.deepEqual(nd911Bands(layer, fewer), bands.slice(1));
      const t = nd911State({ ...first, nd911: fewer }, layer, true);
      assert.ok(t.state === "ready");
      assert.equal(t.table.rows.length + t.table.outside.length, fewer.points.length);
    });
  });

  describe(`${points}: the left-out list and the checked run are saved with the record`, () => {
    const settled: DamRecord = { ...first, nd911Removed: [first.receptors[0].id], receptors: first.receptors.slice(1), resultsOfRecord: run(), nd911RunKey: nd911RunKey(run()) };
    const kept = (d: DamRecord) => [d.nd911Removed, d.nd911RunKey, d.nd911AutoAdded, d.receptorSource, d.receptors.map((r) => [r.id, r.lon, r.lat])];

    it("in a desk file, in the Report step's dam.json and in the desk's own storage", () => {
      const file = openDeskFile(deskFileText([settled], settled.id));
      assert.ok(file.ok);
      assert.deepEqual(file.notes, []);
      assert.deepEqual(kept(file.dams[0]), kept(settled));
      const json = openDeskFile(exportDamJson(settled, analyze(settled)));
      assert.ok(json.ok && json.kind === "record");
      assert.deepEqual(kept(json.dams[0]), kept(settled));
      const stored = JSON.parse(JSON.stringify(persistedDesk({ dams: [settled], activeId: settled.id, step: "flood" })));
      assert.deepEqual(kept(migrateDesk(stored, 6).dams[0]), kept(settled));
    });

    it("an older file or stored desk opens with no list: nothing is added to it and it holds at the count", () => {
      const text = JSON.stringify({ ...JSON.parse(deskFileText([legacy], legacy.id)) });
      assert.ok(!text.includes("nd911Removed"));
      const file = openDeskFile(text);
      assert.ok(file.ok);
      const old = migrateDesk(JSON.parse(JSON.stringify(persistedDesk({ dams: [legacy], activeId: legacy.id, step: "flood" }))), 5).dams[0];
      for (const d of [file.dams[0], old]) {
        assert.equal(d.nd911Removed, undefined);
        assert.equal(d.nd911AutoAdded, true);
        assert.equal(nd911AutoPatch(d, nd911State(d, layer, true), desk), null);
        assert.equal(gapOn(d, layer)!.homes, newHomes);
      }
    });

    it("a list that is not a list of ids is dropped with a note, so the record is held, not trusted", () => {
      for (const bad of ["all", [1, 2], { a: 1 }]) {
        const j = JSON.parse(deskFileText([settled], settled.id));
        j.dams[0].nd911Removed = bad;
        j.dams[0].nd911RunKey = 7;
        const file = openDeskFile(JSON.stringify(j));
        assert.ok(file.ok);
        assert.equal(file.dams[0].nd911Removed, undefined);
        assert.equal(file.dams[0].nd911RunKey, undefined);
        assert.equal(file.notes.filter((n) => /"nd911Removed" was not a usable value|"nd911RunKey" was not a usable value/.test(n)).length, 2, JSON.stringify(file.notes));
      }
    });

    it("filling the record with another dam drops both, and the partial mark, in either picker", () => {
      const partial: DamRecord = { ...settled, nd911RemovedPartial: true };
      const fills = [ndPrefill(nd.byNid.get("ND00486")!, nd, partial), nidPrefill(nid.byNid.get("ND00486")!, nid, partial)];
      for (const { patch, otherDam } of fills) {
        assert.equal(otherDam, true);
        const next = { ...partial, ...patch };
        assert.deepEqual([next.nd911Removed, next.nd911RemovedPartial, next.nd911RunKey, next.nd911AutoAdded, next.nd911, next.receptors], [undefined, undefined, undefined, undefined, undefined, []]);
        assert.ok("nd911Removed" in patch && "nd911RemovedPartial" in patch && "nd911RunKey" in patch);
      }
    });
  });
}

describe("the desk shows what it holds", () => {
  const src = readFileSync(new URL("../../components/crest/desk.tsx", import.meta.url), "utf8");
  it("every step reads the analysis with the missing homes held on it", () => {
    assert.match(src, /const gap = useHomesGap\(dam, analysis\);/);
    assert.match(src, /const result = useMemo\(\(\) => withHomesGap\(analysis, gap\), \[analysis, gap\]\);/);
  });
  it("the list adds and removes through the left-out list, and pads land on the list as it is now", () => {
    assert.match(src, /update\(nd911AddPatch\(dam, rows, result, t\)\)/);
    assert.match(src, /update\(nd911LeaveOutPatch\(dam, ids, t\)\)/);
    assert.doesNotMatch(src, /update\(\{ receptors: (addNd911Seeds|removeNd911Seeds)\(/);
    assert.match(src, /const now = activeDam\(useDesk\.getState\(\)\);[\s\S]{0,300}?takePads\(now\.receptors, receptors\)/);
  });
  // desk.tsx is where the check is applied and has no tests of its own, so the wiring is held here by its text.
  it("the hold and the checked-run mark both come from nd911Check, on the run of record's own flood only", () => {
    assert.match(src, /const \{ fromRun, flood \} = strip;/);
    assert.match(src, /const \{ gap, runKey \} = useMemo\(\(\) => nd911Check\(dam, area, online, against, fromRun, flood\), \[dam, area, online, against, fromRun, flood\]\);/);
    // The mark is written as the check leaves it, set or taken back: "if (runKey && ...)" only ever set it.
    assert.match(src, /if \(dam\.nd911RunKey !== runKey\) update\(\{ nd911RunKey: runKey \}\);/);
    assert.doesNotMatch(src, /if \(runKey && /);
    // One flood for the screen and for the Flood step's lists, lookup and automatic add: the run's strip only when
    // it is the record's own (useStripOfRecord fromRun), never whatever run is loaded under the record's source.
    assert.match(src, /const run = strip\.fromRun && dam\.resultsOfRecord \? dam\.resultsOfRecord\.label : null;/);
    assert.match(src, /const area = run \? strip\.strip : \(ol \?\? strip\.strip\);/);
    assert.match(src, /const \{ online, strip, outline, ol, run, against, area \} = useFloodArea\(dam, result\);/);
    assert.doesNotMatch(src, /strip\.own\b|ownRun/);
    // Neither is worked out in the page itself: for North Dakota only, or with the run marked whatever was tested.
    assert.doesNotMatch(src, /nd911Gap\(|nd911RunKey\(|receptorSource === "nd911" && !!dam\.nd911AutoAdded/);
    // Which strip is the record's own is decided in results.ts recordFlood (tested on real rasters in
    // results.test.ts); the hook only applies it, and takes a strip in only for the dam point it was asked for.
    const flow = readFileSync(new URL("../../components/crest/results-flow.ts", import.meta.url), "utf8");
    assert.match(flow, /const flood = recordFlood\(dam, result, run\);/);
    assert.match(flow, /if \(flood === "own" && run\?\.strip\) return \{ strip: run\.strip, .*fromRun: true, flood \};/);
    assert.equal(flow.match(/fromRun: true/g)?.length, 1);
    assert.match(flow, /patch\(run\.key, \{ damId: run\.damId, source: run\.source, stripKey: ctxKey, strip: undefined \}\);/);
    assert.match(flow, /if \(still\(\) && now\?\.stripKey === ctxKey && now\.importedAt === run\.importedAt\) patch\(run\.key, \{ damId: run\.damId, source: run\.source, strip \}\);/);
  });
  it("the Flood step says the screen holds for the structures off the record only when it does", () => {
    // With a run of record that is not loaded and was checked, the list is against the terrain layer or the desk
    // strip and the screen reads the run: "so the screen says so and does not read Low" was said all the same.
    assert.match(src, /const pendingSaid = result\.homesGap\s+\? ", so the screen says so and does not read Low"/);
    assert.match(src, /not on this record\{pendingSaid\}\. The desk/);
  });
  it("a lookup is saved through nd911LookupPatch, by itself or on a click, and the structures inside are then added", () => {
    assert.equal(src.match(/saveStructures\(dam, lookup, update\)/g)?.length, 2);
    assert.match(src, /const c = await fetchStructures\(dam, lookup\);\s+const now = activeDam\(useDesk\.getState\(\)\);\s+const at = landsOn\(asked, now\);\s+if \(at === "here"\) update\(nd911LookupPatch\(now, c\)\);/);
    assert.equal(src.match(/nd911LookupPatch\(/g)?.length, 1, "nowhere else");
    assert.doesNotMatch(src, /update\(\{ nd911: /);
    assert.match(src, /const p = nd911AutoPatch\(dam, nd911, result\);\s+if \(p\) update\(p\);/);
  });
});
