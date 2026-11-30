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
  setPendingReview,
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
  at: [-97.35, 46.95],
  bbox: [-97.351, 46.949, -97.349, 46.951],
  decision: null,
  ...over,
});

describe("structure review", () => {
  it("is offered for DamSafety Hazard results only", () => {
    assert.ok(reviewable({ gpkg: "/w/dams/X/outputs/Classification/Habitable_Structures.gpkg" } as never));
    assert.ok(reviewable({ gpkg: "C:\\w\\Classification\\Habitable_Structures.gpkg" } as never));
    assert.ok(!reviewable({ gpkg: "/w/classify/damit_hazard_receptors.gpkg", source: "damit:classify" } as never));
    assert.ok(!reviewable(null));
  });

  it("parses the server's list and drops malformed rows", () => {
    const list = parseReviewList({
      gpkg: "g",
      wet: 22,
      unverified: 19,
      rows: [
        { id: 1, group: 1, name: "A", sources: ["NSI", 3], at: [-97, 46], bbox: [1, 2, 3], decision: { habitable: "no", kind: "", note: "barn" } },
        { id: "2", group: 1 },
        { id: 3, group: 9 },
      ],
      summary: { nd: "High", lij: 4, counts: { wet: 22 } },
    });
    assert.ok(list);
    assert.equal(list.rows.length, 1);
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
    const saved = row(2, { decision: { habitable: "no", kind: "", persons: null, note: "barn", reviewer: "N", date: "2026-11-30" } });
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
    const rows = [row(1), row(2, { decision: { habitable: "no", kind: "", persons: null, note: "", reviewer: "", date: "" } }), row(3), row(4)];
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
});
