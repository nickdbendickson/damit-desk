import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Analysis } from "./types.ts";
import { corridorLayout, formatArrival, receptorStatus, tickStep } from "./valley-layout.ts";

type Flood = Analysis["flood"];
type R = Flood["receptors"][number];

function receptor(p: Partial<R> & Pick<R, "id" | "name" | "distanceKm">): R {
  return {
    kind: "house",
    station: 0,
    lateral: 0,
    depthFt: 0,
    velocityFps: 0,
    arrivalHr: null,
    flooded: false,
    unresolved: false,
    outsideAoi: false,
    wouldBe: null,
    zone: null,
    ndClass: null,
    rankReason: "",
    needsJudgment: false,
    ...p,
  };
}

/** 20 km reach, wet (>= 0.1 ft) to 9 km, like the Absaraka screenshot. */
function flood(receptors: R[], over: Partial<Flood> = {}): Flood {
  const stations = Array.from({ length: 41 }, (_, i) => {
    const xKm = i * 0.5;
    return {
      s: xKm / 20,
      xKm,
      halfM: 200 + xKm * 40,
      depthFt: xKm <= 9 ? 14 * (1 - xKm / 9.5) : 0,
    };
  });
  return {
    engineLabel: "test",
    maxDepthFt: 14,
    maxVelocityFps: 0,
    acres: 0,
    lengthM: 20_000,
    reachSource: "user",
    aoi: null,
    warnings: [],
    velocityBasis: "",
    stations,
    receptors,
    ...over,
  } as Flood;
}

const FIVE = [
  receptor({
    id: "c",
    name: "County road",
    kind: "road",
    distanceKm: 2.6,
    flooded: true,
    depthFt: 1.4,
    arrivalHr: 19 / 60,
  }),
  receptor({
    id: "t",
    name: "Township road",
    kind: "road",
    distanceKm: 0.9,
    flooded: true,
    depthFt: 4.2,
    arrivalHr: 0.1,
  }),
  receptor({ id: "f", name: "Farmstead", distanceKm: 1.6, lateral: 0.8 }),
  receptor({
    id: "m",
    name: "Machine shed",
    kind: "barn",
    distanceKm: 1.9,
    flooded: true,
    depthFt: 2.7,
    arrivalHr: 13 / 60,
  }),
  receptor({ id: "h", name: "House on the bench", distanceKm: 3.2, lateral: -0.9 }),
];

describe("corridorLayout", () => {
  it("scales the frame to the wet reach, not the 20 km desk reach", () => {
    const L = corridorLayout(flood(FIVE));
    assert.equal(L.wetEndKm, 9);
    assert.equal(L.frameKm, 10);
    assert.equal(L.tickStepKm, 1);
    assert.deepEqual(L.ticks, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.equal(L.summary.reach, "9.0 km");
  });

  it("numbers receptors in distance order with status, detail and arrival", () => {
    const L = corridorLayout(flood(FIVE));
    assert.deepEqual(
      L.rows.map((r) => [r.n, r.name, r.status]),
      [
        [1, "Township road", "wet"],
        [2, "Farmstead", "dry"],
        [3, "Machine shed", "wet"],
        [4, "County road", "wet"],
        [5, "House on the bench", "dry"],
      ],
    );
    assert.equal(L.rows[0].detail, "4.2 ft over the road");
    assert.equal(L.rows[2].detail, "2.7 ft deep");
    assert.equal(L.rows[0].arrival, "6 min");
    assert.equal(L.rows[1].arrival, "—");
    assert.equal(L.summary.wet, "3 of 5");
    assert.equal(L.summary.firstArrival, "6 min");
    assert.equal(L.summary.deepest, "4.2 ft");
  });

  it("keeps unresolved receptors in the rows but off the plan", () => {
    const L = corridorLayout(
      flood([...FIVE, receptor({ id: "x", name: "Far farm", distanceKm: 25, unresolved: true })]),
    );
    const far = L.rows.find((r) => r.id === "x")!;
    assert.equal(far.status, "unscreened");
    assert.equal(far.plan, null);
    assert.equal(far.barFrac, 1);
    assert.equal(far.detail, "Past the 20.0 km reach");
    assert.equal(L.frameKm, 10);
    assert.equal(L.summary.wet, "3 of 5");
  });

  it("widens the frame to a dry receptor beyond the flood and caps it at the reach", () => {
    const L = corridorLayout(
      flood([...FIVE, receptor({ id: "d", name: "Ranch", distanceKm: 14 })]),
    );
    assert.equal(L.frameKm, 16);
    const all = corridorLayout(flood([receptor({ id: "d", name: "Ranch", distanceKm: 19.5 })]));
    assert.equal(all.frameKm, 20);
  });

  it("flags a flood still wet at the end of a computed reach", () => {
    const f = flood(FIVE, { reachSource: "user" });
    f.stations = f.stations.map((s) => ({ ...s, depthFt: 3 }));
    const L = corridorLayout(f);
    assert.equal(L.wetAtReachEnd, true);
    assert.equal(L.frameKm, 20);
    assert.equal(L.summary.reach, "≥ 20.0 km");
  });

  it("does not flag a reach that the wet limit ended", () => {
    const f = flood(FIVE, { reachSource: "wet", lengthM: 9000 });
    f.stations = f.stations.filter((s) => s.xKm <= 9);
    const L = corridorLayout(f);
    assert.equal(L.wetAtReachEnd, false);
    assert.equal(L.summary.reach, "9.0 km");
  });

  it("puts wet pins inside the water band and dry pins outside it", () => {
    const L = corridorLayout(flood(FIVE));
    const shed = L.rows.find((r) => r.id === "m")!;
    const farm = L.rows.find((r) => r.id === "f")!;
    const house = L.rows.find((r) => r.id === "h")!;
    assert.equal(shed.plan!.across, 0);
    assert.ok(farm.plan!.across > 0.3, `farm ${farm.plan!.across}`);
    assert.ok(house.plan!.across < -0.3, `house ${house.plan!.across}`);
  });

  it("handles a dry run with no receptors", () => {
    const f = flood([]);
    f.stations = f.stations.map((s) => ({ ...s, depthFt: 0 }));
    const L = corridorLayout(f);
    assert.equal(L.frameKm, 20);
    assert.equal(L.summary.reach, "Nothing wet");
    assert.equal(L.summary.wet, "0 of 0");
    assert.equal(L.summary.firstArrival, "—");
    // No stations at all: the flood was not computed, which is not a dry result.
    assert.equal(corridorLayout({ ...f, stations: [] }).summary.reach, "—");
  });
});

describe("helpers", () => {
  it("tickStep keeps ten or fewer intervals", () => {
    assert.equal(tickStep(0.8), 0.1);
    assert.equal(tickStep(9.9), 1);
    assert.equal(tickStep(10), 1);
    assert.equal(tickStep(10.5), 2);
    assert.equal(tickStep(45), 5);
  });
  it("formatArrival", () => {
    assert.equal(formatArrival(null), "—");
    assert.equal(formatArrival(0.005), "< 1 min");
    assert.equal(formatArrival(0.75), "45 min");
    assert.equal(formatArrival(2.25), "2.3 h");
  });
  it("receptorStatus", () => {
    assert.equal(receptorStatus({ unresolved: true, flooded: true }), "unscreened");
    assert.equal(receptorStatus({ unresolved: false, flooded: true }), "wet");
    assert.equal(receptorStatus({ unresolved: false, flooded: false }), "dry");
  });
});
