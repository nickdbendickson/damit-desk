// "Use DWR line" (nd-dam-lines.ts), the run panel's Dam line row, and filling a blank record as soon as a dam is picked
// (PierreD, 2026-12-30).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { decodeLine, dwrLineOf, dwrStructureId, isDwrLine, loadNdDamLines, type NdDamLines, withDwrLine } from "./nd-dam-lines.ts";
import { loadNdData, prefillPatch } from "./nd-dams.ts";
import { fillsAtOnce } from "./refill.ts";
import { damLineRow, runDisabledReason } from "./run-setup.ts";
import { emptyDam, SAMPLE_DAMS } from "./samples.ts";
import type { DamRecord } from "./types.ts";

const nd = await loadNdData();
const lines = await loadNdDamLines();
const at = (id: string): DamRecord => ({ ...emptyDam(), ...prefillPatch(nd.byNid.get(id)!, nd).patch });
const M_LAT = 111132;
/** A made-up DWR-1 line at 47 N, 100 W from [east m, north m] vertices. */
const made = (...parts: [number, number][][]): NdDamLines => ({
  v: 1,
  source: { pulledUtc: "", attribution: "", structures: 1 },
  lines: {
    "1": parts.map((p) => {
      const q = p.map(([e, n]) => [Math.round((-100 + e / (111320 * Math.cos((47 * Math.PI) / 180))) * 1e6), Math.round((47 + n / M_LAT) * 1e6)]);
      return q.flatMap(([x, y], i) => (i ? [x - q[i - 1][0], y - q[i - 1][1]] : [x, y]));
    }),
  },
});
const dam1 = { nid: "DWR-1", nidId: undefined, lat: 47, lon: -100 };

describe("the DWR dam line of a dam", () => {
  it("finds ND00199's own line by its DWR number, near its point", () => {
    const d = at("ND00199");
    assert.equal(dwrStructureId(d, nd), "2801");
    const l = dwrLineOf(d, nd, lines);
    assert.ok(l.ok);
    assert.equal(l.coords.length, 4);
    assert.deepEqual(l.coords[0], [-97.391489, 46.983031]);
    // The record says 1,700 ft long; the line follows the crest and its wing.
    assert.ok(l.lengthM > 250 && l.lengthM < 520, String(l.lengthM));
  });

  it("decodes the steps from the first vertex", () => {
    assert.deepEqual(decodeLine([-100000000, 47000000, 5, -7, 0, 2]), [[-100, 47], [-99.999995, 46.999993], [-99.999995, 46.999995]]);
  });

  it("covers most of the ND list, and says why for the rest", () => {
    const all = nd.dams.map((d) => dwrLineOf({ nid: d.nid, nidId: d.nid, lat: d.lat ?? undefined, lon: d.lon ?? undefined }, nd, lines));
    const ok = all.filter((l) => l.ok).length;
    assert.ok(ok > 1900, String(ok));
    for (const l of all) if (!l.ok) assert.ok(l.reason.length > 20);
  });

  it("holds a line to the Runner's guard: 10 m long, 500 m to the line, 1,000 m to its centre", () => {
    const why = (d: NdDamLines) => { const l = dwrLineOf(dam1, null, d); return l.ok ? "ok" : l.reason; };
    assert.equal(why(made([[-100, 0], [100, 0]])), "ok");
    assert.match(why(made([[0, 0], [8, 0]])), /too short/);
    assert.match(why(made([[-100, 600], [100, 600]])), /600 m from the record's point/);
    assert.match(why(made([[0, 0], [2400, 0]])), /centre 1,200 m/);
  });

  it("joins parts that meet, whichever way they run, and else takes the part nearest the point", () => {
    const l = dwrLineOf(dam1, null, made([[0, 0], [100, 0]], [[300, 0], [200, 0]], [[100, 1], [200, 1]]));
    assert.ok(l.ok && Math.abs(l.lengthM - 300) < 3, JSON.stringify(l));
    const two = dwrLineOf(dam1, null, made([[-300, 250], [300, 250]], [[-50, 15], [50, 15]]));
    assert.ok(two.ok && Math.abs(two.lengthM - 100) < 1);
  });

  it("goes on the record as an ordinary line and keeps the other shapes; a moved vertex is no longer DWR's", () => {
    const l = dwrLineOf(at("ND00199"), nd, lines);
    assert.ok(l.ok);
    const aoi = SAMPLE_DAMS[0].geometry?.aoi ?? { type: "Feature" as const, properties: {}, geometry: { type: "Polygon" as const, coordinates: [] } };
    const g = withDwrLine({ aoi }, l);
    assert.equal(g.aoi, aoi);
    assert.ok(isDwrLine(g, l));
    const moved = structuredClone(g);
    (moved.damLine!.geometry.coordinates as number[][])[1][0] += 0.0001;
    assert.ok(!isDwrLine(moved, l));
    assert.ok(!isDwrLine(undefined, l) && !isDwrLine(g, null));
  });
});

describe("the run panel's Dam line row", () => {
  const dam = at("ND00199");
  const dwr = dwrLineOf(dam, nd, lines);
  const labels = (r: ReturnType<typeof damLineRow>) => r.fixes.map((f) => f.label);
  it("offers DWR's line, the terrain and drawing when there is none, and never blocks Run", () => {
    const r = damLineRow({ dam, dwr, profile: "nd" });
    assert.deepEqual(labels(r), ["Use DWR line", "Place from terrain", "Draw…"]);
    assert.match(r.text, /DWR has one for this dam \(DWR-2801\)/);
    assert.equal(runDisabledReason([r]), null);
    assert.deepEqual(labels(damLineRow({ dam, dwr: null, profile: "us" })), ["Place from terrain", "Draw…"]);
  });
  it("names DWR's line once it is on the record, and asks for a reservoir point", () => {
    assert.ok(dwr.ok);
    const r = damLineRow({ dam: { ...dam, geometry: withDwrLine(undefined, dwr) }, dwr, profile: "nd" });
    assert.equal(r.tone, "green");
    assert.match(r.text, /DWR's dam line \(DWR-2801\)/);
    assert.deepEqual(labels(r), ["Redraw…"]);
    assert.ok(r.lines.some((l) => /No reservoir point/.test(l.text)));
  });
});

describe("a blank record is filled as soon as a dam is picked", () => {
  const listed = (d: DamRecord) => prefillPatch(nd.byNid.get("ND00594")!, nd, d, d).replaced;
  it("fills '+ New' at once, with height and storage", () => {
    const d = emptyDam();
    assert.ok(fillsAtOnce(d, listed(d)));
    const p = prefillPatch(nd.byNid.get("ND00594")!, nd, d, d).patch;
    assert.equal(p.heightFt, 15);
    assert.equal(p.storageAcFt, 375);
  });
  it("asks first when the record holds anything of its own", () => {
    const own: Partial<DamRecord>[] = [
      { name: "My pond" }, { heightFt: 12 }, { storageAcFt: 40 }, { lat: 47, lon: -100 }, { nid: "ND00199" }, { isNew: true },
      { county: "Cass" }, { statedDatum: "NAVD88" }, { surfaceAreaAc: 3 }, { geometry: {} }, { reachKm: 5 },
      { receptors: [{ ...SAMPLE_DAMS[0].receptors[0], source: undefined }] },
    ];
    for (const o of own) {
      const d = { ...emptyDam(), ...o };
      assert.ok(!fillsAtOnce(d, listed(d)), JSON.stringify(o).slice(0, 60));
    }
    assert.ok(!fillsAtOnce(SAMPLE_DAMS[0], listed(SAMPLE_DAMS[0])));
  });
});
