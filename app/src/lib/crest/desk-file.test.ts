// Desk backup and restore (desk-file.ts): the desk file round-trips every record whole, a dam.json comes back (whole
// when it carries crest_record, inputs-only otherwise), a bad file is refused with a reason, and opening a file never
// overwrites a dam on the desk.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  DESK_FILE_FORMAT,
  deskFileName,
  deskFileText,
  mergeIntoDesk,
  mergeSummary,
  openDeskFile,
  recordFromFile,
  restoreSamples,
} from "./desk-file.ts";
import { nextBlockers } from "./checklist.ts";
import { analyze } from "./engine.ts";
import { exportDamJson } from "./export.ts";
import { handoffIds } from "./nid-dams.ts";
import { blankDam, emptyDam, SAMPLE_DAMS } from "./samples.ts";
import type { DamRecord } from "./types.ts";

const ok = (r: ReturnType<typeof openDeskFile>) => {
  assert.ok(r.ok, r.ok ? "" : r.reason);
  return r;
};
/** What a record looks like after JSON (NaN -> null) and back through the reader (null -> NaN). */
const viaJson = (d: DamRecord) => JSON.parse(JSON.stringify(d));

describe("dam.json export: a dam added by hand goes out under its own id, never NEW", () => {
  const out = (d: DamRecord) => JSON.parse(exportDamJson(d, analyze(d)));
  const idOf = (d: DamRecord) => out(d).dam_id;

  it("two new records go out under their own ids, the NID box blank or the old NEW; a typed NID ID stays", () => {
    const [a, b] = [blankDam(), blankDam()];
    assert.equal(a.nid, "");
    assert.notEqual(a.id, b.id);
    assert.deepEqual([idOf(a), idOf(b)], [a.id, b.id]);
    for (const nid of ["NEW", " new "]) assert.deepEqual([idOf({ ...a, nid }), idOf({ ...b, nid })], [a.id, b.id], nid);
    assert.equal(idOf({ ...a, nid: "ND00199" }), "ND00199");
  });

  it("two dam.json files with no id open as NEW, and each goes out under its own record's id", () => {
    const open = (name: string) => ok(openDeskFile(JSON.stringify({ name, height_ft: 20, storage_acft: 300 }))).dams[0];
    const [a, b] = [open("Dam A"), open("Dam B")];
    assert.deepEqual([a.nid, b.nid], ["NEW", "NEW"]);
    assert.notEqual(a.id, b.id);
    assert.deepEqual([idOf(a), idOf(b)], [a.id, b.id]);
    assert.deepEqual([out(a).name, out(b).name], ["Dam A", "Dam B"]);
  });

  // The desktop server writes dam.json too (desktop/damit_desktop/handoff.py handoff_ids). Both are held to one list
  // of cases, read by desktop/tests/test_new_dam_ids.py as well, so the two cannot drift apart.
  it("agrees with the desktop server on every case of the shared list", () => {
    type Case = { why: string; dam: { id: string; nid: string; nidId?: string; isNew?: boolean }; dam_id: string; nid_id: string | null; is_new: boolean; is_sample: boolean };
    const file = new URL("../../../desktop/tests/fixtures/handoff_ids.json", import.meta.url);
    const { cases } = JSON.parse(readFileSync(file, "utf8")) as { cases: Case[] };
    assert.ok(cases.length >= 10);
    for (const c of cases) {
      const d: DamRecord = { ...blankDam(), ...c.dam };
      assert.deepEqual(handoffIds(d), { damId: c.dam_id, nidId: c.nid_id, isNew: c.is_new, isSample: c.is_sample }, c.why);
      const j = out(d);
      assert.equal(j.dam_id, c.dam_id, c.why);
      assert.equal(j.is_new, c.is_new, c.why);
      assert.equal(j.is_sample === true, c.is_sample, c.why);
    }
  });
});

describe("desk file", () => {
  it("round-trips the whole desk, including a terrain layer and blank outlet levels", () => {
    const withLayer = {
      ...SAMPLE_DAMS[0],
      outline: {
        builtAt: "2026-11-13T00:00:00Z",
        outline: { type: "FeatureCollection", features: [] },
      },
    } as unknown as DamRecord;
    const dams = [withLayer, ...SAMPLE_DAMS.slice(1), blankDam()];
    const r = ok(openDeskFile(deskFileText(dams, dams[1].id, new Date("2026-11-13T12:00:00Z"))));
    assert.equal(r.kind, "desk");
    assert.equal(r.activeId, dams[1].id);
    assert.equal(r.savedAt, "2026-11-13T12:00:00.000Z");
    assert.deepEqual(r.notes, []);
    assert.equal(r.dams.length, dams.length);
    for (let i = 0; i < dams.length; i++)
      assert.deepEqual(viaJson(r.dams[i]), viaJson(dams[i]), dams[i].name);
    // A blank outlet level is NaN on the desk, not null, after the trip.
    const blank = r.dams.at(-1)!;
    assert.ok(Number.isNaN(blank.spillwayFt) && Number.isNaN(blank.normalPoolFt));
    // The same analysis comes out of the restored record.
    assert.equal(analyze(r.dams[0]).breach.peakCfs, analyze(dams[0]).breach.peakCfs);
  });

  it("names the file by local date", () => {
    assert.equal(deskFileName(new Date(2026, 10, 3)), "damit-desk-2026-11-03.json");
  });

  it("refuses what it cannot read, with a reason, and never throws", () => {
    for (const bad of [
      "",
      "not json",
      "[]",
      "42",
      "null",
      '{"format":"crest-desk"}',
      '{"format":"crest-desk","dams":[]}',
      '{"format":"crest-desk","dams":[1,"x",{}]}',
      '{"hello":1}',
    ]) {
      const r = openDeskFile(bad);
      assert.equal(r.ok, false, bad);
      assert.ok(!r.ok && r.reason.length > 10);
    }
    const newer = openDeskFile(
      JSON.stringify({ format: DESK_FILE_FORMAT, formatVersion: 99, dams: [SAMPLE_DAMS[0]] }),
    );
    assert.ok(!newer.ok && /newer DamIT Desk/.test(newer.reason));
  });

  it("rebuilds each record field by field: wrong types are dropped with a note, unknown keys are not kept", () => {
    const notes: string[] = [];
    const d = recordFromFile(
      {
        ...SAMPLE_DAMS[0],
        heightFt: "tall",
        method: "magic",
        failureMode: "piping",
        receptors: [{ id: "a", kind: "house" }, { nope: 1 }],
        __proto__: { polluted: true },
        onload: "alert(1)",
        geometry: "x",
      },
      notes,
    )!;
    assert.ok(Number.isNaN(d.heightFt), "an unusable number is left blank, not replaced by a placeholder");
    assert.equal(d.method, "froehlich");
    assert.equal(d.receptors.length, 1);
    assert.equal(d.geometry, undefined);
    assert.equal((d as unknown as Record<string, unknown>).onload, undefined);
    assert.ok(notes.some((n) => /"heightFt" .* left blank/.test(n)) && notes.some((n) => /receptor/.test(n)));
    assert.ok(notes.some((n) => /"method" .* left at the default/.test(n)));
    assert.equal(recordFromFile({ name: "no id" }), null);
    assert.equal(recordFromFile({ id: "<img src=x>", name: "bad id" }), null);
    assert.equal(recordFromFile(null), null);
  });

  it("a blank input comes back blank, never as a placeholder number, and is still listed as missing", () => {
    // Crest, breach bottom, height and datum entered; storage, length, drainage, year and DEM crest not. The file used
    // to come back with 200 ac-ft, 800 ft and 4 sq mi, no note, only the location missing, and a peak of 8,042 cfs for
    // 1,779.
    const part: DamRecord = { ...emptyDam(), id: "desk-part", name: "Part filled", statedDatum: "NAVD88", crestFt: 1500, streambedFt: 1478, heightFt: 22 };
    const none: DamRecord = { ...emptyDam(), id: "desk-none" };
    const r = ok(openDeskFile(deskFileText([part, none], part.id)));
    assert.deepEqual(r.notes, []);
    assert.deepEqual(r.dams, [part, none]);
    const missing = (d: DamRecord) => nextBlockers(d);
    assert.ok(missing(part).includes("storage"), missing(part).join());
    for (const [i, d] of [part, none].entries()) assert.deepEqual(missing(r.dams[i]), missing(d), d.name);
    assert.equal(analyze(r.dams[0]).breach.peakCfs, analyze(part).breach.peakCfs);
    // The same through dam.json's whole record, and an unchanged desk is seen as unchanged.
    assert.deepEqual(ok(openDeskFile(exportDamJson(part, analyze(part)))).dams, [part]);
    const m = mergeIntoDesk([part, none], r.dams, "add");
    assert.deepEqual([m.added, m.unchanged, m.copied], [0, 2, 0]);
    // Also when the location boxes were filled and cleared again: the desk holds NaN, the file null.
    const cleared: DamRecord = { ...part, lat: Number.NaN, lon: Number.NaN };
    const again = mergeIntoDesk([cleared], ok(openDeskFile(deskFileText([cleared], part.id))).dams, "add");
    assert.deepEqual([again.added, again.unchanged, again.copied], [0, 1, 0]);
    // A field the file does not have at all is blank too.
    const { storageAcFt: _s, statedDatum: _d, ...rest } = part;
    const old = recordFromFile(rest)!;
    assert.ok(Number.isNaN(old.storageAcFt));
    assert.equal(old.statedDatum, "");
  });

  it("notes every value it cannot use, also in an optional field, and says nothing about a good file", () => {
    for (const s of SAMPLE_DAMS) {
      const notes: string[] = [];
      assert.ok(recordFromFile(viaJson(s), notes));
      assert.deepEqual(notes, [], s.name);
    }
    const bad = { spillwayFt: "1497", normalPoolFt: "1490", lat: "47", surfaceAreaAc: "12", startPoolFt: "9", datumOffsetFt: "1.09" };
    const notes: string[] = [];
    const d = recordFromFile({ ...viaJson(emptyDam()), id: "desk-b", name: "B", ...bad }, notes)!;
    assert.ok(Number.isNaN(d.spillwayFt) && Number.isNaN(d.normalPoolFt) && d.lat === undefined);
    for (const k of Object.keys(bad)) assert.equal(notes.filter((n) => n.includes(`"${k}"`) && /left blank/.test(n)).length, 1, k);
  });

  it("keeps a record's starting pool and Manning's n, and drops unusable ones", () => {
    const dam: DamRecord = { ...blankDam(), id: "p1", startPool: "elevation", startPoolFt: 95.5, roughness: { nChannel: 0.04, nFloodplain: 0.08 } };
    const back = ok(openDeskFile(deskFileText([dam], dam.id, new Date(0))));
    assert.equal(back.kind, "desk");
    const got = back.dams[0];
    assert.equal(got.startPool, "elevation");
    assert.equal(got.startPoolFt, 95.5);
    assert.deepEqual(got.roughness, { nChannel: 0.04, nFloodplain: 0.08 });
    const notes: string[] = [];
    const bad = recordFromFile({ ...viaJson(dam), startPool: "flood", startPoolFt: "high", roughness: { nChannel: "x", nFloodplain: -1, bankfullM: 9 } }, notes);
    assert.ok(bad);
    assert.equal(bad.startPool, undefined);
    assert.equal(bad.startPoolFt, undefined);
    assert.equal(bad.roughness, undefined);
    assert.deepEqual(recordFromFile({ ...viaJson(dam), roughness: { nFloodplain: 0.05, extra: 1 } }, [])?.roughness, { nFloodplain: 0.05 });
  });

  it("skips a second record with the same id inside one file", () => {
    const r = ok(
      openDeskFile(
        JSON.stringify({
          format: DESK_FILE_FORMAT,
          formatVersion: 1,
          dams: [SAMPLE_DAMS[0], SAMPLE_DAMS[0]],
        }),
      ),
    );
    assert.equal(r.dams.length, 1);
    assert.ok(r.notes.some((n) => /same id/.test(n)));
  });
});

describe("dam.json", () => {
  it("written by the Report step comes back as the same record (crest_record), without the terrain layer", () => {
    const dam = { ...SAMPLE_DAMS[0], outline: { big: true } } as unknown as DamRecord;
    const text = exportDamJson(dam, analyze(dam));
    assert.ok(!text.includes('"big"'), "the terrain layer does not go into dam.json");
    const r = ok(openDeskFile(text));
    assert.equal(r.kind, "record");
    assert.deepEqual(viaJson(r.dams[0]), viaJson(SAMPLE_DAMS[0]));
    assert.deepEqual(r.notes, []);
  });

  it("without crest_record (older Crest) comes back from its inputs, saying what was not in the file", () => {
    const dam = SAMPLE_DAMS[0];
    const a = analyze(dam);
    const j = JSON.parse(exportDamJson(dam, a));
    delete j.crest_record;
    const r = ok(openDeskFile(JSON.stringify(j)));
    assert.equal(r.kind, "inputs");
    const d = r.dams[0];
    assert.equal(d.name, dam.name);
    assert.equal(d.nid, dam.nid);
    assert.equal(d.heightFt, dam.heightFt);
    assert.equal(d.storageAcFt, dam.storageAcFt);
    assert.equal(d.statedDatum, "NAVD88");
    assert.equal(d.crestFt, a.datum.crestNavdFt);
    assert.equal(d.method, dam.method);
    assert.equal(d.failureMode, dam.failureMode);
    assert.deepEqual(d.receptors, []);
    assert.ok(r.notes.some((n) => /engineering inputs only/.test(n)));
    // The breach, which depends on the inputs alone, is the same as the original's.
    assert.ok(Math.abs(analyze(d).breach.peakCfs - a.breach.peakCfs) / a.breach.peakCfs < 0.01);
  });

  it("from the desktop's dam folder (top_of_dam_ft, dam_length_ft) is read too", () => {
    const r = ok(
      openDeskFile(
        JSON.stringify({
          name: "Folder dam",
          dam_id: "DWR-1",
          height_ft: 22,
          storage_acft: 310,
          dam_length_ft: 640,
          top_of_dam_ft: 1500.5,
          top_of_dam_datum: "NAVD88 ft",
          lat: 47.1,
          lon: -99.2,
        }),
      ),
    );
    const d = r.dams[0];
    assert.equal(d.lengthFt, 640);
    assert.equal(d.crestFt, 1500.5);
    assert.equal(d.streambedFt, 1478.5);
    assert.ok(r.notes.some((n) => /crest minus the height \(1478\.5 ft\)/.test(n)), r.notes.join("\n"));
    assert.equal(d.statedDatum, "NAVD88");
    assert.equal(d.demCrestFt, 1500.5);
    assert.equal(d.lat, 47.1);
  });

  it("inputs a dam.json does not have are left blank, with a note for the crest", () => {
    const r = ok(openDeskFile(JSON.stringify({ name: "Bare dam", dam_id: "DWR-2", height_ft: 22 })));
    const d = r.dams[0];
    assert.equal(d.heightFt, 22);
    for (const k of ["year", "crestFt", "streambedFt", "storageAcFt", "lengthFt", "drainageMi2", "demCrestFt"] as const)
      assert.ok(Number.isNaN(d[k]), k);
    assert.equal(d.statedDatum, "");
    assert.ok(r.notes.some((n) => /no crest elevation, so it was left blank/.test(n)));
  });

  it("a datum the file does not state is left blank and asked for, never taken as NAVD88", () => {
    const open = (o: object) => {
      const r = ok(openDeskFile(JSON.stringify({ name: "D", dam_id: "DWR-3", height_ft: 22, ...o })));
      return { d: r.dams[0], notes: r.notes.join("\n") };
    };
    const bare = open({ top_of_dam_ft: 1070 });
    assert.equal(bare.d.statedDatum, "");
    assert.ok(Number.isNaN(bare.d.demCrestFt), "a crest of unknown datum is not the DEM's");
    assert.match(bare.notes, /which datum/);
    assert.ok(nextBlockers(bare.d).includes("datum"), nextBlockers(bare.d).join());
    // The Report step wrote crest_datum with a blank crest too; the folder file can hold the breach bottom alone.
    assert.equal(open({ crest_ft: null, crest_datum: "NAVD88" }).d.statedDatum, "");
    assert.equal(open({ streambed_ft: 1048, streambed_datum: "NGVD29" }).d.statedDatum, "NGVD29");
    // Datum words are read as the plugins' vdatum.classify reads them: a crest from the DEM or LiDAR is NAVD88.
    for (const [w, want] of [["DEM", "NAVD88"], ["DEM estimate", "NAVD88"], ["LiDAR", "NAVD88"], ["NAVD 88 ft", "NAVD88"], ["NGVD 1929", "NGVD29"], ["MSL", "NGVD29"], ["assumed", "Local"]]) {
      const r = open({ top_of_dam_ft: 1499.3, top_of_dam_datum: w });
      assert.equal(r.d.statedDatum, want, w);
      assert.doesNotMatch(r.notes, /datum was left blank/, w);
      // The Runner's own guess is named as one; a crest read off the DEM by a person is not.
      assert.equal(/estimate the Runner took from the DEM/.test(r.notes), w === "DEM estimate", w);
    }
    assert.equal(open({ top_of_dam_ft: 1499.3, top_of_dam_datum: "DEM estimate" }).d.demCrestFt, 1499.3);
    for (const w of ["NGVD29 / NAVD88", "xyz"]) {
      const r = open({ top_of_dam_ft: 1499.3, top_of_dam_datum: w });
      assert.equal(r.d.statedDatum, "", w);
      assert.ok(r.notes.includes(`cannot tell the datum from "${w}"`), r.notes);
    }
    // The Report step calls an untied local crest NAVD88 too; its rule says it was not tied.
    const untied = open({ crest_ft: 100, streambed_ft: 80, crest_datum: "NAVD88", datum_rule: "0–300 ft crest, but no DEM crest was entered to tie it. Flagged for review." });
    assert.equal(untied.d.statedDatum, "");
    assert.ok(Number.isNaN(untied.d.demCrestFt));
    assert.match(untied.notes, /not tied to NAVD88/);
    // The user's own datum note, which the rule of a real NAVD88 crest ends with, does not make it untied.
    const own = open({ crest_ft: 1500, crest_datum: "NAVD88", datum_rule: "Elevations treated as NAVD88. 1998 plans, flagged for review; left unconverted." });
    assert.equal(own.d.statedDatum, "NAVD88");
    // Every rule the engine gives a crest it could not tie, written by the Report step without the whole record.
    const local = { ...SAMPLE_DAMS[0], statedDatum: "Local" as const, crestFt: 100, streambedFt: 80 };
    for (const d of [{ ...local, demCrestFt: Number.NaN }, { ...local, demCrestFt: 90 }, { ...local, demCrestFt: 9000 }]) {
      const a = analyze(d);
      const { crest_record: _, ...j } = JSON.parse(exportDamJson(d, a));
      const r = ok(openDeskFile(JSON.stringify(j)));
      assert.equal(r.dams[0].statedDatum, "", a.datum.rule);
    }
    // One note for a breach bottom that cannot be used, and one for each choice the desk does not have.
    const odd = open({ crest_ft: 1500, crest_datum: "NAVD88", streambed_ft: "1478", method: "MacDonald", failure_mode: "overtop", county: 7 });
    assert.equal(odd.d.streambedFt, 1478);
    assert.equal(odd.notes.split("\n").filter((n) => /streambed_ft|breach bottom/.test(n)).length, 1, odd.notes);
    for (const k of ["method", "failure_mode", "county"]) assert.ok(odd.notes.includes(`"${k}" was not a usable value`), k);
    // A value that is there but not a number is named, not called absent.
    const bad = open({ crest_ft: "1500.5", storage_acft: "420" });
    assert.match(bad.notes, /"crest_ft" was not a usable value/);
    assert.match(bad.notes, /"storage_acft" was not a usable value/);
    assert.doesNotMatch(bad.notes, /no crest elevation/);
  });
});

describe("merging an opened file into the desk", () => {
  const desk = SAMPLE_DAMS;
  let n = 0;
  const makeId = () => `desk-new${++n}`;

  it("add: new dams join, identical ones are left, a changed one is added as a copy; nothing on the desk changes", () => {
    const fresh = { ...blankDam(), id: "desk-fresh", name: "Fresh" };
    const edited = { ...desk[1], heightFt: desk[1].heightFt + 5 };
    const m = mergeIntoDesk(desk, [desk[0], edited, fresh], "add", edited.id, makeId);
    assert.deepEqual(m.dams.slice(0, desk.length), desk);
    assert.deepEqual([m.added, m.unchanged, m.copied], [1, 1, 1]);
    const copy = m.dams.find((d) => d.name === `${desk[1].name} (from file)`)!;
    assert.ok(copy && copy.id !== desk[1].id && copy.heightFt === edited.heightFt);
    assert.equal(m.activeId, copy.id);
    assert.equal(new Set(m.dams.map((d) => d.id)).size, m.dams.length);
    const s = mergeSummary({ ok: true, kind: "desk", dams: [], notes: [] }, m, "add");
    assert.match(s, /1 dam added; 1 dam added as a second copy.*1 dam already on the desk/);
  });

  it("a desk saved and opened again on the same desk changes nothing (field order does not matter)", () => {
    const opened = openDeskFile(deskFileText(desk, desk[0].id));
    assert.ok(opened.ok);
    const m = mergeIntoDesk(desk, opened.dams, "add", opened.activeId, makeId);
    assert.deepEqual([m.added, m.unchanged, m.copied], [0, desk.length, 0]);
    assert.deepEqual(m.dams, desk);
  });

  it("replace: the desk becomes the file's dams", () => {
    const only = [{ ...blankDam(), id: "desk-only" }];
    const m = mergeIntoDesk(desk, only, "replace", "missing");
    assert.deepEqual(m.dams, only);
    assert.equal(m.activeId, "desk-only");
  });
});

describe("Restore samples (restoreSamples)", () => {
  const mine = { ...emptyDam(), id: "desk-mine", name: "Mine" };

  it("adds the missing samples after the dams that are there, and changes none of them", () => {
    const existing = [mine, SAMPLE_DAMS[2]];
    const r = restoreSamples(existing);
    assert.deepEqual(r.dams.map((d) => d.id), ["desk-mine", "prairie", "nd00199", "local-sample"]);
    assert.equal(r.dams[0], mine);
    assert.equal(r.dams[1], SAMPLE_DAMS[2]);
    assert.deepEqual(r.dams.slice(2), [SAMPLE_DAMS[0], SAMPLE_DAMS[1]]);
    assert.equal(r.firstId, "nd00199");
    assert.equal(r.note, "Added 2 sample dams to the list. Your dams were not changed.");
    assert.deepEqual(existing, [mine, SAMPLE_DAMS[2]], "the list handed in is not changed");
    // An emptied desk gets all of them back.
    assert.deepEqual(restoreSamples([mine]).dams.slice(1), SAMPLE_DAMS);
  });

  it("the original of an edited sample comes back under an id nothing on the desk has", () => {
    const a = { ...SAMPLE_DAMS[0], heightFt: 40 };
    const b = { ...SAMPLE_DAMS[1], receptors: [] };
    const taken = { ...mine, id: "desk-taken" };
    const ids = ["desk-taken", "nd00199", "desk-free1", "desk-free1", "desk-free2"];
    const r = restoreSamples([a, b, taken, SAMPLE_DAMS[2]], () => ids.shift()!);
    assert.deepEqual(r.dams.map((d) => d.id), ["nd00199", "local-sample", "desk-taken", "prairie", "desk-free1", "desk-free2"]);
    assert.deepEqual(r.dams.slice(4).map((d) => d.name), [`${SAMPLE_DAMS[0].name} (original sample)`, `${SAMPLE_DAMS[1].name} (original sample)`]);
    assert.deepEqual({ ...r.dams[4], id: "nd00199", name: SAMPLE_DAMS[0].name }, SAMPLE_DAMS[0]);
    assert.equal(r.firstId, "desk-free1");
    assert.equal(
      r.note,
      `Added 2 sample dams to the list. Your dams were not changed. "${SAMPLE_DAMS[0].name} (original sample)" and "${SAMPLE_DAMS[1].name} (original sample)" are the samples as they ship now; the ones already in the list differ from them and are still there.`,
    );
    // The copies are the samples from then on: a second click adds nothing.
    assert.deepEqual(restoreSamples(r.dams), { dams: r.dams, firstId: null, note: "Every sample is already on the desk. Nothing was changed." });
  });

  it("a desk saved to a file and opened again still has its samples", () => {
    const opened = openDeskFile(deskFileText(SAMPLE_DAMS, SAMPLE_DAMS[0].id));
    assert.ok(opened.ok);
    assert.equal(restoreSamples(opened.dams).firstId, null);
  });

  it("a sample from an earlier desk is still that sample: its badge and its caption are not something the user changed", () => {
    // A desk file saved by an earlier DamIT Desk and opened today: its samples have no isSample flag (before
    // 2026-12-01, when the badge came in) and an earlier caption (sampleNote), and the store's own migration does not
    // run on a file. They were each added again as "(original sample)", with a note saying the user had changed them;
    // a file of 2026-12-01 or later, which has the flag, brought back only the sample whose caption had changed.
    const earlier = SAMPLE_DAMS.map((s) => {
      const { isSample: _flag, ...rest } = s;
      void _flag;
      return { ...rest, sampleNote: "An earlier caption for this sample." };
    });
    const opened = openDeskFile(deskFileText(earlier, earlier[0].id));
    assert.ok(opened.ok);
    assert.deepEqual(restoreSamples(opened.dams), { dams: opened.dams, firstId: null, note: "Every sample is already on the desk. Nothing was changed." });
    assert.equal(restoreSamples([{ ...SAMPLE_DAMS[0], isSample: undefined, sampleNote: undefined }, SAMPLE_DAMS[1], SAMPLE_DAMS[2]]).firstId, null);
    // One that differs in what the record is screened on (here the datum note the engine reads) comes back beside it,
    // and the note does not say who changed it: an earlier desk shipped it so.
    const r = restoreSamples([{ ...SAMPLE_DAMS[0], datumNote: "Crest converted from NGVD29; do not shift again." }, SAMPLE_DAMS[1], SAMPLE_DAMS[2]], () => "desk-back");
    assert.equal(
      r.note,
      `Added 1 sample dam to the list. Your dams were not changed. "${SAMPLE_DAMS[0].name} (original sample)" is the sample as it ships now; the one already in the list differs from it and is still there.`,
    );
    assert.doesNotMatch(r.note, /you changed/);
  });

  it("a sample a review job ran on is still that sample, unless the rule it counts structures by was changed", () => {
    // "Save review and re-run Classify" writes the rule the reclassify used on the record (desk.tsx pollJob). "legacy"
    // is the default written out (qgis_run.py sends HABITABLE_RULE only for "reviewed"), like the job results beside
    // it; "reviewed" is the box the user ticked in Structure Review.
    const rest = [SAMPLE_DAMS[1], SAMPLE_DAMS[2]];
    assert.equal(restoreSamples([{ ...SAMPLE_DAMS[0], habitableRule: "legacy" }, ...rest]).firstId, null);
    const ticked = restoreSamples([{ ...SAMPLE_DAMS[0], habitableRule: "reviewed" }, ...rest], () => "desk-back");
    assert.equal(ticked.firstId, "desk-back");
    assert.equal(ticked.dams[3].habitableRule, undefined);
  });

  it("the samples are the same in every profile: a sample filled with another dam is not that sample any more", () => {
    const refilled = { ...SAMPLE_DAMS[0], nid: "ND00486", nidId: "ND00486", isSample: undefined, sampleNote: undefined, receptors: [] };
    const r = restoreSamples([refilled, SAMPLE_DAMS[1], SAMPLE_DAMS[2]], () => "desk-back");
    assert.equal(r.dams.length, 4);
    assert.equal(r.dams[3].id, "desk-back");
    assert.equal(r.dams[3].isSample, true);
  });
});

describe("DamIT Desk's own record fields and files", () => {
  const HAZARD = {
    suggestedClass: "High",
    ordinal: "3",
    classifiedAt: "2026-11-13T12:00:00Z",
    choiceKey: "preset:ND",
    receptorKey: "r:3",
    choiceText: "North Dakota preset",
    driving: [{ method: "M2", label: "High", reason: "A residence in the flood", receptors: 1 }],
  };
  const withJurisdiction = {
    ...SAMPLE_DAMS[0],
    isNew: true,
    classification: { mode: "custom", methods: ["S1", "M2"], advisory: true, catalogVersion: "2026.11" },
    hazardResult: HAZARD,
  } as DamRecord;

  it("the New dam box, the jurisdiction choice and the last classify result come back with the desk file", () => {
    const r = ok(openDeskFile(deskFileText([withJurisdiction], withJurisdiction.id)));
    assert.deepEqual(r.notes, []);
    assert.equal(r.dams[0].isNew, true);
    assert.deepEqual(r.dams[0].classification, withJurisdiction.classification);
    assert.deepEqual(r.dams[0].hazardResult, HAZARD);
  });

  it("a classify result without its keys, or a choice without a mode, is left out (it could not be told from a current one)", () => {
    const { choiceKey: _k, ...partial } = HAZARD;
    void _k;
    const d = recordFromFile({ ...withJurisdiction, hazardResult: partial, classification: { preset: "ND" }, isNew: "yes" }, []);
    assert.ok(d);
    assert.equal(d.hazardResult, undefined);
    assert.equal(d.classification, undefined);
    assert.equal(d.isNew, undefined);
  });

  it("the dam folder's dam.json (damit/dam_record, values under fields) opens from its inputs", () => {
    const folderFile = {
      format: "damit/dam_record",
      format_version: 1,
      fields: {
        dam_id: "ND00199",
        name: "Swan Buffalo Detention 12",
        nid_id: "ND00199",
        is_new: true,
        county: "Cass",
        height_ft: 27.5,
        storage_acft: 1612.59,
        dam_length_ft: 1700,
        top_of_dam_ft: 1071.09,
        top_of_dam_datum: "NAVD88",
        streambed_ft: 1043.59,
        lon: -97.39,
        lat: 46.98,
      },
      sources: {},
      status: [],
      conflicts: [],
    };
    const r = ok(openDeskFile(JSON.stringify(folderFile)));
    assert.equal(r.kind, "inputs");
    const d = r.dams[0];
    assert.equal(d.name, "Swan Buffalo Detention 12");
    assert.equal(d.nid, "ND00199");
    assert.equal(d.heightFt, 27.5);
    assert.equal(d.lengthFt, 1700);
    assert.equal(d.crestFt, 1071.09);
    assert.equal(d.streambedFt, 1043.59);
    assert.equal(d.county, "Cass");
    assert.equal(d.isNew, true);
    assert.ok(r.notes.some((n) => /engineering inputs only/.test(n)));
  });
});

describe("the desk file names the DamIT Desk build (fresh install test 2026-11-21)", () => {
  it("writes deskVersion, not crestVersion", () => {
    const j = JSON.parse(deskFileText(SAMPLE_DAMS.slice(0, 1), SAMPLE_DAMS[0].id));
    assert.equal(typeof j.deskVersion, "string");
    assert.ok(j.deskVersion.length > 0);
    assert.equal("crestVersion" in j, false);
    assert.equal(j.format, DESK_FILE_FORMAT, "the format id is unchanged, so older desks still open new files");
    const r = ok(openDeskFile(JSON.stringify(j)));
    assert.equal(r.deskVersion, j.deskVersion);
  });

  it("still reads the build from a file saved before the rename (crestVersion)", () => {
    const j = JSON.parse(deskFileText(SAMPLE_DAMS.slice(0, 1), SAMPLE_DAMS[0].id));
    delete j.deskVersion;
    j.crestVersion = "0.1.2+e6a09ab";
    const r = ok(openDeskFile(JSON.stringify(j)));
    assert.equal(r.kind, "desk");
    assert.equal(r.deskVersion, "0.1.2+e6a09ab");
    assert.equal(r.dams.length, 1);
  });
});
