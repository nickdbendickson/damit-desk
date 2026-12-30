// "Apply to this record" with another dam (DWR_Plugins #811): nothing of the first dam's imported run, results or
// model settings may stay on the record. DamIT Desk has two pickers that fill a record, the North Dakota one
// (nd-dams.ts, NdDamPicker.tsx) and the national inventory's (nid-dams.ts, NidDamPicker.tsx), plus the New study
// wizard, which fills its draft record through either; every case here is run through both.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { confirmText as ndConfirmText, loadNdData, prefillPatch as ndPrefill } from "./nd-dams.ts";
import { confirmText as nidConfirmText, handoffIds, loadNidData, newRecordPatch, prefillPatch as nidPrefill } from "./nid-dams.ts";
import { type PipelineAnalysis, STEP_DONE } from "./pipeline.ts";
import { type FreshSettings, isSameDam, otherDamReset, OWN_LABEL, REFILL_LABEL, riverWithoutPeak, askedOf, landsOn, siteOf, wizardAfterPick } from "./refill.ts";
import { runsOfDam, type RunState } from "./results-store.ts";
import { refillListed, refillRasters } from "./run-jobs.ts";
import { DEFAULT_RUN_FIELDS } from "./run-setup.ts";
import { clearRefillRasters, runFields, setForeignRasters, setRunFields, useRunStore } from "./run-store.ts";
import { blankDam, emptyDam, SAMPLE_DAMS } from "./samples.ts";
import { applyDefaults, SUITE_VALUES } from "./settings.ts";
import { applyPatch } from "./store.ts";
import { dropReviewOf, type ReviewOutcome, setPendingReview, takePendingReview, useReviewOutcome } from "./structure-review.ts";
import { ACCURACY_PRESETS, DEFAULT_RIVER, refillDefaults, studyChecks, studyRecordPatch } from "./study.ts";
import type { DamRecord } from "./types.ts";

const nd = await loadNdData();
const nid = await loadNidData();

type Filled = { patch: Partial<DamRecord>; replaced: string[]; otherDam: boolean };
type Path = { name: string; fill: (id: string, current?: DamRecord, fresh?: FreshSettings) => Filled; confirmText: (replaced: string[]) => string };
const PATHS: Path[] = [
  { name: "North Dakota picker (nd-dams.ts)", fill: (id, cur, fresh) => ndPrefill(nd.byNid.get(id)!, nd, cur, fresh), confirmText: ndConfirmText },
  { name: "national inventory picker (nid-dams.ts)", fill: (id, cur, fresh) => nidPrefill(nid.byNid.get(id)!, nid, cur, fresh), confirmText: nidConfirmText },
];

const run = { source: "lisflood", label: "LISFLOOD-FP (first dam)", samples: [] } as unknown as DamRecord["resultsOfRecord"];
const screening = { state: "done", label: "Low", reason: null, at: "2026-12-20T00:00:00Z" } as DamRecord["screeningResult"];
const hazard = { suggestedClass: "Low", classifiedAt: "2026-12-20T00:00:00Z", choiceKey: "k", receptorKey: "r", choiceText: "t" } as DamRecord["hazardResult"];
/** What the New study inputs loaded at the first dam (StudyInputs.tsx, RiverSettings.tsx), and Structure Review's rule for it. */
const rainfall = { source: "NOAA Atlas 14", lat: 46.98364, lon: -97.39064, durations: ["24-hr"], ari: [100], depthIn: [[5.1]] } as DamRecord["rainfall"];
const landcover = { path: "C:\\w\\landcover\\ND00199\\nlcd_2021.tif", use: true, source: "NLCD 2021 Land Cover" } as DamRecord["landcover"];
const streamstats = { source: "USGS StreamStats", state: "ND", regions: [], peaks: [{ aepPercent: 1, ari: 100, cfs: 5200 }], outOfRange: [], lat: 46.98364, lon: -97.39064 } as DamRecord["streamstats"];
const crossings = { source: "NHD and TIGER", crossings: [{ lat: 46.97, lon: -97.38, road: "County Road 4" }] } as DamRecord["crossings"];
/** Everything otherDamReset clears, as fields of the record. */
const CLEARED = [
  "resultsOfRecord",
  "sourceOfRecordChoice",
  "screeningResult",
  "hazardResult",
  "habitableRule",
  "lisflood",
  "startPool",
  "startPoolFt",
  "roughness",
  "demCheckedKeep",
  "rainfall",
  "landcover",
  "streamstats",
  "crossings",
] as const;

for (const { name, fill, confirmText } of PATHS) {
  /** A record of ND00199 with an imported run, a screening, a class and model settings of its own. */
  const first = (): DamRecord => ({
    ...blankDam(),
    ...fill("ND00199").patch,
    resultsOfRecord: run,
    sourceOfRecordChoice: "desk",
    screeningResult: screening,
    hazardResult: hazard,
    habitableRule: "reviewed",
    lisflood: { cellSizeM: 20, pointX: 600000, pointY: 5200000 },
    startPool: "elevation",
    startPoolFt: 1060,
    roughness: { nChannel: 0.08, nFloodplain: 0.12 },
    demCheckedKeep: true,
    rainfall,
    landcover,
    streamstats,
    crossings,
  });

  describe(`filling a record with another dam: ${name}`, () => {
    it("leaves nothing of the first dam's run, results or model settings", () => {
      const cur = first();
      const { patch, replaced, otherDam } = fill("ND00486", cur);
      assert.equal(otherDam, true);
      // As the desk applies it (store.ts update).
      const next = applyPatch(cur, patch);
      assert.equal(next.nidId, "ND00486");
      for (const k of CLEARED) assert.equal(next[k], undefined, k);
      const text = confirmText(replaced);
      for (const re of [
        /imported model run used as the source of record \(cleared\)/,
        /last QGIS screening result \(cleared\)/,
        /last Classify result \(cleared\)/,
        /flood-model cell size and dam point \(cleared\)/,
        /starting pool \(back to the shared default\)/,
        /Manning's n \(back to the shared default\)/,
        /your check of the crest against the DEM \(cleared\)/,
        /habitable-structure rule from Structure Review \(back to the default\)/,
        /NOAA Atlas 14 rainfall \(cleared\)/,
        /land cover \(cleared\)/,
        /StreamStats peak flows \(cleared\)/,
        /streams and road crossings \(cleared\)/,
      ])
        assert.match(text, re);
      // No step reads done on the first dam's results any more.
      const a: PipelineAnalysis = { screen: { level: "Low" } };
      for (const step of ["flood", "results", "report"] as const) {
        assert.equal(STEP_DONE[step](cur, a), true, step);
        assert.equal(STEP_DONE[step](next, a), false, step);
      }
    });

    it("the same dam again keeps them: they are this dam's own", () => {
      const cur = first();
      const same = fill("ND00199", cur);
      assert.equal(same.otherDam, false);
      const kept = { ...cur, ...same.patch } as DamRecord;
      for (const k of CLEARED) assert.deepEqual(kept[k], cur[k], k);
      assert.equal(kept.resultsOfRecord, run);
      assert.doesNotMatch(confirmText(same.replaced), /model run|screening|Classify|flood-model|starting pool|Manning|against the DEM|habitable|rainfall|land cover|StreamStats|crossings|peak flow/);
    });

    it("leaves nothing the study inputs loaded at the first dam: its rainfall, land cover, peak flows and crossings", () => {
      // What the next run would have used with nothing said: the first dam's Atlas 14 depths for the storm
      // (storm.py), its land-cover raster as the run's Manning's n (qgis_run.py manning.nlcd), and its StreamStats
      // peak as the river's inflow. Rainfall is only fetched when the record has none (StudyInputs.tsx).
      const river = { peakCfs: 5000, tpHr: 9, baseCfs: 200, peakSource: "USGS StreamStats 100-year (1% AEP)" };
      const cur: DamRecord = { ...first(), study: { type: "river", accuracy: "everyday", river } as DamRecord["study"], lisflood: { cellSizeM: 4 } };
      const { patch, replaced } = fill("ND00486", cur);
      const next = applyPatch(cur, patch);
      for (const k of ["rainfall", "landcover", "streamstats", "crossings", "habitableRule"] as const) assert.equal(next[k], undefined, k);
      // The study is the user's set-up and stays, without the first dam's peak flow: 0 is "not set", which stops Run.
      assert.deepEqual(next.study, { type: "river", accuracy: "everyday", river: { peakCfs: 0, tpHr: 9, baseCfs: 200 } });
      assert.match(confirmText(replaced), /river study's peak flow \(cleared\)/);
      assert.deepEqual(riverWithoutPeak(river), { peakCfs: 0, tpHr: 9, baseCfs: 200 });
      assert.deepEqual(riverWithoutPeak({ ...DEFAULT_RIVER }), DEFAULT_RIVER);
      // A peak typed by hand for the first dam's river goes the same way; one that was never set is not listed.
      const typed = fill("ND00486", { ...cur, study: { ...cur.study!, river: { peakCfs: 800, tpHr: 6, baseCfs: 0 } } });
      assert.equal(typed.patch.study!.river!.peakCfs, 0);
      assert.match(confirmText(typed.replaced), /river study's peak flow/);
      const unset = fill("ND00486", { ...cur, study: { ...cur.study!, river: { ...DEFAULT_RIVER } } });
      assert.ok(!("study" in unset.patch));
      assert.doesNotMatch(confirmText(unset.replaced), /river study's peak flow/);
      // The rule a first Classify left as "legacy" is the default already: cleared, not listed.
      const legacy = fill("ND00486", { ...first(), habitableRule: "legacy" });
      assert.equal(applyPatch({ ...first(), habitableRule: "legacy" }, legacy.patch).habitableRule, undefined);
      assert.doesNotMatch(confirmText(legacy.replaced), /habitable/);
    });

    it("a refilled record starts from the shared defaults, and a new one keeps the ones it was given", () => {
      // A new record's defaults as the desk makes them (Settings: normal pool, floodplain n 0.07).
      const fresh = applyDefaults(blankDam(), { ...SUITE_VALUES, sunny_day_start_pool: "normal_pool", manning_n: 0.07 });
      assert.equal(fresh.startPool, "normal");
      assert.deepEqual(fresh.roughness, { nFloodplain: 0.07 });
      const { patch, replaced } = fill("ND00486", { ...fresh, roughness: { nChannel: 0.05, nFloodplain: 0.2 } }, fresh);
      assert.equal(patch.startPool, "normal");
      assert.deepEqual(patch.roughness, { nFloodplain: 0.07 }, "the first dam's channel n goes too");
      const text = confirmText(replaced);
      assert.doesNotMatch(text, /starting pool/, "unchanged, so not listed");
      assert.match(text, /Manning's n \(back to the shared default\)/);
      // With no defaults given they go back to the built-in ones (top of dam, the engine's n).
      const bare = fill("ND00486", { ...fresh, roughness: { nFloodplain: 0.2 } });
      assert.equal(bare.patch.startPool, undefined);
      assert.equal(bare.patch.roughness, undefined);
      assert.ok("startPool" in bare.patch && "roughness" in bare.patch);
      // "New record from NID" and the batch spread the patch over a record that already has the defaults.
      const made = { ...fresh, ...fill("ND00486").patch };
      assert.equal(made.startPool, "normal");
      assert.deepEqual(made.roughness, { nFloodplain: 0.07 });
      for (const k of ["startPool", "roughness", "lisflood", "resultsOfRecord"]) assert.ok(!(k in fill("ND00486").patch), k);
    });

    it("the New study wizard's draft keeps the shared defaults when a dam is picked for it", () => {
      const draft = applyDefaults(emptyDam(), { ...SUITE_VALUES, sunny_day_start_pool: "normal_pool", manning_n: 0.07 });
      const { patch, replaced, otherDam } = fill("ND00486", draft, draft);
      assert.equal(otherDam, true);
      const next = applyPatch(draft, patch);
      assert.equal(next.startPool, "normal");
      assert.deepEqual(next.roughness, { nFloodplain: 0.07 });
      for (const k of Object.keys(REFILL_LABEL)) assert.ok(!replaced.includes(k), k);
      // Picking another dam afterwards (a second click on the map) is the same.
      const again = applyPatch(next, fill("ND00199", next, draft).patch);
      assert.equal(again.startPool, "normal");
      assert.deepEqual(again.roughness, { nFloodplain: 0.07 });
    });

    it("on a record with a study the cell size stays with the study's dial; the first dam's point still goes", () => {
      const study = { type: "sunny", accuracy: "everyday" } as DamRecord["study"];
      const cur: DamRecord = { ...first(), study, lisflood: { cellSizeM: 4, pointX: 600000, pointY: 5200000 } };
      const { patch, replaced } = fill("ND00486", cur);
      assert.deepEqual(patch.lisflood, { cellSizeM: 4 });
      assert.ok(!("study" in patch), "the study is the user's set-up and stays");
      const text = confirmText(replaced);
      assert.match(text, /flood-model dam point \(cleared\)/);
      assert.doesNotMatch(text, /cell size/);
      // No point set: nothing of the flood model's is cleared, so nothing is listed.
      const noPoint = fill("ND00486", { ...cur, lisflood: { cellSizeM: 4 } });
      assert.deepEqual(noPoint.patch.lisflood, { cellSizeM: 4 });
      assert.doesNotMatch(confirmText(noPoint.replaced), /flood-model/);
      // A study record whose cell size was left blank has none to keep.
      assert.equal(fill("ND00486", { ...cur, lisflood: { pointX: 1, pointY: 2 } }).patch.lisflood, undefined);
    });

    it("a cell size typed for the first dam goes back to the study's dial, as the pickers ask for it", () => {
      const blank = applyDefaults(blankDam(), SUITE_VALUES);
      for (const accuracy of ["screen", "everyday", "final"] as const) {
        const study = { type: "storm", accuracy } as DamRecord["study"];
        const dial = ACCURACY_PRESETS[accuracy].cellM;
        const cur: DamRecord = { ...first(), study, lisflood: { cellSizeM: 37, pointX: 600000, pointY: 5200000 } };
        const fresh = refillDefaults(blank, cur);
        assert.deepEqual(fresh, { startPool: blank.startPool, roughness: blank.roughness, studyCellM: dial });
        const { patch, replaced } = fill("ND00486", cur, fresh);
        assert.deepEqual(patch.lisflood, { cellSizeM: dial }, accuracy);
        const text = confirmText(replaced);
        assert.match(text, /flood-model cell size \(back to the study's setting\)/);
        assert.match(text, /flood-model dam point \(cleared\)/);
        // Already on the dial: nothing changes and nothing is listed.
        const on = fill("ND00486", { ...cur, lisflood: { cellSizeM: dial } }, fresh);
        assert.deepEqual(on.patch.lisflood, { cellSizeM: dial });
        assert.doesNotMatch(confirmText(on.replaced), /flood-model/);
        // Left blank (the Runner's own default) stays blank.
        assert.equal(fill("ND00486", { ...cur, lisflood: {} }, fresh).patch.lisflood, undefined);
      }
      // A record with no study has no dial: the cell size is cleared with the point, as before.
      const plain = refillDefaults(blank, first());
      assert.ok(!("studyCellM" in plain));
      assert.equal(fill("ND00486", first(), plain).patch.lisflood, undefined);
      assert.match(confirmText(fill("ND00486", first(), plain).replaced), /flood-model cell size and dam point \(cleared\)/);
    });

    it("the same dam is the same dam however its NID box was typed", () => {
      // The desk files a record under its NID ID trimmed and in capitals (nid-dams.ts handoffIds), so "nd00199" is
      // ND00199's own record: picking ND00199 for it must not drop its run and settings as another dam's.
      for (const typed of ["nd00199", " ND00199 ", "Nd00199"]) {
        const cur: DamRecord = { ...first(), nidId: undefined, nid: typed };
        const same = fill("ND00199", cur);
        assert.equal(same.otherDam, false, JSON.stringify(typed));
        assert.equal({ ...cur, ...same.patch }.resultsOfRecord, run);
        assert.equal(fill("ND00486", cur).otherDam, true);
      }
      assert.equal(fill("ND00199", { ...first(), nidId: undefined, nid: "" }).otherDam, true);
      assert.equal(fill("ND00199", { ...first(), nidId: "ND00486", nid: "nd00199" }).otherDam, true, "the NID pick comes before the box");
    });

    it("a record is the dam it is filed as: a blank or NEW NID pick does not hide what is in its NID box", () => {
      // The desk files a record under the first of its NID pick and its NID box that names a dam (nid-dams.ts
      // handoffIds). A blank pick, or the old NEW placeholder, hid the box: the record was filed as ND00199, and
      // picking ND00199 for it dropped its run and settings as another dam's.
      for (const nidId of ["", "  ", "NEW", " new "]) {
        const cur: DamRecord = { ...first(), nidId, nid: "ND00199" };
        assert.equal(handoffIds(cur).damId, "ND00199", JSON.stringify(nidId));
        const same = fill("ND00199", cur);
        assert.equal(same.otherDam, false, JSON.stringify(nidId));
        assert.equal(applyPatch(cur, same.patch).resultsOfRecord, run);
        assert.equal(fill("ND00486", cur).otherDam, true);
      }
    });

    it("says what else of the record goes: its structures, a typed reach length and the judgment-zone option", () => {
      // A dam added by hand and filled from a list for the first time: a blank NID box is never the same dam, so
      // this is the other-dam path. The structures typed on it were cleared with nothing said.
      const typed = { ...SAMPLE_DAMS[0].receptors[0], id: "r-olson", name: "Olson farmstead" };
      const cur: DamRecord = { ...blankDam(), nid: "", receptors: [typed], reachKm: 14, judgmentAsProbable: true };
      const { patch, replaced, otherDam } = fill("ND00199", cur);
      assert.equal(otherDam, true);
      const next = applyPatch(cur, patch);
      assert.deepEqual([next.receptors, next.reachKm, next.judgmentAsProbable], [[], undefined, false]);
      const text = confirmText(replaced);
      assert.match(text, /structures and roads on the receptor list \(cleared\)/);
      assert.match(text, /reach length \(back to automatic\)/);
      assert.match(text, /judgment zone \(back to Medium by rule\)/);
      for (const k of Object.keys(OWN_LABEL)) assert.ok(replaced.includes(k), k);
      // Only what the record holds. The five starter receptors of a blank record are the desk's, not the user's.
      const plain = fill("ND00199", { ...blankDam(), nid: "" });
      for (const k of Object.keys(OWN_LABEL)) assert.ok(!plain.replaced.includes(k), k);
      const none = fill("ND00199", { ...blankDam(), nid: "", receptors: [], reachKm: 0, judgmentAsProbable: false });
      for (const k of Object.keys(OWN_LABEL)) assert.ok(!none.replaced.includes(k), k);
      // Structures looked up for the first dam are on the list too, and go.
      const looked = fill("ND00486", { ...first(), receptors: [{ ...typed, source: "nd911" }] });
      assert.ok(looked.replaced.includes("receptors"));
      // The same dam again keeps all three, and lists none.
      const again = fill("ND00199", { ...cur, nid: "ND00199" });
      assert.equal(again.otherDam, false);
      for (const k of ["receptors", "reachKm", "judgmentAsProbable"] as const) assert.ok(!(k in again.patch) && !again.replaced.includes(k), k);
    });

    it("a record that holds none of these lists nothing more than before", () => {
      const { replaced } = fill("ND00486", SAMPLE_DAMS[0]);
      for (const k of Object.keys(REFILL_LABEL)) assert.ok(!replaced.includes(k), k);
    });
  });
}

describe("filling a record with another dam: the shared rule", () => {
  it("both pickers clear and list exactly the same things", () => {
    const cur: DamRecord = {
      ...blankDam(),
      nid: "ND00199",
      nidId: "ND00199",
      resultsOfRecord: run,
      screeningResult: screening,
      hazardResult: hazard,
      lisflood: { cellSizeM: 20 },
      startPool: "normal",
      roughness: { nFloodplain: 0.1 },
      demCheckedKeep: true,
    };
    const want = otherDamReset(cur);
    assert.deepEqual(want.replaced, ["resultsOfRecord", "screeningResult", "hazardResult", "lisflood", "startPool", "roughness", "demCheckedKeep"]);
    const all = otherDamReset({ ...cur, habitableRule: "reviewed", rainfall, landcover, streamstats, crossings, study: { type: "river", accuracy: "screen", river: { peakCfs: 10, tpHr: 6, baseCfs: 0 } } });
    assert.deepEqual(all.replaced.slice(all.replaced.indexOf("demCheckedKeep")), ["demCheckedKeep", "habitableRule", "rainfall", "landcover", "streamstats", "crossings", "riverPeak"]);
    for (const k of all.replaced) assert.ok(REFILL_LABEL[k], k);
    for (const { name, fill, confirmText } of PATHS) {
      const got = fill("ND00486", cur);
      for (const k of Object.keys(want.patch) as (keyof DamRecord)[]) {
        assert.ok(k in got.patch, `${name}: ${k}`);
        assert.deepEqual(got.patch[k], want.patch[k], `${name}: ${k}`);
      }
      assert.deepEqual(got.replaced.slice(-want.replaced.length), want.replaced, name);
      for (const k of want.replaced) assert.ok(confirmText(got.replaced).includes(REFILL_LABEL[k]), `${name}: ${k}`);
    }
  });

  it("no record is the same dam as a blank id or the NEW placeholder", () => {
    assert.equal(isSameDam({ nid: "" }, { nid: "", nidId: undefined }), false);
    assert.equal(isSameDam({ nid: "  " }, { nid: " ", nidId: "" }), false);
    assert.equal(isSameDam({ nid: "NEW" }, { nid: "NEW", nidId: undefined }), false);
    assert.equal(isSameDam({ nid: "new" }, { nid: "", nidId: "NEW" }), false);
    assert.equal(isSameDam({ nid: "ND00199" }, undefined), false);
    // DWR, dugout and unknown-structure ids of the North Dakota list are ids too.
    assert.equal(isSameDam({ nid: "DWR-2801" }, { nid: "dwr-2801", nidId: "" }), true);
    assert.equal(isSameDam({ nid: "UNK-2400" }, { nid: "UNK-2401", nidId: undefined }), false);
  });

  it("the national inventory picker says when it puts the jurisdiction back to the state's preset; the North Dakota one keeps it", () => {
    const custom = { mode: "custom", methods: ["S1"] } as DamRecord["classification"];
    const cur: DamRecord = { ...blankDam(), nid: "", classification: custom };
    const got = nidPrefill(nid.byNid.get("ND00199")!, nid, cur);
    assert.equal(got.patch.classification?.mode, "preset");
    assert.match(nidConfirmText(got.replaced), /jurisdiction and classification methods \(back to the state's preset\)/);
    // Nothing chosen on the record, or the state's preset already: nothing of the user's is replaced.
    assert.ok(!nidPrefill(nid.byNid.get("ND00199")!, nid, { ...cur, classification: undefined }).replaced.includes("classification"));
    assert.ok(!nidPrefill(nid.byNid.get("ND00199")!, nid, { ...cur, classification: got.patch.classification }).replaced.includes("classification"));
    assert.ok(nidPrefill(nid.byNid.get("ND00199")!, nid, { ...cur, classification: { mode: "preset", preset: "FEMA333" } }).replaced.includes("classification"));
    const ndGot = ndPrefill(nd.byNid.get("ND00199")!, nd, cur);
    assert.ok(!("classification" in ndGot.patch) && !ndGot.replaced.includes("classification"));
  });

  it("a study record with no usable accuracy still gets its confirm dialog: the cell size stays as it is", () => {
    // Only a record kept in this browser can hold one (a desk file's study is read by parseStudy). The lookup threw,
    // and the picker's dialog is built from it.
    const blank = applyDefaults(blankDam(), SUITE_VALUES);
    for (const accuracy of [undefined, "custom", "fast"]) {
      const cur = { study: { type: "river", accuracy } } as unknown as DamRecord;
      assert.deepEqual(refillDefaults(blank, cur), { startPool: blank.startPool, roughness: blank.roughness }, String(accuracy));
    }
    const cur: DamRecord = { ...blankDam(), nid: "ND00199", nidId: "ND00199", lisflood: { cellSizeM: 20, pointX: 1 }, study: { type: "river", accuracy: "custom" } as unknown as DamRecord["study"] };
    for (const { name, fill } of PATHS) assert.deepEqual(fill("ND00486", cur, refillDefaults(blank, cur)).patch.lisflood, { cellSizeM: 20 }, name);
  });

  it("the first dam's Structure Review outcome, and a review waiting to be sent, go with it", () => {
    // Both are kept by record id for the session (structure-review.ts), and a refilled record keeps its id: the
    // first dam's "Saved N structure decisions ... and classified again" table showed on the new dam once it had a
    // Classify result, and in its paper report.
    const outcome = { written: 3, cleared: 0, skipped: [], file: "s.gpkg", reclassified: true, at: "2026-12-20T00:00:00Z", judgmentWritten: 0, rule: null } as unknown as ReviewOutcome;
    const waiting = { damId: "desk-aaaaaa", gpkg: "s.gpkg", reviewer: "r", decisions: [] };
    useReviewOutcome.getState().set({ ...outcome, damId: "desk-aaaaaa" });
    setPendingReview(waiting);
    // Another record filled: nothing of this one goes.
    dropReviewOf("desk-bbbbbb");
    assert.equal(useReviewOutcome.getState().outcome?.damId, "desk-aaaaaa");
    assert.ok(takePendingReview("desk-aaaaaa"));
    setPendingReview(waiting);
    dropReviewOf("desk-aaaaaa");
    assert.equal(useReviewOutcome.getState().outcome, null);
    assert.equal(takePendingReview("desk-aaaaaa"), null);
    // Nothing held: nothing to do.
    dropReviewOf("desk-aaaaaa");
    assert.equal(useReviewOutcome.getState().outcome, null);
  });

  it("an answer still on its way for the first dam is not the record's any more", () => {
    // StreamStats (up to a minute), the stream crossings and the DEM crest read are asked for at the dam's point and
    // saved when they land. siteOf is taken when the request starts and again when the answer lands.
    const cur: DamRecord = { ...blankDam(), ...ndPrefill(nd.byNid.get("ND00199")!, nd).patch };
    const asked = siteOf(cur);
    assert.ok(asked);
    const edited: DamRecord = { ...cur, name: "another name", crestFt: 1200, streamstats };
    assert.equal(siteOf(edited), asked, "the same dam at the same place");
    for (const { name, fill } of PATHS) assert.notEqual(siteOf(applyPatch(cur, fill("ND00486", cur).patch)), asked, name);
    assert.notEqual(siteOf({ ...cur, lat: cur.lat! + 0.001 }), asked, "the dam's point moved");
    assert.notEqual(siteOf({ ...cur, nid: "ND00486" }), asked, "another id typed in the NID box");
    assert.equal(siteOf(undefined), null, "the record is gone");
    assert.notEqual(siteOf(undefined), asked);
    // The same question for an answer that is saved on the open record: here, on another place, or another record.
    const start = askedOf(cur);
    assert.equal(landsOn(start, edited), "here");
    for (const { name, fill } of PATHS) assert.equal(landsOn(start, applyPatch(cur, fill("ND00486", cur).patch)), "moved", name);
    assert.equal(landsOn(start, { ...cur, lat: cur.lat! + 0.001 }), "moved");
    assert.equal(landsOn(start, { ...cur, id: "another-record" }), "away", "the same dam on another record");
  });

  it("the New study wizard: a second dam picked through its search box loses the first dam's river peak, and the note says so", () => {
    // The wizard keeps the river's inflow in its own state until Create study. Picked on the map the peak was
    // cleared; picked through "Search by name or NID ID" (the pickers' Apply) it stayed, and Create study wrote the
    // first dam's StreamStats peak on the new dam with its source label, with no red check to stop Run.
    const blank = applyDefaults(emptyDam(), SUITE_VALUES);
    const river = { ...DEFAULT_RIVER, peakCfs: 5200, tpHr: 9, peakSource: "USGS StreamStats 100-year (1% AEP)" };
    for (const { name, fill } of PATHS) {
      const draft: DamRecord = { ...blank, ...fill("ND00199", blank).patch, streamstats };
      const second = fill("ND00486", draft, refillDefaults(blank, draft));
      assert.equal(second.otherDam, true, name);
      const next = applyPatch(draft, second.patch);
      const picked = { nid: "ND00486", name: "Mud Creek Impoundment Dam", otherNames: null };
      const after = wizardAfterPick(river, picked, { otherDam: second.otherDam, list: "NID", riverStudy: true });
      assert.deepEqual(after.river, { peakCfs: 0, tpHr: 9, baseCfs: 0 }, name);
      assert.equal(after.note, "Picked Mud Creek Impoundment Dam (ND00486) from the NID. Check its values on the Record step after Create study. The river's peak flow entered before this dam was picked was cleared: enter it for this dam on Inputs.");
      // As Create study leaves the record: no peak of the first dam's, and the red check that stops Run.
      const made = applyPatch(next, studyRecordPatch(next, { type: "river", accuracy: "everyday", river: after.river }));
      assert.deepEqual([made.nidId, made.streamstats, made.study?.river], ["ND00486", undefined, { peakCfs: 0, tpHr: 9, baseCfs: 0 }], name);
      const checks = studyChecks({ dam: made, study: made.study!, analysis: null, cellM: 4, demCheck: null, aoi: null });
      assert.ok(checks.some((c) => c.id === "river-peak" && c.tone === "red"), name);
    }
    const picked = { nid: "ND00199", name: null, otherNames: "Absaraka Dam ND00199" };
    // The same dam again keeps the peak, and nothing is said about it.
    assert.deepEqual(wizardAfterPick(river, picked, { otherDam: false, list: "NID and DWR lists", riverStudy: true }), {
      river,
      note: "Picked Absaraka Dam ND00199 from the NID and DWR lists. Check its values on the Record step after Create study.",
    });
    // No peak was set, or the study is not a river study: the state is cleared all the same, with nothing to say.
    assert.doesNotMatch(wizardAfterPick(DEFAULT_RIVER, picked, { otherDam: true, list: "NID", riverStudy: true }).note, /cleared/);
    const other = wizardAfterPick(river, { nid: "ND00486" }, { otherDam: true, list: "NID", riverStudy: false });
    assert.deepEqual([other.river.peakCfs, other.river.peakSource, other.note], [0, undefined, "Picked ND00486 from the NID. Check its values on the Record step after Create study."]);
  });

  it("New record from NID never takes the run or the settings of the record on screen, another dam's or the same dam's", () => {
    const d = nid.byNid.get("ND00199")!;
    for (const cur of [{ ...blankDam(), nidId: "ND00199", nid: "ND00199", resultsOfRecord: run, lisflood: { cellSizeM: 20 } }, { ...SAMPLE_DAMS[1], resultsOfRecord: run }]) {
      const patch = newRecordPatch(d, nid, cur);
      for (const k of CLEARED) assert.ok(!(k in patch) || patch[k] === undefined, k);
    }
  });

  it("the raster paths typed for the first dam are cleared with it, and the confirm text says so", () => {
    const fields = {
      ...DEFAULT_RUN_FIELDS,
      depth: "C:\\w\\dams\\ND00199\\storm\\Depth (Max).tif",
      velocity: "C:\\w\\dams\\desk-aaaaaa\\storm\\Velocity (Max).tif",
      wse: "D:/models/run7/wse.tif",
      arrival: "C:\\w\\dams\\ND00486\\storm\\Arrival.tif",
    };
    // Only what is already in the new dam's folder is its own; the record's id is not (the first dam was filed there).
    assert.deepEqual(Object.keys(refillRasters(fields, "ND00486")), ["depth", "velocity", "wse"]);
    assert.deepEqual(Object.keys(refillRasters(fields, " nd00486 ")), ["depth", "velocity", "wse"]);
    // No NID ID to file the new dam under (none, or the old NEW placeholder): every path goes.
    for (const none of [undefined, "", " ", "NEW"]) assert.deepEqual(Object.keys(refillRasters(fields, none)), ["depth", "velocity", "wse", "arrival"], String(none));
    // <work>/dams/NEW is where an older desk put every dam added by hand: a path in it is never the new dam's own.
    const inNew = { ...DEFAULT_RUN_FIELDS, depth: "C:\\w\\dams\\NEW\\storm\\Depth (Max).tif" };
    for (const id of ["NEW", " new ", undefined, "ND00486"]) assert.deepEqual(Object.keys(refillRasters(inNew, id)), ["depth"], String(id));
    assert.deepEqual(refillRasters(DEFAULT_RUN_FIELDS, "ND00486"), {});
    // The confirm dialog names them, for another dam only, and only when there are some.
    const listed = refillListed(["name"], true, fields, "ND00486");
    assert.deepEqual(listed, ["name", "rasterPaths"]);
    assert.match(nidConfirmText(listed), /raster paths typed for Classify \(cleared\)/);
    assert.match(ndConfirmText(listed), /raster paths typed for Classify \(cleared\)/);
    assert.deepEqual(refillListed(["name"], false, fields, "ND00199"), ["name"]);
    assert.deepEqual(refillListed(["name"], true, DEFAULT_RUN_FIELDS, "ND00486"), ["name"]);
    assert.deepEqual(refillListed(["name"], true, undefined, "ND00486"), ["name"]);
    assert.deepEqual(refillListed(["name"], true, { ...DEFAULT_RUN_FIELDS, arrival: fields.arrival }, "ND00486"), ["name"]);
    // As the pickers do it, on the record's own run-panel fields. They are cleared at once: a flag that waits for
    // Keep / Clear lasts for the session only, and after a reload Classify read the first dam's depth raster unasked.
    setRunFields("desk-aaaaaa", { depth: fields.depth, wse: fields.wse, arrival: fields.arrival, railLookup: "C:\\w\\rail.csv" });
    setForeignRasters("desk-aaaaaa", { depth: fields.depth });
    assert.deepEqual(clearRefillRasters("desk-aaaaaa", "ND00486"), ["depth", "wse"]);
    const after = runFields("desk-aaaaaa");
    assert.deepEqual([after.depth, after.wse, after.arrival, after.railLookup], ["", "", fields.arrival, "C:\\w\\rail.csv"]);
    assert.equal(useRunStore.getState().foreign["desk-aaaaaa"], undefined, "nothing is left waiting for an answer");
    // What a reloaded desk reads back (run-store.ts keeps the fields in this browser) has no path of the first dam.
    const saved = JSON.parse(JSON.stringify(useRunStore.getState().fields["desk-aaaaaa"]));
    assert.deepEqual([saved.depth, saved.wse], ["", ""]);
    // A record with no typed paths: nothing to clear.
    assert.deepEqual(clearRefillRasters("desk-bbbbbb", "ND00486"), []);
    assert.equal(useRunStore.getState().fields["desk-bbbbbb"], undefined);
  });

  it("the runs dropped are this record's own, whatever their state, and no other record's", () => {
    const one = (key: string, damId: string, status: RunState["status"]): RunState => ({ key, damId, source: "lisflood", status, inputs: [] });
    const runs = { a: one("a", "desk-aaaaaa", "ready"), b: one("b", "desk-bbbbbb", "ready"), c: { ...one("c", "desk-aaaaaa", "loading"), source: "dsswise" as const }, d: one("d", "desk-aaaaaa", "error") };
    assert.deepEqual(runsOfDam(runs, "desk-aaaaaa").map((r) => r.key), ["a", "c", "d"]);
    assert.deepEqual(runsOfDam(runs, "desk-bbbbbb").map((r) => r.key), ["b"]);
    assert.deepEqual(runsOfDam(runs, "desk-cccccc"), []);
    assert.deepEqual(runsOfDam({}, "desk-aaaaaa"), []);
  });

  it("each picker, and the New study wizard, hands over a new record's defaults; each picker drops the runs still loaded", () => {
    const src = (f: string) => readFileSync(new URL(`../../components/crest/${f}`, import.meta.url), "utf8");
    for (const f of ["NdDamPicker.tsx", "NidDamPicker.tsx"]) {
      const s = src(f);
      assert.match(s, /prefillPatch\(picked, data, dam, refillDefaults\(applyDefaults\(blankDam\(\), sharedNow\(\)\.values\), dam\)\)/, f);
      assert.match(s, /if \(fill\.otherDam\) \{\s+dropRunsOf\(dam\);\s+clearRefillRasters\(dam\.id, fill\.patch\.nidId\);\s+dropReviewOf\(dam\.id\);\s+\}\s+updateDam\(dam\.id, fill\.patch\);\s+onApplied\?\.\(p, fill\.otherDam\);/, f);
      // One way to fill, for the card's button and for a blank record filled at once.
      assert.match(s, /applyFill\(picked, confirm\);/, f);
      assert.equal(s.match(/updateDam\(/g)?.length, 1, f);
      assert.match(s, /<p>\{confirmText\(refillListed\(confirm\.replaced, confirm\.otherDam, typed, confirm\.patch\.nidId\)\)\}<\/p>/, f);
      // In the wizard the record passed in is its draft, which need not be the open one ("Open the existing record" and
      // "New record from NID" open another): a patch of the open record filled the wrong dam.
      assert.doesNotMatch(s, /[^.\w]update\(confirm\.patch\)/, f);
      assert.match(s, /const typed = useRunStore\(\(s\) => s\.fields\[dam\.id\]\);/, f);
    }
    const wizard = src("NewStudy.tsx");
    assert.match(wizard, /const fresh = refillDefaults\(applyDefaults\(emptyDam\(\), sharedNow\(\)\.values\), dam\);/);
    assert.match(wizard, /ndPrefill\(p, ndData, dam, fresh\)/);
    assert.match(wizard, /nidPrefill\(p, nidData, dam, fresh\)/);
    // A second dam picked in the wizard: the peak flow chosen for the first one is in the wizard's own state. The map
    // and the search box (the pickers' Apply) end in the same step, which clears it and writes the note.
    assert.match(wizard, /const next = wizardAfterPick\(river, p, \{ otherDam, list: nd \? "NID and DWR lists" : "NID", riverStudy: type === "river" \}\);\s+setRiver\(next\.river\);\s+setPickedNid\(p\.nid\);\s+setNote\(next\.note\);/);
    assert.match(wizard, /updateDam\(dam\.id, filled\.patch\);\s+afterPick\(p, filled\.otherDam\);/);
    assert.match(wizard, /\{nd \? <NdDamPicker dam=\{dam\} onApplied=\{afterPick\} \/> : <NidDamPicker dam=\{dam\} onApplied=\{afterPick\} \/>\}/);
    assert.doesNotMatch(wizard, /setRiver\(riverWithoutPeak\)/);
    // An answer that lands for a record that is no longer the dam, or the place, it was asked for is not saved.
    const late = /const site = siteOf\(dam\);[\s\S]*?siteOf\(useDesk\.getState\(\)\.dams\.find\(\((\w)\) => \1\.id === (?:dam\.)?id\)\) !== site/;
    assert.match(src("RiverSettings.tsx"), late);
    assert.match(src("StudyInputs.tsx"), late);
    assert.match(src("desk.tsx"), late);
    // The Flood step's answers, each through landsOn: the PLSS sections, the structures (by themselves and on a
    // click), the ground heights of the homes and the terrain layer. They checked only that the same record was open,
    // and a record filled with another dam is the same record.
    const page = src("desk.tsx");
    for (const [what, text] of [
      ["PLSS sections", /const at = landsOn\(asked, activeDam\(useDesk\.getState\(\)\)\);\s+if \(at === "here"\) update\(\{ plss: p \}\);/],
      ["ground heights", /const now = activeDam\(useDesk\.getState\(\)\);\s+if \(landsOn\(asked, now\) !== "here"\) \{\s+todo\.forEach\(\(p\) => padTried\.current\.delete\(padKey\(asked, p\.id\)\)\);\s+return;\s+\}\s+if \(receptors\) update\(\{ receptors: takePads\(now\.receptors, receptors\) \}\);/],
      ["terrain layer", /const at = landsOn\(asked, activeDam\(useDesk\.getState\(\)\)\);\s+if \(at === "away"\) return;\s+if \(at === "moved"\) return setError\(/],
    ] as const) assert.match(page, text, what);
    // A picker, the breach point and the terrain read keep their own guard; no other answer is saved on the id alone.
    assert.doesNotMatch(page, /activeId === id\) update\(/);
    assert.doesNotMatch(page, /d\.id === id\) update\(/);
    const lib = readFileSync(new URL("./run-import.ts", import.meta.url), "utf8");
    assert.match(lib, /for \(const run of runsOfDam\(useResults\.getState\(\)\.runs, dam\.id\)\) dropRun\(dam, run\.source\);/);
  });
});
