// Structure Review (structure-review.ts): parsing the server's list, the decision drafts, the keys and before / after.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  changedText,
  compareRows,
  decisionsToSend,
  decisionText,
  draftChanged,
  draftComplete,
  keyAction,
  nextOpen,
  parseOutcome,
  parsePersons,
  parseReviewList,
  reviewable,
  setHabitable,
  setKind,
  setOccupancy,
  setPendingReview,
  profileOf,
  reasonCounts,
  reviewedCsv,
  reviewerName,
  SHORTCUTS,
  viewRows,
  startDraft,
  takePendingReview,
  type Draft,
  type ReviewRow,
} from "./structure-review.ts";

const row = (id: number, over: Partial<ReviewRow> = {}): ReviewRow => ({
  id,
  name: `Structure ${id}`,
  group: 1,
  groupText: "",
  habitable: "Unverified",
  acerType: "House on foundation",
  zone: "JUDGMENT",
  dangerZone: "",
  outcome: "Judgment zone",
  occupancy: "",
  sources: ["NSI"],
  is911: false,
  persons: 0,
  depthFt: 3.2,
  velFps: 2.1,
  reviewed: "",
  notes: "",
  reasons: [],
  at: [-97.35, 46.95],
  bbox: [-97.351, 46.949, -97.349, 46.951],
  shape: [],
  date911: "",
  decision: null,
  ...over,
});

describe("structure review", () => {
  it("is offered for both Hazards' structure layers", () => {
    assert.ok(reviewable({ gpkg: "/w/dams/X/outputs/Classification/Habitable_Structures.gpkg" } as never));
    assert.ok(reviewable({ gpkg: "C:\\w\\Classification\\Habitable_Structures.gpkg" } as never));
    assert.ok(reviewable({ gpkg: "/w/classify/damit_hazard_receptors.gpkg", source: "damit:classify" } as never));
    assert.ok(!reviewable({ gpkg: "/w/Roads_Inundated.gpkg" } as never));
    assert.ok(!reviewable(null));
    assert.equal(profileOf("/w/classify/damit_hazard_receptors.gpkg"), "us");
    assert.equal(profileOf("/w/Habitable_Structures.gpkg"), "nd");
  });

  it("parses the server's list and drops malformed rows", () => {
    const list = parseReviewList({
      gpkg: "g",
      wet: 22,
      unverified: 19,
      rows: [
        { id: 1, group: 1, name: "A", sources: ["NSI", 3], at: [-97, 46], bbox: [1, 2, 3], decision: { habitable: "no", kind: "", note: "barn" } },
        { id: "fd_id:2", group: 1, reasons: ["unverified", 7] },
        { id: 3, group: 9 },
        { id: 2.5, group: 1 },
      ],
      summary: { nd: "High", lij: 4, counts: { wet: 22 } },
    });
    assert.ok(list);
    assert.equal(list.rows.length, 2);
    assert.equal(list.rows[1].id, "fd_id:2");
    assert.deepEqual(list.rows[1].reasons, ["unverified"]);
    assert.equal(list.profile, "nd");
    assert.deepEqual(list.orphans, []);
    assert.deepEqual(list.rows[0].sources, ["NSI"]);
    assert.equal(list.rows[0].bbox, null);
    assert.equal(list.rows[0].decision?.habitable, "no");
    assert.equal(list.summary.nd, "High");
    assert.equal(list.summary.counts.wet, 22);
    assert.equal(list.summary.counts.habitable, 0);
    assert.equal(parseReviewList({}), null);
  });

  it("drafts: a yes defaults to house, a no drops type and persons, a type means yes", () => {
    let d: Draft = startDraft(row(1));
    assert.ok(!draftComplete(d));
    d = setHabitable(d, "yes");
    assert.equal(d.kind, "house");
    assert.ok(draftComplete(d));
    d = { ...setKind(d, "mobile"), persons: 2 };
    assert.equal(decisionText(d), "habitable, mobile home, 2 persons");
    d = setHabitable(d, "no");
    assert.deepEqual([d.habitable, d.kind, d.persons], ["no", "", null]);
    assert.equal(setKind(startDraft(row(1)), "other").habitable, "yes");
  });

  it("unsure is a decision of its own (ND: saved as Hazard's Unverified), not offered for the US profile", () => {
    let d: Draft = { ...setKind(startDraft(row(1)), "mobile"), persons: 4 };
    d = setHabitable(d, "unsure");
    assert.deepEqual([d.habitable, d.kind, d.persons], ["unsure", "", null]);
    assert.ok(draftComplete(d, "nd"));
    assert.ok(!draftComplete(d, "us"));
    assert.equal(decisionText(d), "unsure (unverified)");
    assert.deepEqual(decisionsToSend([row(1)], { 1: { ...d, note: "trees" } }), [{ id: 1, at: [-97.35, 46.95], habitable: "unsure", kind: "", persons: null, note: "trees" }]);
    const list = parseReviewList({ rows: [{ id: 1, group: 4, decision: { habitable: "unsure", time: "2026-12-01 09:14" }, date911: "2022-04-13", shape: [[-97, 46], [-97.1, 46], "x"] }] });
    assert.equal(list?.rows[0].decision?.habitable, "unsure");
    assert.equal(list?.rows[0].decision?.time, "2026-12-01 09:14");
    assert.equal(list?.rows[0].date911, "2022-04-13");
    assert.equal(list?.rows[0].shape.length, 2);
  });

  it("the reviewer is the name set in the desk, else the login name", () => {
    assert.equal(reviewerName(" N. Engineer ", "pierred"), "N. Engineer");
    assert.equal(reviewerName(null, "pierred"), "pierred");
    assert.equal(reviewerName("  ", ""), "");
  });

  it("sends only complete drafts that change what is saved", () => {
    const saved = row(2, { decision: { habitable: "no", kind: "", persons: null, note: "barn", reviewer: "N", date: "2026-11-30", occupancy: "", savedBy: "qgis" } });
    const rows = [row(1), saved, row(3), row(4, { at: null })];
    const drafts: Record<number, Draft> = {
      1: { habitable: "yes", kind: "", persons: null, note: "" }, // no type: incomplete
      2: { habitable: "no", kind: "", persons: null, note: "barn " }, // same as saved
      3: { habitable: "yes", kind: "mobile", persons: 2, note: " trailer " },
      4: { habitable: "no", kind: "", persons: null, note: "" }, // no location
    };
    assert.ok(!draftChanged(saved, drafts[2]));
    assert.deepEqual(decisionsToSend(rows, drafts), [{ id: 3, at: [-97.35, 46.95], habitable: "yes", kind: "mobile", persons: 2, note: "trailer" }]);
    drafts[2] = { ...startDraft(saved), clear: true };
    assert.deepEqual(decisionsToSend(rows, drafts)[0], { id: 2, at: [-97.35, 46.95], clear: true });
  });

  it("Enter goes to the next structure not decided yet", () => {
    const rows = [row(1), row(2, { decision: { habitable: "no", kind: "", persons: null, note: "", reviewer: "", date: "", occupancy: "", savedBy: null } }), row(3), row(4)];
    const drafts: Record<number, Draft> = { 3: { habitable: "no", kind: "", persons: null, note: "" } };
    assert.equal(nextOpen(rows, drafts, 0), 3);
    assert.equal(nextOpen(rows, drafts, 3), 0);
    assert.equal(nextOpen(rows.slice(1, 3), drafts, 0), -1);
  });

  it("maps the keyboard shortcuts", () => {
    assert.deepEqual(keyAction({ key: "j" }), { kind: "move", by: 1 });
    assert.deepEqual(keyAction({ key: "ArrowUp" }), { kind: "move", by: -1 });
    assert.deepEqual(keyAction({ key: "Y" }), { kind: "habitable", value: "yes" });
    assert.deepEqual(keyAction({ key: "n" }), { kind: "habitable", value: "no" });
    assert.deepEqual(keyAction({ key: "m" }), { kind: "type", value: "mobile" });
    assert.deepEqual(keyAction({ key: "d" }), { kind: "type", value: "other" });
    assert.deepEqual(keyAction({ key: "s", metaKey: true }), { kind: "save" });
    // the owner's keys (2026-12-01): H house, M mobile home, N not habitable, U unsure; undo moved to Z / Backspace
    assert.deepEqual(keyAction({ key: "H" }), { kind: "type", value: "house" });
    assert.deepEqual(keyAction({ key: "M" }), { kind: "type", value: "mobile" });
    assert.deepEqual(keyAction({ key: "N" }), { kind: "habitable", value: "no" });
    assert.deepEqual(keyAction({ key: "u" }), { kind: "habitable", value: "unsure" });
    assert.deepEqual(keyAction({ key: "z" }), { kind: "undo" });
    assert.deepEqual(keyAction({ key: "Backspace" }), { kind: "undo" });
    assert.deepEqual(keyAction({ key: "ArrowDown" }), { kind: "move", by: 1 });
    assert.deepEqual(keyAction({ key: "Enter" }), { kind: "next-open" });
    for (const k of ["H", "M", "N", "U", "Enter"]) assert.ok(SHORTCUTS.some(([key]) => key.includes(k)), `${k} is in the help`);
    assert.equal(keyAction({ key: "y", ctrlKey: true }), null);
    assert.equal(keyAction({ key: "q" }), null);
  });

  it("reads persons as blank (by rule) or a whole number", () => {
    assert.equal(parsePersons(""), null);
    assert.equal(parsePersons(" 3 "), 3);
    assert.equal(parsePersons("2.5"), undefined);
    assert.equal(parsePersons("-1"), undefined);
  });

  it("compares before and after, marking what changed", () => {
    const o = parseOutcome({
      before: { nd: "High", tm11: "Significant", lij: 4, counts: { wet: 22, unverified: 19 } },
      after: { nd: "Medium", tm11: "Significant", lij: 1, counts: { wet: 22, unverified: 3 } },
      written: 16,
    });
    assert.ok(o);
    const rows = compareRows(o);
    assert.deepEqual(rows[0], ["ND class", "High", "Medium", true]);
    assert.deepEqual(rows[1], ["ACER TM 11 class", "Significant", "Significant", false]);
    assert.deepEqual(rows[2], ["Lives in jeopardy (LIJ)", "4.0", "1.0", true]);
    assert.deepEqual(rows.find((r) => r[0] === "Unverified"), ["Unverified", "19", "3", true]);
    assert.equal(parseOutcome({ before: {} }), null);
  });

  it("the reclassify diff covers the rule, habitable flooded, judgment zone, roads and rail, and says what changed", () => {
    const o = parseOutcome({
      before: { nd: "High", tm11: "High", lij: 21.3, rule: "legacy", counts: { habitable: 131, judgment: 6, roads: 158, roadsHigh: 4, rail: 13, railHigh: 13, crossings: 18, damsInSeries: 2 } },
      after: { nd: "High", tm11: "Significant", lij: 5.1, rule: "reviewed", counts: { habitable: 117, judgment: 3, roads: 158, roadsHigh: 4, rail: 13, railHigh: 0, crossings: 18, damsInSeries: 1 } },
      written: 7,
      judgmentWritten: 14,
      rule: "reviewed",
    })!;
    assert.equal(o.judgmentWritten, 14);
    assert.equal(o.rule, "reviewed");
    const rows = compareRows(o);
    const get = (l: string) => rows.find((r) => r[0] === l);
    assert.deepEqual(get("Habitability rule"), ["Habitability rule", "existing rule", "911 / reviewed", true]);
    assert.deepEqual(get("Habitable flooded"), ["Habitable flooded", "131", "117", true]);
    assert.deepEqual(get("Habitable in the judgment zone"), ["Habitable in the judgment zone", "6", "3", true]);
    assert.deepEqual(get("Roads overtopped"), ["Roads overtopped", "158", "158", false]);
    assert.deepEqual(get("Rail stretches, ND High"), ["Rail stretches, ND High", "13", "0", true]);
    assert.deepEqual(get("ND class"), ["ND class", "High", "High", false]);
    const text = changedText(rows);
    assert.match(text, /^ACER TM 11 class High → Significant; Lives in jeopardy \(LIJ\) 21\.3 → 5\.1; Habitability rule/);
    assert.ok(!text.includes("Roads overtopped"));
    assert.equal(changedText(compareRows({ before: o.before, after: o.before })), "");
    // the US profile has no rule, roads or rail figures: they are left out when both sides are empty
    const us = compareRows(parseOutcome({ before: { nd: "High" }, after: { nd: "Low" } })!, true);
    assert.ok(!us.some((r) => /rule|Roads|Rail|Bridges|Dams in series/.test(r[0])));
  });

  it("hands the pending review to the job starter once, for its own dam", () => {
    setPendingReview({ damId: "a", gpkg: "g", reviewer: "N", decisions: [] });
    assert.equal(takePendingReview("b"), null);
    assert.deepEqual(takePendingReview("a"), { gpkg: "g", reviewer: "N", decisions: [] });
    assert.equal(takePendingReview("a"), null);
    setPendingReview({ damId: "a", gpkg: "g", reviewer: "N", decisions: [], judgment: [{ kind: "dam" }], habitableRule: "reviewed" });
    assert.deepEqual(takePendingReview("a"), { gpkg: "g", reviewer: "N", decisions: [], judgment: [{ kind: "dam" }], habitableRule: "reviewed" });
  });

  it("US: yes / no with an occupancy that agrees, no type or persons", () => {
    let d: Draft = startDraft(row(1, { id: "fd_id:1" }));
    d = setHabitable(d, "yes", "us");
    assert.equal(d.kind, "");
    assert.ok(draftComplete(d, "us"));
    assert.ok(!draftComplete(d, "nd"));
    d = setOccupancy(d, "vacant");
    assert.deepEqual([d.habitable, d.occupancy], ["no", "vacant"]);
    assert.equal(decisionText(d), "not habitable, vacant");
    d = setHabitable(d, "yes", "us");
    assert.equal(d.occupancy, "", "a vacant structure cannot be habitable: the occupancy is dropped");
    d = setOccupancy(d, "regular_daytime");
    assert.equal(d.habitable, "yes");
    assert.equal(setOccupancy(d, "castle"), d);
    const rows = [row(1, { id: "fd_id:1", at: null })];
    assert.deepEqual(decisionsToSend(rows, { "fd_id:1": { ...d, note: " pad " } }, "us"), [
      { id: "fd_id:1", habitable: "yes", occupancy: "regular_daytime", note: "pad" },
    ]);
  });

  it("sends orphan removals: ND by place, US by key", () => {
    const dec = { habitable: "yes" as const, kind: "house" as const, persons: null, note: "", reviewer: "N", date: "", occupancy: "", savedBy: "qgis" as const };
    const orphans = [
      { key: "0:a", at: [-97.1, 46.9] as [number, number], structId: "7", decision: dec, expected: false, sources: [] },
      { key: "1:b", at: null, structId: "", decision: dec, expected: false, sources: [] },
    ];
    assert.deepEqual(decisionsToSend([], {}, "nd", orphans, ["0:a", "1:b"]), [{ id: null, at: [-97.1, 46.9], clear: true, orphan: true }]);
    assert.deepEqual(decisionsToSend([], {}, "us", orphans, ["1:b"]), [{ id: "1:b", clear: true }]);
  });

  it("filters by Hazard's reason and orders the list", () => {
    const rows = [
      row(1, { reasons: ["unverified"], depthFt: 1 }),
      row(2, { reasons: ["unverified", "conflict", "near"], depthFt: 5, group: 3 }),
      row(3, { reasons: ["conflict"], depthFt: 9, group: 3 }),
    ];
    assert.deepEqual(viewRows(rows, "conflict", "worst").map((r) => r.id), [2, 3]);
    assert.deepEqual(viewRows(rows, "", "deepest").map((r) => r.id), [3, 2, 1]);
    assert.deepEqual(viewRows(rows, "", "reasons").map((r) => r.id), [2, 1, 3]);
    assert.deepEqual(reasonCounts(rows, { conflict: "Sources disagree" })[0], ["unverified", "unverified", 2]);
    assert.deepEqual(reasonCounts(rows, { conflict: "Sources disagree" })[1], ["conflict", "Sources disagree", 2]);
  });

  it("exports the reviewed structures as CSV with the class before and after", () => {
    const list = parseReviewList({
      profile: "nd",
      reasonText: { conflict: "Sources disagree" },
      rows: [
        { id: 1, group: 4, name: 'Barn, "north"', reasons: ["conflict"], depthFt: 2, decision: { habitable: "no", note: "barn", reviewer: "N", date: "2026-11-30", savedBy: "desk" } },
        { id: 2, group: 1, name: "B" },
      ],
      orphans: [{ key: "0:x", at: [-97, 46], structId: "9", decision: { habitable: "yes", kind: "house", reviewer: "Q", savedBy: "qgis" }, expected: false }],
    })!;
    const csv = reviewedCsv(list, parseOutcome({ before: { nd: "High" }, after: { nd: "Medium" }, at: "2026-11-30 15:00" }));
    const lines = csv.split("\r\n");
    assert.match(lines[0], /^structure,name,depth_ft/);
    assert.equal(lines[1], '1,"Barn, ""north""",2,,,,,,Sources disagree,not habitable,,barn,N,2026-11-30,DamIT Desk');
    assert.match(lines[2], /^9,.*habitable, house.*QGIS$/);
    assert.ok(lines.includes("ND class,High,Medium"));
    assert.ok(!csv.includes(",B,"), "rows with no decision are left out");
  });
});
