// The Review holds analyze() applies, carried to the source of record and the triage (screen-holds.ts). The first
// block runs analyze() and reviewHolds() side by side, so a hold changed or added in the shared engine shows up here.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { analyze, EMPTY_LIST_LABEL } from "./engine.ts";
import { padRequestFailedNote, PAD_NO_TERRAIN_NOTE } from "./nd911-pads.ts";
import type { OutlineState } from "./outline.ts";
import { analysisOfRecord } from "./results.ts";
import { SAMPLE_DAMS } from "./samples.ts";
import { applyHolds, holdSentence, reviewHolds } from "./screen-holds.ts";
import { triageDam } from "./triage.ts";
import type { Analysis, DamRecord, ReceptorSeed, ResultsOfRecord } from "./types.ts";

const base = (): DamRecord => structuredClone(SAMPLE_DAMS.find((d) => d.id === "nd00199")!);
/** A picked ND dam whose 911 points were looked up and none is inside the flood: only its empty list holds it. */
const clear = (): DamRecord => ({ ...base(), classOfRecord: undefined, receptors: [], receptorSource: "nd911", nd911AutoAdded: true });
/** The same dam picked in another state: its structures come from the NSI (nid-dams.ts), and it is not an ND dam. */
const elsewhere = (): DamRecord => ({ ...clear(), nid: "MN00012", lat: 45.2, lon: -93.6, receptorSource: "nsi" });
const home = (over: Partial<ReceptorSeed> = {}): ReceptorSeed => ({
  id: "nd911-a",
  name: "911: 1 Test St",
  kind: "house",
  station: 0,
  distanceKm: 1,
  lateral: 0,
  padFt: 0,
  source: "nd911",
  sourceRef: "a",
  padSource: "dem",
  lon: -97.3,
  lat: 46.95,
  ...over,
});
/** One home, high and dry: a list that is not empty and screens Low. */
const dry = () => home({ padFt: 200 });
const second = (over: Partial<ReceptorSeed> = {}) => home({ id: "nd911-b", name: "911: 2 Test St", sourceRef: "b", ...over });
const localCrest = { statedDatum: "Local", crestFt: 120, streambedFt: 95 } as const;

/** Each hold of analyze() alone on a record: [name, record, the words in the label]. */
const HOLDS: [string, DamRecord, RegExp][] = [
  ["911 points not looked up", { ...clear(), nd911AutoAdded: undefined }, /911 points not looked up/],
  ["elevations missing (crest)", { ...clear(), crestFt: Number.NaN }, /elevations missing/],
  ["elevations missing (datum, outside North Dakota)", { ...elsewhere(), receptors: [dry()], statedDatum: "" }, /elevations missing/],
  ["crest off the DEM crest", { ...clear(), demCrestFt: base().crestFt + 20 }, /crest does not match the DEM/],
  ["crest off the DEM crest, outside North Dakota", { ...elsewhere(), receptors: [dry()], demCrestFt: base().crestFt + 20 }, /crest does not match the DEM/],
  ["local crest with no DEM tie", { ...clear(), ...localCrest, demCrestFt: Number.NaN }, /crest not tied/],
  ["local crest, DEM crest outside North Dakota's 500 to 3,600 ft", { ...clear(), ...localCrest, demCrestFt: 400 }, /crest not tied/],
  ["local crest outside North Dakota, DEM crest not above it", { ...elsewhere(), receptors: [dry()], ...localCrest, demCrestFt: 100 }, /crest not tied/],
  ["911 ground heights not read", { ...clear(), receptors: [home({ padSource: undefined })] }, /911 ground heights not looked up/],
  ["911 pad estimated, no terrain at the point", { ...clear(), receptors: [home({ padSource: "estimated", padNote: PAD_NO_TERRAIN_NOTE })] }, /pad estimated/],
  ["911 pad estimated, terrain request failed", { ...clear(), receptors: [home({ padSource: "estimated", padNote: padRequestFailedNote("HTTP 502.") })] }, /pad estimated/],
  [
    "911 pads estimated, one request failed and one point without terrain",
    { ...clear(), receptors: [home({ padSource: "estimated", padNote: padRequestFailedNote("timed out") }), second({ padSource: "estimated" })] },
    /pad estimated/,
  ],
  ["NSI pad estimated, outside North Dakota", { ...elsewhere(), receptors: [home({ name: "NSI: 12345", padSource: "estimated" })] }, /pad estimated/],
  ["direction unknown, generic seeds only", { ...base(), classOfRecord: undefined, geometry: undefined }, /downstream direction unknown/],
];

/** The desk says what the generic seeds would screen on its straight valley; the hold leaves that clause out. */
const deskReasons = (a: Analysis) => a.screen.reasons.map(holdSentence);

const ref = (d: DamRecord, depthFt = 0): ResultsOfRecord => ({
  source: "lisflood",
  label: "LISFLOOD-FP (test)",
  files: ["res.max"],
  importedAt: "2026-12-01T00:00:00.000Z",
  crs: "EPSG:32614",
  stats: { peakDepthFt: 9, peakDepthAllFt: 12, wetAc: 100, wetAcAll: 120, farthestKm: 5, maxVelocityFps: 4, arrivalMaxHr: 10, nearestWetM: 5, edgeWetCells: 0, coverKm: 20, cellM: 30, cells: 1, breachLon: 0, breachLat: 0 },
  samples: d.receptors.map((r) => ({ id: r.id, covered: true, depthFt, velocityFps: 5, arrivalHr: 1, lon: r.lon ?? 0, lat: r.lat ?? 0 })),
  warnings: [],
});
const onRecord = (d: DamRecord, depthFt = 0) => {
  const dam = { ...d, resultsOfRecord: ref(d, depthFt) };
  return analysisOfRecord(dam, analyze(dam)).result;
};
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

describe("reviewHolds follows analyze()", () => {
  for (const [name, d, label] of HOLDS)
    it(name, () => {
      const a = analyze(d);
      const holds = reviewHolds(d, a);
      assert.equal(a.screen.level, "Review", a.screen.label);
      assert.match(a.screen.label, label);
      assert.equal(holds.length, 1, JSON.stringify(holds));
      assert.match(holds[0].tag, label);
      // The desk's own sentence, word for word, so the two texts cannot drift apart.
      assert.ok(deskReasons(a).includes(holds[0].reason), `${holds[0].reason} not in ${JSON.stringify(a.screen.reasons)}`);
    });

  it("no hold: neither says Review", () => {
    for (const d of [
      { ...clear(), receptors: [dry()] },
      { ...elsewhere(), receptors: [dry()] },
      // Outside North Dakota any DEM crest above a local crest ties it.
      { ...elsewhere(), receptors: [dry()], ...localCrest, demCrestFt: 400 },
      // A crest more than 5 ft off that the user confirmed is a warning, not a stop.
      { ...clear(), receptors: [dry()], demCrestFt: base().crestFt + 20, demCheckedKeep: true },
    ]) {
      assert.equal(analyze(d).screen.level, "Low", analyze(d).screen.label);
      assert.deepEqual(reviewHolds(d, analyze(d)), []);
    }
  });

  it("an empty list is held by the engine itself, on the desk and on the run", () => {
    for (const d of [clear(), elsewhere(), { ...elsewhere(), nd911AutoAdded: undefined }]) {
      assert.equal(analyze(d).screen.label, EMPTY_LIST_LABEL);
      assert.equal(onRecord(d).screen.label, EMPTY_LIST_LABEL);
      assert.deepEqual(reviewHolds(d, analyze(d)), []);
    }
  });

  it("a receptor the desk cannot resolve is not a hold on the record: a run ranks it where the run covers it", () => {
    const far = { ...clear(), receptors: [home({ distanceKm: 90 })] };
    assert.equal(analyze(far).screen.label, "Review (Low on resolved receptors; 1 unresolved)");
    assert.deepEqual(reviewHolds(far, analyze(far)), []);
    assert.equal(onRecord(far).screen.label, "Low");
    assert.equal(onRecord(far, 9).screen.label, "High");
  });

  it("the two 911 holds are North Dakota's: the engine has none for NSI structures, and neither has this", () => {
    // Structures not looked up, but a receptor entered by hand: nothing holds the screen outside North Dakota.
    const typed: ReceptorSeed = { id: "r1", name: "Farm on the bluff", kind: "house", station: 0, distanceKm: 1, lateral: 0, padFt: 200 };
    const notLooked = { ...elsewhere(), nd911AutoAdded: undefined, receptors: [typed] };
    assert.equal(analyze(notLooked).screen.level, "Low", analyze(notLooked).screen.label);
    assert.deepEqual(reviewHolds(notLooked, analyze(notLooked)), []);
    const inNd = { ...notLooked, nid: "ND00199", lat: base().lat, lon: base().lon, receptorSource: "nd911" as const };
    assert.equal(analyze(inNd).screen.label, "Review (911 points not looked up)");
    assert.deepEqual(reviewHolds(inNd, analyze(inNd)).map((h) => h.tag), ["911 points not looked up"]);
    // An NSI structure whose pad was not read is not held for it either.
    const noPad = { ...elsewhere(), receptors: [home({ name: "NSI: 12345", padSource: undefined, padFt: 200 })] };
    assert.equal(analyze(noPad).screen.level, "Low", analyze(noPad).screen.label);
    assert.deepEqual(reviewHolds(noPad, analyze(noPad)), []);
  });

  it("several holds at once: the first one listed is the one the desk's label names", () => {
    const records: DamRecord[] = [];
    for (const notLooked of [false, true])
      for (const crest of ["ok", "off", "untied"] as const)
        for (const noPad of [false, true])
          for (const estPad of [false, true])
            records.push({
              ...clear(),
              ...(notLooked ? { nd911AutoAdded: undefined } : {}),
              ...(crest === "off" ? { demCrestFt: base().crestFt + 20 } : crest === "untied" ? { ...localCrest, demCrestFt: Number.NaN } : {}),
              receptors: [dry(), ...(noPad ? [second({ padSource: undefined })] : []), ...(estPad ? [second({ id: "nd911-c", name: "911: 3 Test St", sourceRef: "c", padSource: "estimated" })] : [])],
            });
    // The generic seeds with no direction, alone and with each crest hold.
    const noDirection = { ...base(), classOfRecord: undefined, geometry: undefined };
    records.push(noDirection, { ...noDirection, demCrestFt: base().crestFt + 20 }, { ...noDirection, ...localCrest, demCrestFt: Number.NaN });
    let held = 0;
    for (const d of records) {
      const a = analyze(d);
      const holds = reviewHolds(d, a);
      const tags = holds.map((h) => h.tag).join(" + ") || "none";
      assert.equal(a.screen.level === "Review", holds.length > 0, `${tags}: ${a.screen.label}`);
      if (!holds.length) continue;
      held++;
      assert.ok(a.screen.label.includes(holds[0].tag), `${tags}: ${a.screen.label}`);
      assert.ok(deskReasons(a).includes(holds[0].reason), `${tags}: ${JSON.stringify(a.screen.reasons)}`);
      // On a run that finds every receptor dry, the same hold names the label and every hold is said once.
      const s = onRecord(d).screen;
      assert.equal(s.label, `Review (${holds[0].tag})`, tags);
      for (const h of holds) assert.equal(s.reasons.filter((r) => r === h.reason).length, 1, `${tags}: ${h.tag}`);
    }
    assert.equal(held, records.length - 1, "every combination but the clear one is held");
  });
});

describe("applyHolds", () => {
  const screen = (level: Analysis["screen"]["level"], label: string): Analysis["screen"] => ({
    level,
    label,
    judgmentAsProbable: false,
    classOfRecord: null,
    acerLevel: null,
    reasons: ["its own reason"],
    judgment: [],
  });
  const hold = { tag: "crest not tied", reason: "The crest could not be tied." };
  const other = { tag: "911 points not looked up", reason: "Look them up." };

  it("no hold leaves the screen as it is", () => {
    const s = screen("Low", "Low");
    applyHolds(s, [], "on the imported run");
    assert.deepEqual(s, screen("Low", "Low"));
  });
  it("a Low becomes Review under the first hold, with every reason first", () => {
    const s = screen("Low", "Low");
    applyHolds(s, [hold, other], "on the imported run");
    assert.equal(s.level, "Review");
    assert.equal(s.label, "Review (crest not tied)");
    assert.deepEqual(s.reasons, [hold.reason, other.reason, "its own reason"]);
  });
  it("a class the receptors reached stays in the label", () => {
    const s = screen("High", "High (flagged: judgment zone)");
    applyHolds(s, [hold], "on the imported run");
    assert.equal(s.level, "Review");
    assert.equal(s.label, "Review (crest not tied; High (flagged: judgment zone) on the imported run)");
  });
  it("a Review of its own keeps its label; only the empty-list label gives way, as in analyze()", () => {
    const own = screen("Review", "Review (Low on resolved receptors; 1 unresolved)");
    applyHolds(own, [hold], "on the imported run");
    assert.equal(own.label, "Review (Low on resolved receptors; 1 unresolved)");
    assert.deepEqual(own.reasons, [hold.reason, "its own reason"]);
    const empty = screen("Review", EMPTY_LIST_LABEL);
    applyHolds(empty, [hold], "on the imported run");
    assert.equal(empty.level, "Review");
    assert.equal(empty.label, "Review (crest not tied)");
    assert.deepEqual(empty.reasons, [hold.reason, "its own reason"]);
  });
});

describe("an imported run of record keeps every hold", () => {
  for (const [name, d, label] of HOLDS)
    it(`${name}: Review, not Low`, () => {
      const desk = analyze({ ...d, resultsOfRecord: ref(d) });
      const before = JSON.stringify(desk);
      const s = onRecord(d).screen;
      assert.equal(s.level, "Review", s.label);
      assert.match(s.label, label);
      const [hold] = reviewHolds(d, analyze(d));
      assert.equal(s.reasons.filter((r) => r === hold.reason).length, 1, JSON.stringify(s.reasons));
      assert.ok(s.reasons.some((r) => /^Source of record: LISFLOOD-FP \(test\)/.test(r)));
      assert.equal(JSON.stringify(desk), before, "the desk's own analysis is not changed");
    });

  it("with no hold the run's own class stands", () => {
    for (const d of [clear(), elsewhere()]) {
      assert.equal(onRecord({ ...d, receptors: [dry()] }).screen.label, "Low");
      assert.equal(onRecord({ ...d, receptors: [home()] }, 9).screen.label, "High");
    }
  });

  it("a High the run gives is held but not hidden", () => {
    for (const d of [clear(), elsewhere()]) {
      const s = onRecord({ ...d, demCrestFt: base().crestFt + 20, receptors: [home()] }, 9).screen;
      assert.equal(s.level, "Review");
      assert.equal(s.label, "Review (crest does not match the DEM; High on the imported run)");
    }
  });

  it("a receptor the run does not cover keeps its own Review label and gains the hold's reason", () => {
    const d = { ...clear(), demCrestFt: base().crestFt + 20, receptors: [home()] };
    const dam = { ...d, resultsOfRecord: { ...ref(d), samples: [] } };
    const s = analysisOfRecord(dam, analyze(dam)).result.screen;
    assert.equal(s.label, "Review (Low on resolved receptors; 1 unresolved)");
    assert.match(s.reasons[0], /^The crest is more than 5 ft from the DEM crest/);
  });

  it("the class of record is named against the held label", () => {
    const d = { ...clear(), classOfRecord: "ND HIGH", demCrestFt: base().crestFt + 20, receptors: [dry()] };
    const s = onRecord(d).screen;
    assert.deepEqual(
      s.reasons.filter((l) => /^Class of record/.test(l)),
      ["Class of record: ND HIGH. This screen (Review (crest does not match the DEM)) is not the class of record."],
    );
  });

  it("with nothing to rank on the run the desk's own screen stands, and its hold is said once", () => {
    for (const d of [{ ...clear(), nd911AutoAdded: undefined }, { ...clear(), receptors: [dry()], crestFt: Number.NaN }, { ...clear(), demCrestFt: base().crestFt + 20 }]) {
      const r = onRecord(d);
      const [hold] = reviewHolds(d, analyze(d));
      assert.equal(r.flood.receptors.length, 0);
      assert.equal(r.screen.label, `Review (${hold.tag})`);
      assert.equal(r.screen.reasons.filter((l) => l === hold.reason).length, 1, JSON.stringify(r.screen.reasons));
      assert.ok(r.screen.reasons.some((l) => /No receptor is ranked on it/.test(l)));
    }
  });

  it("with nothing to rank and several holds on the record, the run's screen says every one of them once", () => {
    // analyze() writes the sentence of the hold its label names and leaves the crest off the DEM out while another
    // hold stands (engine.ts), so on an empty list the crest was not said under a run until the 911 points were
    // looked up. A list with one dry home on it (the test above) already said both.
    for (const notLooked of [false, true])
      for (const crest of ["off", "untied"] as const) {
        const d: DamRecord = {
          ...clear(),
          ...(notLooked ? { nd911AutoAdded: undefined } : {}),
          ...(crest === "off" ? { demCrestFt: base().crestFt + 20 } : { ...localCrest, demCrestFt: Number.NaN }),
        };
        const desk = analyze(d);
        const holds = reviewHolds(d, desk);
        const tags = holds.map((h) => h.tag).join(" + ");
        assert.equal(holds.length, notLooked ? 2 : 1, tags);
        const r = onRecord(d);
        assert.equal(r.flood.receptors.length, 0);
        assert.equal(r.screen.label, desk.screen.label, tags);
        assert.equal(r.screen.label, `Review (${holds[0].tag})`, tags);
        for (const h of holds) assert.equal(r.screen.reasons.filter((l) => l === h.reason).length, 1, `${tags}: ${h.tag} in ${JSON.stringify(r.screen.reasons)}`);
        // The same reasons as the ranked list gives, so looking the points up does not bring out a hold that was there all along.
        const ranked = onRecord({ ...d, receptors: [dry()] });
        for (const h of holds) assert.ok(ranked.screen.reasons.includes(h.reason), `${tags}: ${h.tag}`);
      }
    // The generic seeds with no direction, where the desk's sentence says more than the hold's. This record has
    // receptors, so it is the ranked path (applyHolds), not the empty-list one above: each hold is said once there too.
    const noDirection = { ...base(), classOfRecord: undefined, geometry: undefined, demCrestFt: base().crestFt + 20 };
    const s = onRecord(noDirection).screen;
    assert.equal(s.reasons.filter((l) => /^Not assessed\./.test(l)).length, 1, JSON.stringify(s.reasons));
    assert.equal(s.reasons.filter((l) => /more than 5 ft from the DEM crest/.test(l)).length, 1, JSON.stringify(s.reasons));
  });

  it("a receptor outside the drawn downstream area is not a hold on the record either: the run ranks it", () => {
    // The desk holds it itself ("would be ..."), on its own straight valley; a run reads the receptor where it is.
    const d = { ...clear(), receptors: [home()] };
    const site = { lon: d.lon!, lat: d.lat! };
    const ring = [[site.lon + 0.2, site.lat + 0.2], [site.lon + 0.21, site.lat + 0.2], [site.lon + 0.21, site.lat + 0.21], [site.lon + 0.2, site.lat + 0.21], [site.lon + 0.2, site.lat + 0.2]];
    const away: DamRecord = { ...d, geometry: { ...d.geometry, aoi: { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } } } };
    const a = analyze(away);
    assert.equal(a.screen.level, "Review", a.screen.label);
    assert.match(a.screen.label, /^Review \(would be .* outside downstream area\)$/);
    assert.deepEqual(reviewHolds(away, a), []);
    assert.equal(onRecord(away).screen.label, "Low");
    assert.equal(onRecord(away, 9).screen.label, "High");
  });
});

describe("a held screen is never triaged as clearly trivial", () => {
  // One home, high and dry: with an empty list the triage is uncertain whatever the holds say (triage.test.ts).
  const looked = { ...clear(), receptors: [dry()], storageAcFt: 20 } as DamRecord;
  const unlooked = { ...looked, nd911AutoAdded: undefined } as DamRecord;
  const run = (d: DamRecord) => {
    const dam = { ...d, resultsOfRecord: ref(d) };
    return triageDam(dam, analysisOfRecord(dam, analyze(dam)).result, confined);
  };

  it("911 points not looked up, on a confined complete footprint", () => {
    assert.equal(triageDam(looked, analyze(looked), confined).recommendation, "trivial");
    const t = triageDam(unlooked, analyze(unlooked), confined);
    assert.equal(t.recommendation, "uncertain");
    assert.equal(t.reasons[0], "Nothing is flooded in the desk's screen, but the screen is held at Review.");
    assert.match(t.reasons.join(" "), /911 address points inside the flood strip/);
  });

  it("the same under an imported run", () => {
    const t = run(unlooked);
    assert.equal(t.recommendation, "uncertain");
    assert.match(t.summary, /911 address points inside the flood strip/);
    assert.match(t.reasons[t.reasons.length - 1], /^The imported LISFLOOD-FP \(test\) run cannot settle this dam until that is cleared\.$/);
    assert.equal(run(looked).recommendation, "trivial");
  });

  it("a crest off the DEM, a crest not tied and missing elevations do the same, here and outside North Dakota", () => {
    for (const d of [looked, { ...elsewhere(), receptors: [dry()], storageAcFt: 20 } as DamRecord]) {
      assert.equal(triageDam(d, analyze(d), confined).recommendation, "trivial");
      assert.equal(run(d).recommendation, "trivial");
      for (const over of [{ demCrestFt: base().crestFt + 20 }, { ...localCrest, demCrestFt: Number.NaN }, { statedDatum: "" as const }]) {
        const h = { ...d, ...over };
        const [hold] = reviewHolds(h, analyze(h));
        for (const t of [triageDam(h, analyze(h), confined), run(h)]) {
          assert.equal(t.recommendation, "uncertain", hold.tag);
          assert.ok(t.reasons.includes(hold.reason), `${hold.tag}: ${JSON.stringify(t.reasons)}`);
        }
      }
    }
  });

  it("a hold on the pads alone does not move the triage: the pad is the receptor's own, not the list or the dam", () => {
    for (const padSource of [undefined, "estimated"] as const) {
      const d = { ...looked, receptors: [home({ padFt: 200, padSource })] };
      assert.equal(analyze(d).screen.level, "Review");
      const holds = reviewHolds(d, analyze(d));
      assert.equal(holds.length, 1);
      assert.equal(holds[0].padOnly, true);
      assert.equal(triageDam(d, analyze(d), confined).recommendation, "trivial");
      assert.equal(run(d).recommendation, "trivial");
    }
  });
});
