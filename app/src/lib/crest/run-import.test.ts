// Importing a run, and what happens to an answer that is no longer wanted: the record was filled with another dam, the
// run was dropped, or it was imported again, while its files were still being read. Runs on tiny synthetic grids, on
// the engine's main-thread path (there is no Worker here).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, it } from "node:test";

import { analyze } from "./engine.ts";
import { projector } from "./raster.ts";
import { results } from "./results-client.ts";
import { fillOf, runKey, thisTurn, useResults } from "./results-store.ts";
import { dropRun, dropRunsOf, importRun } from "./run-import.ts";
import { SAMPLE_DAMS } from "./samples.ts";
import type { DamRecord } from "./types.ts";

const dam = (id = "nd00199"): DamRecord => structuredClone(SAMPLE_DAMS.find((d) => d.id === id)!);

/** 100 x 60 cells of 10 m in UTM 14N, `depthM` deep in a 200 m band from 200 m upstream of the dam to the east edge. */
function depthFile(d: DamRecord, depthM: number): File {
  const [bx, by] = projector("EPSG:32614").fwd(d.lon!, d.lat!);
  const [W, H, dx] = [100, 60, 10];
  const [x0, y0] = [Math.round(bx) - 200, Math.round(by) + 300];
  const rows = Array.from({ length: H }, (_, r) => Array.from({ length: W }, () => (Math.abs(y0 - (r + 0.5) * dx - by) < 100 ? depthM : -9999)).join(" "));
  return new File([`ncols ${W}\nnrows ${H}\nxllcorner ${x0}\nyllcorner ${y0 - H * dx}\ncellsize ${dx}\nNODATA_value -9999\n${rows.join("\n")}\n`], "res.max");
}
/** A file whose reading waits until `go` is called: the seconds a real run takes. */
function heldFile(f: File): { file: File; go: () => void } {
  let go = () => {};
  const wait = new Promise<void>((ok) => (go = ok));
  const file = Object.create(f, { name: { value: f.name }, arrayBuffer: { value: async () => (await wait, f.arrayBuffer()) } }) as File;
  return { file, go };
}
const stored = (d: DamRecord) => useResults.getState().runs[runKey(d.id, "lisflood")];
const peakFt = (d: DamRecord) => Math.round((stored(d)?.summary?.stats?.peakDepthAllFt ?? 0) * 10) / 10;

describe("importing a run", () => {
  const real = { import: results.import, drop: results.drop };
  afterEach(() => {
    Object.assign(results, real);
    for (const k of Object.keys(useResults.getState().runs)) useResults.getState().remove(k);
  });

  it("is ready when it is read, and says it was kept", async () => {
    const d = dam();
    assert.equal(await importRun(d, analyze(d), "lisflood", [depthFile(d, 2)], "auto"), true);
    assert.equal(stored(d)?.status, "ready");
    assert.equal(peakFt(d), 6.6);
  });

  it("is not kept when the record was filled with another dam while it was read", async () => {
    const d = dam();
    const { file, go } = heldFile(depthFile(d, 2));
    const before = fillOf(d.id);
    const reading = importRun(d, analyze(d), "lisflood", [file], "auto");
    assert.equal(stored(d)?.status, "loading");
    dropRunsOf(d);
    assert.equal(fillOf(d.id), before + 1, "the record was filled once more");
    go();
    assert.equal(await reading, false);
    assert.equal(stored(d), undefined, "the first dam's run landed on the second dam");
  });

  it("is not kept, and leaves no rasters behind, when it was dropped while the engine read it", async () => {
    const d = dam();
    const dropped: string[] = [];
    let landed = () => {};
    const wait = new Promise<void>((ok) => (landed = ok));
    results.import = async (req, progress) => {
      const s = await real.import(req, progress);
      await wait;
      progress?.("Reading the last cells…");
      return s;
    };
    results.drop = (key) => (dropped.push(key), real.drop(key));
    const reading = importRun(d, analyze(d), "lisflood", [depthFile(d, 2)], "auto");
    await new Promise((ok) => setTimeout(ok, 50));
    dropRun(d, "lisflood");
    landed();
    assert.equal(await reading, false);
    assert.equal(stored(d), undefined, "a late progress line or summary brought the dropped run back");
    assert.equal(dropped.length, 2, "the grids read after the drop stayed in the engine");
  });

  it("a file that cannot be read for a run that was dropped says nothing on the record", async () => {
    const d = dam();
    const bad = Object.create(depthFile(d, 2), { name: { value: "res.max" }, arrayBuffer: { value: async () => { await null; throw new Error("gone"); } } }) as File;
    const reading = importRun(d, analyze(d), "lisflood", [bad], "auto");
    dropRunsOf(d);
    assert.equal(await reading, false);
    assert.equal(stored(d), undefined);
  });

  it("started twice, only the last import is kept, whichever is read first, and it is ready once with no strip yet", async () => {
    for (const firstLast of [false, true]) {
      const d = dam();
      const [a, b] = [heldFile(depthFile(d, 1)), heldFile(depthFile(d, 3))];
      const seen: string[] = [];
      const off = useResults.subscribe((s) => {
        const st = s.runs[runKey(d.id, "lisflood")]?.status;
        if (st && seen.at(-1) !== st) seen.push(st);
      });
      const first = importRun(d, analyze(d), "lisflood", [a.file], "auto");
      const second = importRun(d, analyze(d), "lisflood", [b.file], "auto");
      const order = firstLast ? [b, a] : [a, b];
      order[0].go();
      await new Promise((ok) => setTimeout(ok, 30));
      order[1].go();
      assert.deepEqual(await Promise.all([first, second]), [false, true]);
      off();
      assert.deepEqual(seen, ["loading", "ready"], "a run that is ready between the two gets a strip that never lands");
      assert.equal(peakFt(d), 9.8, "the first run's numbers are shown as the second's");
      assert.equal(stored(d)?.stripKey, undefined);
      useResults.getState().remove(runKey(d.id, "lisflood"));
    }
  });

  it("two runs under one source are read by the engine one after the other, so its grids are the last run's", async () => {
    const d = dam();
    let inside = 0, most = 0;
    results.import = async (req, progress) => {
      most = Math.max(most, ++inside);
      await new Promise((ok) => setTimeout(ok, 20));
      const s = await real.import(req, progress);
      inside--;
      return s;
    };
    const first = importRun(d, analyze(d), "lisflood", [depthFile(d, 1)], "auto");
    await new Promise((ok) => setTimeout(ok, 5));
    const second = importRun(d, analyze(d), "lisflood", [depthFile(d, 3)], "auto");
    assert.deepEqual(await Promise.all([first, second]), [false, true]);
    assert.equal(most, 1);
    assert.equal(peakFt(d), 9.8);
  });

  it("one record's import does not touch another's, and a fill is counted for its own record", async () => {
    const [d, e] = [dam(), { ...dam(), id: "desk-other" }];
    const { file, go } = heldFile(depthFile(d, 2));
    const before = [fillOf(d.id), fillOf(e.id)];
    const reading = importRun(d, analyze(d), "lisflood", [file], "auto");
    dropRunsOf(e);
    go();
    assert.equal(await reading, true);
    assert.deepEqual([fillOf(d.id), fillOf(e.id)], [before[0], before[1] + 1]);
  });

  it("a rescan, a sample or a strip asked for before the run was dropped or imported again is out of turn", async () => {
    const d = dam();
    await importRun(d, analyze(d), "lisflood", [depthFile(d, 2)], "auto");
    const asked = thisTurn(runKey(d.id, "lisflood"));
    assert.equal(asked(), true);
    const again = importRun(d, analyze(d), "lisflood", [depthFile(d, 2)], "auto");
    assert.equal(asked(), false);
    await again;
    const later = thisTurn(runKey(d.id, "lisflood"));
    dropRun(d, "lisflood");
    assert.equal(later(), false);
  });
});

describe("the page's late answers", () => {
  const src = (f: string) => readFileSync(new URL(`../../components/crest/${f}`, import.meta.url), "utf8");
  const desk = src("desk.tsx");

  it("a rescan, sample or strip is saved only in its own turn", () => {
    const flow = src("results-flow.ts");
    assert.match(flow, /const still = thisTurn\(run\.key\);/);
    assert.match(flow, /\.rescan\([^\n]+\)\s+\.then\(\(summary\) => still\(\) && patch\(/);
    assert.match(flow, /\.catch\(\(e: Error\) => still\(\) && patch\(/);
    assert.match(flow, /\.then\(\(samples\) => still\(\) && patch\(/);
    assert.match(flow, /if \(still\(\) && now\?\.stripKey === ctxKey && now\.importedAt === run\.importedAt\)/);
  });

  it("Import this run refuses a run whose record was filled with another dam since, before and after its files are fetched", () => {
    const body = desk.slice(desk.indexOf("const importThisRun = async"), desk.indexOf("const field = \"mt-1 h-10", desk.indexOf("const importThisRun = async")));
    assert.match(body, /const gone = \(\) => fillOf\(done\.damId\) !== done\.fill;/);
    assert.equal(body.match(/if \(gone\(\)\) return setRunNote\(notKept\);/g)?.length, 2);
    assert.match(body, /const kept = await importRun\(target, analyze\(target\), "lisflood", files, "auto"\);\s+if \(!kept\) return setRunNote\(gone\(\) \? notKept : /);
    assert.match(desk, /data-testid="import-this-run" disabled=\{importing\}/);
    assert.equal(desk.match(/fill: fillOf\((?:ctx\.damId|forDam)\),/g)?.length, 2, "both places a job ends record which dam it was for");
  });

  it("the automatic raster search is dropped when the record was filled, or its run changed, meanwhile", () => {
    assert.match(desk, /const asked = `\$\{dam\.id\} \$\{fillOf\(dam\.id\)\}`;/);
    assert.match(desk, /const now = useDesk\.getState\(\)\.dams\.find\(\(d\) => d\.id === dam\.id\);\s+if \(handoff\.autoFor !== asked \|\| `\$\{dam\.id\} \$\{fillOf\(dam\.id\)\}` !== asked \|\| \(now\?\.resultsOfRecord\?\.files \?\? \[\]\)\.join\("\|"\) !== runKeyText\) return;/);
  });

  it("an automatic breach point is dropped when the dam or its location changed meanwhile", () => {
    const body = src("use-dam-line.ts");
    assert.match(body, /const site = siteOf\(dam\);/);
    assert.match(body, /const r = await autoBreachPoint\(from\);\s+const now = useDesk\.getState\(\)\.dams\.find\(\(d\) => d\.id === id\);/);
    assert.match(body, /if \(siteOf\(now\) !== site \|\| JSON\.stringify\(now\?\.geometry \?\? null\) !== line\)\s+return setState\(/);
    assert.ok(body.indexOf("!== site") < body.indexOf("updateDam(id, { geometry: r.geometry })"));
    assert.match(desk, /usePlaceLine\(dam/);
  });

  it("a land cover download is saved on the dam it was started for", () => {
    const s = src("StudyInputs.tsx");
    assert.match(s, /type LcJob = \{ id: string; damId: string;/);
    assert.match(s, /setJob\(\{ id, damId: dam\.id, done: false/);
    assert.match(s, /updateDam\(job\.damId, \{\s+landcover:/);
    assert.doesNotMatch(s, /const damId = dam\.id;/);
  });
});
