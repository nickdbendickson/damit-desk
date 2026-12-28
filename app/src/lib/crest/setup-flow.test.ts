// Setting up one dam (field test 2026-12-01, Swan Buffalo Detention Dam 12, ND00199): new-dam defaults, samples,
// per-dam steps, the datum rules, the DEM-crest datum suggestion, the DEM tie, the one ND dam search, the storage and
// area sources, and the run gate.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { analyze, isNdDam, localCrestRule } from "./engine.ts";
import { nextBlockers, nidIdProblem, runBlockers, stepChecklist } from "./checklist.ts";
import { demDatumCheck } from "./datum-suggest.ts";
import { restoreSamples } from "./desk-file.ts";
import { distanceM, nearestDwr, parseDamId, searchAllDams, dwrJoined, dwrValuePatch } from "./dam-search.ts";
import { guidedNext, guidedPrev } from "./guided.ts";
import { handoffDam } from "./handoff.ts";
import { loadNdData } from "./nd-dams.ts";
import { loadNdStructures } from "./nd-structures.ts";
import { demTieOffer, isSampleRecord, missingForNext, prefillPatch, type NidDam } from "./nid-dams.ts";
import { blankDam, emptyDam, SAMPLE_DAMS } from "./samples.ts";
import { areaSources, knownArea, sourcePatch, storageSources } from "./sources.ts";
import { migrateDesk, useDesk } from "./store.ts";
import type { DamRecord } from "./types.ts";

const nd = (): DamRecord => structuredClone(SAMPLE_DAMS.find((d) => d.id === "nd00199")!);

describe("a new dam", () => {
  it("starts with the datum and the year blank, so the datum shows as missing", () => {
    const d = emptyDam();
    assert.equal(d.statedDatum, "");
    assert.ok(Number.isNaN(d.year));
    assert.ok(missingForNext(d).includes("datum"));
  });
});

describe("samples", () => {
  it("every bundled sample carries the Sample flag, including ND00199", () => {
    for (const d of SAMPLE_DAMS) assert.ok(isSampleRecord(d), d.id);
  });

  it("a user record filled from the NID for ND00199 is not a sample", () => {
    const pick = { nid: "ND00199", name: "Swan Buffalo Detention Dam 12", county: "Cass", lat: 46.98, lon: -97.39 } as unknown as NidDam;
    const src = { nidSource: { url: "", fetchedUtc: "2026-11-01T00:00:00Z", rows: 1, attribution: "" } };
    const user = { ...emptyDam(), ...prefillPatch(pick, src).patch };
    assert.equal(isSampleRecord(user), false);
    // Filling the sample record itself from another dam drops the flag too.
    const other = { ...pick, nid: "ND00971" } as NidDam;
    const s = { ...nd(), ...prefillPatch(other, src, nd()).patch };
    assert.equal(isSampleRecord(s), false);
  });

  it("Restore samples adds only the missing samples and never removes a dam", () => {
    const mine = { ...emptyDam(), id: "desk-mine" };
    const edited = { ...nd(), name: "renamed sample" };
    assert.deepEqual(restoreSamples([mine, edited]).dams.map((d) => d.id), ["desk-mine", "nd00199", "local-sample", "prairie"]);
    assert.equal(restoreSamples([mine, edited]).firstId, "local-sample");
    assert.deepEqual(restoreSamples(SAMPLE_DAMS), { dams: SAMPLE_DAMS, firstId: null, note: "Every sample is already on the desk. Nothing was changed." });

    useDesk.setState({ dams: [mine, edited], activeId: mine.id, step: "record", stepByDam: {}, guidedByDam: {} });
    assert.equal(useDesk.getState().restore(), "Added 2 sample dams to the list. Your dams were not changed.");
    const ids = useDesk.getState().dams.map((d) => d.id);
    assert.deepEqual(ids, ["desk-mine", "nd00199", "local-sample", "prairie"]);
    assert.equal(useDesk.getState().dams[1].name, "renamed sample");
    assert.equal(useDesk.getState().restore(), "Every sample is already on the desk. Nothing was changed.");
  });

  it("an old saved desk gets the flag on its sample records only", () => {
    const old = { dams: [{ ...nd(), isSample: undefined }, { ...emptyDam(), id: "nid-nd00199-abc", nid: "ND00199" }], activeId: "nd00199", step: "setup" };
    const s = migrateDesk(old, 4);
    assert.equal(s.dams[0].isSample, true);
    assert.equal(s.dams[1].isSample, undefined);
    assert.deepEqual(s.stepByDam, {});
  });
});

describe("the step is kept per dam", () => {
  it("selecting a dam opens the step it was on, not Guided setup", () => {
    const a = { ...emptyDam(), id: "desk-a" };
    const b = { ...emptyDam(), id: "desk-b" };
    useDesk.setState({ dams: [a, b], activeId: "desk-a", step: "setup", stepByDam: {}, guidedByDam: {} });
    useDesk.getState().setStep("breach");
    useDesk.getState().select("desk-b");
    assert.equal(useDesk.getState().step, "setup");
    useDesk.getState().setGuided("breach");
    useDesk.getState().select("desk-a");
    assert.equal(useDesk.getState().step, "breach");
    useDesk.getState().select("desk-b");
    assert.equal(useDesk.getState().guidedByDam["desk-b"], "breach");
    useDesk.setState({ dams: SAMPLE_DAMS, activeId: SAMPLE_DAMS[0].id, step: "setup", stepByDam: {}, guidedByDam: {} });
  });

  it("guided Next walks Record → Breach → Flood → Review → Results, and Back the other way", () => {
    assert.deepEqual(guidedNext("record"), { key: "breach", label: "Breach" });
    assert.equal((guidedNext("breach") as { key: string }).key, "terrain");
    assert.equal((guidedNext("terrain") as { key: string }).key, "review");
    assert.deepEqual(guidedNext("review"), { step: "results", label: "Results" });
    assert.equal(guidedPrev("record"), null);
    assert.equal(guidedPrev("breach")?.key, "record");
  });
});

describe("datum rules (engine.ts)", () => {
  it("the 0–300 ft local rule applies only to a Local or blank datum", () => {
    const coastal = { ...nd(), statedDatum: "NAVD88" as const, crestFt: 52, streambedFt: 25, heightFt: 27, demCrestFt: Number.NaN, lat: 30.2, lon: -90.1, nid: "LA00001", geometry: undefined };
    assert.equal(localCrestRule(coastal), false);
    const a = analyze(coastal);
    assert.ok(!a.datum.warnings.some((w) => /No DEM tie|0–300 ft band/.test(w)), JSON.stringify(a.datum.warnings));
    assert.equal(a.datum.crestNavdFt, 52);
    assert.equal(a.datum.streambedNavdFt, 25);
    assert.equal(localCrestRule({ crestFt: 52, statedDatum: "Local" }), true);
  });

  it("the 500–3,600 ft DEM band holds only North Dakota dams", () => {
    const local = structuredClone(SAMPLE_DAMS[1]);
    assert.ok(isNdDam(local));
    assert.equal(analyze({ ...local, demCrestFt: 4200 }).datum.offsetFt, null);
    // A Colorado dam in a local datum ties to a 7,000 ft DEM crest.
    const co = { ...local, nid: "CO01234", geometry: undefined, lat: 39.5, lon: -105.5, demCrestFt: 7000 };
    assert.equal(isNdDam(co), false);
    const a = analyze(co);
    assert.equal(a.datum.crestNavdFt, 7000);
    assert.ok(!a.datum.warnings.some((w) => /No DEM tie/.test(w)));
  });

  it("a crest more than 5 ft from the DEM crest is a stop (screen held) until the user keeps it", () => {
    const off = { ...nd(), demCrestFt: 1083 };
    const a = analyze(off);
    const f = a.datum.flags!.find((w) => /DEM crest/.test(w.text))!;
    assert.equal(f.severity, "stop");
    assert.equal(a.screen.level, "Review");
    const kept = analyze({ ...off, demCheckedKeep: true });
    assert.equal(kept.datum.flags!.find((w) => /DEM crest/.test(w.text))!.severity, "warn");
    assert.notEqual(kept.screen.label, "Review (crest does not match the DEM)");
    // 0.5–5 ft stays a warning.
    assert.equal(analyze({ ...nd(), demCrestFt: 1073 }).datum.flags!.find((w) => /DEM crest/.test(w.text))!.severity, "warn");
  });
});

describe("the DEM crest's datum suggestion (field test: 1071.09 typed, 1071.32 read)", () => {
  const blank = { ...nd(), statedDatum: "" as const, crestFt: 1071.09, demCrestFt: 1071.32 };

  it("matches NAVD88 within 0.5 ft and offers Use NAVD88", () => {
    const c = demDatumCheck(blank, 1.09);
    assert.equal(c.kind, "navd88");
    if (c.kind !== "navd88") return;
    assert.equal(c.apply, true);
    assert.match(c.text, /Matches the DEM \(NAVD88\), Δ 0\.23 ft/);
    const stated = demDatumCheck({ ...blank, statedDatum: "NAVD88" }, 1.09);
    assert.equal(stated.kind === "navd88" && stated.apply, false);
  });

  it("an NGVD29 crest plus the VERTCON shift that matches is NGVD29", () => {
    const c = demDatumCheck({ ...blank, crestFt: 1070.0 }, 1.0887);
    assert.equal(c.kind, "ngvd29");
    assert.match((c as { text: string }).text, /Looks like NGVD29/);
  });

  it("a mismatch warns, and over 5 ft is a stop until 'I checked: keep my value'", () => {
    const warn = demDatumCheck({ ...blank, crestFt: 1068 }, 1.09);
    assert.equal(warn.kind, "mismatch");
    assert.equal(warn.kind === "mismatch" && warn.stop, false);
    assert.match((warn as { text: string }).text, /Doesn't match the DEM by 3\.32 ft: check the crest or the location/);
    const stop = demDatumCheck({ ...blank, crestFt: 1060 }, 1.09);
    assert.equal(stop.kind === "mismatch" && stop.stop, true);
    assert.equal(demDatumCheck({ ...blank, crestFt: 1060, demCheckedKeep: true }, 1.09).kind === "mismatch", true);
    const kept = demDatumCheck({ ...blank, crestFt: 1060, demCheckedKeep: true }, 1.09);
    assert.equal(kept.kind === "mismatch" && kept.stop, false);
    // A blank datum runs no engine, so the checklist lists the stop on the Record step.
    const d = { ...blank, crestFt: 1060 };
    const a = analyze(d);
    assert.ok(stepChecklist(d, a, a).record.some((i) => i.key === "dem-mismatch" && i.kind === "stop"));
  });

  it("a local 0–300 ft crest is left to the DEM tie", () => {
    assert.equal(demDatumCheck({ ...blank, crestFt: 120, statedDatum: "Local" }, 1.09).kind, "local");
  });
});

describe("Tie to DEM crest (nid-dams.ts demTieOffer)", () => {
  const rec = (o: Partial<DamRecord>) => ({ ...blankDam(), ...o });

  it("refuses a crest more than 5 ft off the DEM crest until confirmed", () => {
    const d = rec({ statedDatum: "", crestFt: 1880, streambedFt: 1860, demCrestFt: 1890 });
    const o = demTieOffer(d);
    assert.equal(o.patch, null);
    assert.match(o.needsConfirm ?? "", /over 5 ft/);
    const ok = demTieOffer(d, undefined, true);
    assert.equal(ok.patch?.crestFt, 1880);
    assert.equal(ok.patch?.demCheckedKeep, true);
  });

  it("shifts an entered starting pool with the other elevations", () => {
    const o = demTieOffer(rec({ statedDatum: "Local", crestFt: 130.7, streambedFt: 100.7, demCrestFt: 1890.2, startPool: "elevation", startPoolFt: 128.7 }));
    assert.equal(o.patch?.startPoolFt, 1888.2);
    assert.equal("startPoolFt" in (demTieOffer(rec({ statedDatum: "Local", crestFt: 130.7, streambedFt: 100.7, demCrestFt: 1890.2 })).patch ?? {}), false);
  });
});

describe("NID ID and the run gate (checklist.ts)", () => {
  it("names a missing or wrong NID ID unless the dam is new, a sample or a DWR-only dam", () => {
    assert.match(nidIdProblem({ ...emptyDam(), nid: "" }) ?? "", /No NID ID/);
    assert.match(nidIdProblem({ ...emptyDam(), nid: "Swan 12" }) ?? "", /Not an NID ID \(Swan 12\): pick from the NID or tick New dam/);
    assert.equal(nidIdProblem({ ...emptyDam(), nid: "nd00199" }), null);
    assert.equal(nidIdProblem({ ...emptyDam(), nid: "DWR-2614" }), null);
    assert.equal(nidIdProblem({ ...emptyDam(), nid: "x", isNew: true }), null);
    assert.equal(nidIdProblem(SAMPLE_DAMS[1]), null);
    const d = { ...nd(), isSample: undefined, nid: "Swan 12", nidId: undefined };
    const a = analyze(d);
    assert.ok(stepChecklist(d, a, a).record.some((i) => i.key === "nid-id" && i.kind === "warn"));
  });

  it("every run needs a location: lat/lon, else a drawn point or dam line", () => {
    const d = { ...nd(), lat: undefined, lon: undefined, geometry: undefined };
    assert.deepEqual(nextBlockers(d), ["location"]);
    assert.deepEqual(runBlockers(d).map((i) => i.key), ["missing-location"]);
    assert.deepEqual(nextBlockers({ ...d, geometry: nd().geometry }), []);
  });

  it("a complete sample is ready to run; a new dam lists what is missing", () => {
    for (const s of SAMPLE_DAMS) assert.deepEqual(runBlockers(s), [], s.id);
    const keys = runBlockers(emptyDam()).map((i) => i.key);
    for (const k of ["missing-height", "missing-storage", "missing-crest", "missing-datum", "missing-location"]) assert.ok(keys.includes(k), k);
    const stop = runBlockers({ ...nd(), demCrestFt: 1083 });
    assert.equal(stop.length, 1);
    assert.equal(stop[0].kind, "stop");
    assert.equal(stop[0].target, '[data-fix="demCrestFt"]');
    assert.deepEqual(runBlockers({ ...nd(), demCrestFt: 1083, demCheckedKeep: true }), []);
  });
});

describe("one dam search across the NID and DWR (dam-search.ts)", async () => {
  const data = await loadNdData();
  const { structures } = await loadNdStructures();

  it("needs the prefix for an id", () => {
    assert.deepEqual(parseDamId("dwr 2801"), { system: "DWR", num: 2801, text: "DWR-2801" });
    assert.equal(parseDamId("UNK-2801")?.text, "UNK-2801");
    assert.equal(parseDamId("ND00199")?.system, "NID");
    assert.equal(parseDamId("2801"), null);
  });

  it("DWR-2801 finds ND00199 (its DWR record, joined on the NID ID)", () => {
    const hits = searchAllDams(data, structures, "DWR-2801");
    assert.equal(hits.length, 1);
    assert.equal(hits[0].kind, "nid");
    assert.equal(hits[0].id, "ND00199");
    assert.match(hits[0].note ?? "", /DWR-2801 is the DWR record of ND00199/);
    assert.match(hits[0].label, /Cass County/);
  });

  it("ND00199 finds the NID dam with its DWR number", () => {
    const hits = searchAllDams(data, structures, "ND00199");
    assert.equal(hits[0].id, "ND00199");
    assert.match(hits[0].label, /NID \+ DWR-2801/);
    assert.equal(dwrJoined(data, "ND00199")?.number, "DWR-2801");
  });

  it("a bare 2801 never matches DWR-16789 (UNK-2801, Burleigh County); UNK-2801 does, with its county", () => {
    assert.ok(!searchAllDams(data, structures, "2801").some((h) => h.id === "DWR-16789"));
    const unk = searchAllDams(data, structures, "UNK-2801");
    assert.equal(unk.length, 1);
    assert.equal(unk[0].id, "DWR-16789");
    assert.match(unk[0].label, /Burleigh County/);
    assert.match(unk[0].note ?? "", /UNK-2801 is now DWR-16789/);
  });

  it("offers the nearest DWR structure within 300 m of an NID point, with its distance", () => {
    const s = structures.find((x) => x.kind === "dam" && x.lat != null)!;
    const near = nearestDwr(s.lat! + 0.001, s.lon!, data, structures)!;
    assert.ok(near);
    assert.ok(near.distanceM < 300);
    assert.ok(Math.abs(near.distanceM - distanceM(s.lat! + 0.001, s.lon!, s.lat!, s.lon!)) < 1 || near.distanceM < 111);
    assert.equal(nearestDwr(0, 0, data, structures), null);
    const p = dwrValuePatch(nd(), "heightFt", 24.5, { id: "DWR-1", how: "120 m from the NID point" }, "2026-10-30");
    assert.equal(p.heightFt, 24.5);
    assert.equal(p.provenance?.heightFt?.src, "DWR");
    assert.match(p.provenance?.heightFt?.note ?? "", /DWR-1, 120 m/);
  });
});

describe("one storage and one surface area (sources.ts)", () => {
  const ref = { maxStorageAcFt: 1615.5, normalStorageAcFt: 300, surfaceAreaNormalAc: 40 } as DamRecord["nidRef"];

  it("lists every source side by side, the typed value too", () => {
    const d = { ...nd(), nidRef: ref };
    const s = storageSources(d, { maxPoolStorageAcFt: 1615.5, normalStorageAcFt: 87.8, number: "DWR-2801" });
    assert.deepEqual(s.map((x) => x.label), ["NID max storage", "NID normal storage", "DWR max-pool storage (DWR-2801)", "DWR normal storage (DWR-2801)", "typed"]);
    const p = sourcePatch(d, "storageAcFt", s[0], "2026-12-01");
    assert.equal(p.storageAcFt, 1615.5);
    assert.equal(p.provenance?.storageAcFt?.src, "NID");
  });

  it("a surface area is never 0: blank is unknown and the hand-off leaves it out", () => {
    assert.equal(knownArea(0), undefined);
    assert.equal(knownArea(Number.NaN), undefined);
    assert.equal(knownArea(154.5), 154.5);
    assert.equal("surfaceAreaAc" in handoffDam({ ...nd(), surfaceAreaAc: 0 }), false);
    assert.equal(handoffDam(nd()).surfaceAreaAc, 154.5);
    const a = areaSources({ ...nd(), nidRef: ref, surfaceAreaAc: undefined }, { maxPoolAreaAc: 154.5, normalAreaAc: 29.8 });
    assert.deepEqual(a.map((x) => x.value), [154.5, 29.8, 40]);
  });
});
