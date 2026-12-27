// "Apply to this record" with another dam (DWR_Plugins #811): nothing of the first dam's imported run, results or
// model settings may stay on the record. DamIT Desk has two pickers that fill a record, the North Dakota one
// (nd-dams.ts, NdDamPicker.tsx) and the national inventory's (nid-dams.ts, NidDamPicker.tsx), plus the New study
// wizard, which fills its draft record through either; every case here is run through both.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { confirmText as ndConfirmText, loadNdData, prefillPatch as ndPrefill } from "./nd-dams.ts";
import { confirmText as nidConfirmText, loadNidData, newRecordPatch, prefillPatch as nidPrefill } from "./nid-dams.ts";
import { type PipelineAnalysis, STEP_DONE } from "./pipeline.ts";
import { type FreshSettings, otherDamReset, REFILL_LABEL } from "./refill.ts";
import { refillRasters, unansweredRasters } from "./run-jobs.ts";
import { DEFAULT_RUN_FIELDS } from "./run-setup.ts";
import { flagRefillRasters, runFields, setRunFields, useRunStore } from "./run-store.ts";
import { blankDam, emptyDam, SAMPLE_DAMS } from "./samples.ts";
import { applyDefaults, SUITE_VALUES } from "./settings.ts";
import { applyPatch } from "./store.ts";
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
/** Everything otherDamReset clears, as fields of the record. */
const CLEARED = ["resultsOfRecord", "sourceOfRecordChoice", "screeningResult", "hazardResult", "lisflood", "startPool", "startPoolFt", "roughness", "demCheckedKeep"] as const;

for (const { name, fill, confirmText } of PATHS) {
  /** A record of ND00199 with an imported run, a screening, a class and model settings of its own. */
  const first = (): DamRecord => ({
    ...blankDam(),
    ...fill("ND00199").patch,
    resultsOfRecord: run,
    sourceOfRecordChoice: "desk",
    screeningResult: screening,
    hazardResult: hazard,
    lisflood: { cellSizeM: 20, pointX: 600000, pointY: 5200000 },
    startPool: "elevation",
    startPoolFt: 1060,
    roughness: { nChannel: 0.08, nFloodplain: 0.12 },
    demCheckedKeep: true,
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
      assert.doesNotMatch(confirmText(same.replaced), /model run|screening|Classify|flood-model|starting pool|Manning|against the DEM/);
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

  it("New record from NID never takes the run or the settings of the record on screen, another dam's or the same dam's", () => {
    const d = nid.byNid.get("ND00199")!;
    for (const cur of [{ ...blankDam(), nidId: "ND00199", nid: "ND00199", resultsOfRecord: run, lisflood: { cellSizeM: 20 } }, { ...SAMPLE_DAMS[1], resultsOfRecord: run }]) {
      const patch = newRecordPatch(d, nid, cur);
      for (const k of CLEARED) assert.ok(!(k in patch) || patch[k] === undefined, k);
    }
  });

  it("the raster paths typed for the first dam are asked about: Keep / Clear, and Classify clears them unanswered", () => {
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
    // No NID ID to file the new dam under (none, or the old NEW placeholder): every path is asked about.
    for (const none of [undefined, "", " ", "NEW"]) assert.deepEqual(Object.keys(refillRasters(fields, none)), ["depth", "velocity", "wse", "arrival"], String(none));
    assert.deepEqual(refillRasters(DEFAULT_RUN_FIELDS, "ND00486"), {});
    // As the pickers do it, on the record's own run-panel fields: the flags are what the run panel and Classify read.
    setRunFields("desk-aaaaaa", { depth: fields.depth, wse: fields.wse });
    flagRefillRasters("desk-aaaaaa", "ND00486");
    const flagged = useRunStore.getState().foreign["desk-aaaaaa"];
    assert.deepEqual(flagged, { depth: fields.depth, wse: fields.wse });
    assert.deepEqual(unansweredRasters(runFields("desk-aaaaaa"), flagged).map((f) => [f.key, f.folder]), [["depth", "ND00199"], ["wse", "D:/models/run7"]]);
    // A record with no typed paths gets no flags, and old flags of it are forgotten.
    setRunFields("desk-aaaaaa", { depth: "", wse: "" });
    flagRefillRasters("desk-aaaaaa", "ND00486");
    assert.equal(useRunStore.getState().foreign["desk-aaaaaa"], undefined);
  });

  it("each picker, and the New study wizard, hands over a new record's defaults; each picker drops the runs still loaded", () => {
    const src = (f: string) => readFileSync(new URL(`../../components/crest/${f}`, import.meta.url), "utf8");
    for (const f of ["NdDamPicker.tsx", "NidDamPicker.tsx"]) {
      const s = src(f);
      assert.match(s, /prefillPatch\(picked, data, dam, applyDefaults\(blankDam\(\), sharedNow\(\)\.values\)\)/, f);
      assert.match(s, /if \(confirm\.otherDam\) \{\s+dropRunsOf\(dam\);\s+flagRefillRasters\(dam\.id, confirm\.patch\.nidId\);\s+\}\s+update\(confirm\.patch\);/, f);
    }
    const wizard = src("NewStudy.tsx");
    assert.match(wizard, /ndPrefill\(p, ndData, dam, fresh\)/);
    assert.match(wizard, /nidPrefill\(p, nidData, dam, fresh\)/);
    assert.match(src("results-flow.ts"), /export function dropRunsOf\(dam: DamRecord\)/);
  });
});
