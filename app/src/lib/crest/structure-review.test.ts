// Structure Review (structure-review.ts): parsing the server's list, the decision drafts, the keys and before / after.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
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

  it("hands the pending review to the job starter once, for its own dam", () => {
    setPendingReview({ damId: "a", gpkg: "g", reviewer: "N", decisions: [] });
    assert.equal(takePendingReview("b"), null);
    assert.deepEqual(takePendingReview("a"), { gpkg: "g", reviewer: "N", decisions: [] });
    assert.equal(takePendingReview("a"), null);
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
