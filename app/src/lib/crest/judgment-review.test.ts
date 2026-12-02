// Judgment items (judgment-review.ts): the server's list, the drafts, the keys, the order of "next" and what Save sends.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  judgmentChanged,
  judgmentComplete,
  judgmentKey,
  judgmentText,
  judgmentToSend,
  kindCounts,
  nextOpenJudgment,
  parseJudgmentList,
  parseTrains,
  startJudgment,
  type JudgmentDrafts,
} from "./judgment-review.ts";

const SERVER = {
  facilityFile: "C:/w/dams/ND00199/outputs/Facility_Review_Decisions.csv",
  deskFile: "C:/w/dams/ND00199/reviews/judgment_reviews.json",
  problems: [],
  items: [
    { key: "rail:4", kind: "rail", name: "BNSF KO", ndClass: "High", trains: 22, depthFt: 4.9, at: [-97.36, 46.95], line: [[-97.362, 46.954], [-97.361, 46.955]] },
    { key: "rail:2", kind: "rail", name: "BNSF KO", ndClass: "High", trains: 22, at: [-97.21, 46.9], decision: { decision: "trains", value: 8, note: "timetable", reviewer: "Q", date: "2026-11-30", savedBy: "qgis" } },
    { key: "dam:ND00199", kind: "dam", name: "Swan Buffalo Detention Dam 12", nid: "ND00199", self: true, at: [-97.39, 46.98], auto: { decision: "dismiss", note: "This is the dam being classified (NID ND00199)" } },
    { key: "dam:ND00951", kind: "dam", name: "(unnamed dam)", nid: "ND00951", at: [-97.22, 46.9] },
    { key: "crossing:5", kind: "crossing", name: "COUNTY HIGHWAY", category: "Culvert", adt: 525, at: [-97.23, 46.9] },
    { key: "lone911:2304", kind: "lone911", name: "15854 36TH ST SE", structId: 2304, at: [-97.34, 46.96], shape: [[-97.34, 46.96], [-97.341, 46.96], [-97.341, 46.961]], date911: "2024-01-24" },
    { key: "bogus", kind: "pipeline" },
    { kind: "rail" },
  ],
};

describe("judgment items", () => {
  it("parses the server's list, keeping its order and dropping what it cannot use", () => {
    const list = parseJudgmentList(SERVER)!;
    assert.deepEqual(
      list.items.map((i) => i.key),
      ["rail:4", "rail:2", "dam:ND00199", "dam:ND00951", "crossing:5", "lone911:2304"],
    );
    assert.equal(list.items[0].line.length, 2);
    assert.equal(list.items[5].line.length, 3, "a lone 911 point's buffer circle comes as its shape");
    assert.equal(list.items[5].date911, "2024-01-24");
    assert.equal(list.items[1].decision?.savedBy, "qgis");
    assert.deepEqual(list.items[2].auto, { decision: "dismiss", note: "This is the dam being classified (NID ND00199)" });
    assert.equal(parseJudgmentList({}), null);
  });

  it("this dam listed as a dam in series starts dismissed and is saved with the next save", () => {
    const list = parseJudgmentList(SERVER)!;
    const self = list.items[2];
    assert.deepEqual(startJudgment(self), { decision: "dismiss", value: null, note: "This is the dam being classified (NID ND00199)" });
    const sent = judgmentToSend(list.items, {});
    assert.deepEqual(sent.judgment, [{ kind: "dam", key: "dam:ND00199", decision: "dismiss", note: "This is the dam being classified (NID ND00199)", auto: true }]);
    assert.deepEqual(sent.structures, []);
    // a saved decision is not sent again until it changes
    assert.ok(!judgmentChanged(list.items[1], startJudgment(list.items[1])));
  });

  it("sends rail counts, bridge answers and dams; lone 911 points as structure decisions", () => {
    const list = parseJudgmentList(SERVER)!;
    const drafts: JudgmentDrafts = {
      "rail:4": { decision: "trains", value: 6, note: " BNSF 2026 " },
      "rail:2": { decision: "trains", value: 8, note: "timetable" }, // same as saved
      "dam:ND00199": { decision: "confirm", value: null, note: "" }, // the engineer overrides the suggestion
      "crossing:5": { decision: "washed", value: null, note: "" },
      "lone911:2304": { decision: "notbuilt", value: null, note: "" },
    };
    const sent = judgmentToSend(list.items, drafts);
    assert.deepEqual(sent.judgment, [
      { kind: "rail", key: "rail:4", decision: "trains", value: 6, note: "BNSF 2026" },
      { kind: "dam", key: "dam:ND00199", decision: "confirm", note: "" },
      { kind: "crossing", key: "crossing:5", decision: "washed", note: "" },
    ]);
    assert.deepEqual(sent.structures, [{ id: 2304, at: [-97.34, 46.96], habitable: "no", kind: "", persons: null, note: "911 point: not built" }]);
    drafts["lone911:2304"] = { decision: "built", value: null, note: "house on 2025 NAIP" };
    assert.deepEqual(judgmentToSend(list.items, drafts).structures[0], { id: 2304, at: [-97.34, 46.96], habitable: "yes", kind: "house", persons: null, note: "house on 2025 NAIP" });
  });

  it("a choice must fit the kind, and Set trains/day needs a count", () => {
    const list = parseJudgmentList(SERVER)!;
    const [rail, , , dam, crossing] = list.items;
    assert.ok(!judgmentComplete(rail, { decision: "trains", value: null, note: "" }));
    assert.ok(judgmentComplete(rail, { decision: "trains", value: 0, note: "" }), "0 trains a day is an answer");
    assert.ok(!judgmentComplete(dam, { decision: "overtopped", value: null, note: "" }));
    assert.ok(judgmentComplete(crossing, { decision: "not", value: null, note: "" }));
    assert.equal(parseTrains(""), null);
    assert.equal(parseTrains("12.5"), 12.5);
    assert.equal(parseTrains("-1"), undefined);
    assert.equal(parseTrains("900"), undefined);
  });

  it("keys: the letter on each button for the selected kind, arrows, Enter, E, Z", () => {
    const list = parseJudgmentList(SERVER)!;
    const [rail, , , dam, crossing, lone] = list.items;
    assert.deepEqual(judgmentKey(rail, { key: "c" }), { kind: "choose", code: "confirm" });
    assert.deepEqual(judgmentKey(rail, { key: "N" }), { kind: "choose", code: "exclude" });
    assert.deepEqual(judgmentKey(rail, { key: "t" }), { kind: "trains" });
    assert.deepEqual(judgmentKey(crossing, { key: "w" }), { kind: "choose", code: "washed" });
    assert.deepEqual(judgmentKey(crossing, { key: "o" }), { kind: "choose", code: "overtopped" });
    assert.deepEqual(judgmentKey(dam, { key: "d" }), { kind: "choose", code: "dismiss" });
    assert.deepEqual(judgmentKey(lone, { key: "b" }), { kind: "choose", code: "built" });
    assert.equal(judgmentKey(dam, { key: "w" }), null);
    assert.equal(judgmentKey(dam, { key: "t" }), null);
    assert.deepEqual(judgmentKey(dam, { key: "ArrowDown" }), { kind: "move", by: 1 });
    assert.deepEqual(judgmentKey(undefined, { key: "Enter" }), { kind: "next-open" });
    assert.deepEqual(judgmentKey(dam, { key: "z" }), { kind: "undo" });
    assert.equal(judgmentKey(dam, { key: "c", ctrlKey: true }), null);
  });

  it("Enter goes to the next item not decided; the strip counts decided per kind", () => {
    const list = parseJudgmentList(SERVER)!;
    const drafts: JudgmentDrafts = { "dam:ND00951": { decision: "confirm", value: null, note: "" } };
    // rail:2 is saved, dam:ND00199 has only a suggestion (not decided until saved or chosen)
    assert.equal(nextOpenJudgment(list.items, drafts, 0), 2);
    assert.equal(nextOpenJudgment(list.items, drafts, 2), 4);
    assert.deepEqual(kindCounts(list.items, drafts), [
      ["rail", 2, 1],
      ["crossing", 1, 0],
      ["dam", 2, 2],
      ["lone911", 1, 0],
    ]);
  });

  it("says a decision in a few words", () => {
    const list = parseJudgmentList(SERVER)!;
    const [rail, , self, , crossing] = list.items;
    assert.equal(judgmentText(rail, { decision: "confirm", value: null }), "confirmed, 22 trains/day");
    assert.equal(judgmentText(rail, { decision: "trains", value: 6 }), "6 trains/day");
    assert.equal(judgmentText(self, { decision: "dismiss", value: null }), "dismissed");
    assert.equal(judgmentText(crossing, { decision: "washed", value: null }), "washed out");
    assert.equal(judgmentText(crossing, null), "");
  });
});
