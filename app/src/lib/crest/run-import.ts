/**
 * Importing a model run into the results worker, and dropping it again. results-flow.ts keeps a loaded run in step with
 * the record. A run is read for seconds, and in that time the user can drop it, import again, or fill the record with
 * another dam: only the last import that was not dropped is saved (results-store.ts nextTurn).
 */
import type { analyze } from "./engine.ts";
import type { InFile } from "./raster-engine.ts";
import { wantFile } from "./raster-meta.ts";
import { results } from "./results-client.ts";
import { countFill, nextTurn, runKey, runsOfDam, useResults } from "./results-store.ts";
import { receptorPoints, resultsContext } from "./results.ts";
import type { DamRecord, ResultSource } from "./types.ts";

type Analysis = ReturnType<typeof analyze>;

const pathOf = (f: File) => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;

/** The files of a pick that the engine reads (result grids, dam.json, zips); the rest are not even read. */
export function pickFiles(list: FileList | File[]) {
  const all = [...list];
  return { use: all.filter((f) => wantFile(pathOf(f))), total: all.length };
}

export function pointsFor(dam: DamRecord, result: Analysis) {
  return receptorPoints(dam, result).map((p) => ({ id: p.id, lon: p.lon, lat: p.lat }));
}

/** The engine's last import of each run, settled or not: the next one of the same run waits for it. */
const reading = new Map<string, Promise<unknown>>();

/**
 * Reads a run and saves it under the record. False when it was not kept: dropped, imported again or the record filled
 * with another dam while it was read. True otherwise, also when it could not be read (its card on Results says why).
 */
export async function importRun(dam: DamRecord, result: Analysis, source: ResultSource, list: File[], crs: string): Promise<boolean> {
  const key = runKey(dam.id, source);
  const mine = nextTurn(key);
  const { patch } = useResults.getState();
  const inputs = list.map(pathOf);
  patch(key, { damId: dam.id, source, status: "loading", progress: `Reading ${list.length} file${list.length === 1 ? "" : "s"}…`, error: undefined, inputs, strip: undefined, stripKey: undefined });
  try {
    const files: InFile[] = [];
    for (const f of list) files.push({ name: pathOf(f), buf: await f.arrayBuffer() });
    // One import of a run at a time in the engine: it keeps the grids of the one that ends last.
    await reading.get(key);
    if (!mine()) return false;
    const rc = resultsContext(dam, result);
    const read = results.import({ type: "import", key, source, files, crs, ctx: rc.ctx }, (progress) => {
      if (mine()) useResults.getState().patch(key, { damId: dam.id, source, progress });
    });
    reading.set(key, read.catch(() => {}));
    const summary = await read;
    if (!mine()) return outOfTurn(key);
    const points = pointsFor(dam, result);
    const samples = await results.sample({ type: "sample", key, points });
    if (!mine()) return outOfTurn(key);
    patch(key, {
      damId: dam.id,
      source,
      status: "ready",
      progress: undefined,
      summary,
      samples,
      ctxKey: JSON.stringify(rc.ctx),
      pointsKey: JSON.stringify(points),
      importedAt: new Date().toISOString(),
    });
  } catch (e) {
    if (!mine()) return false;
    patch(key, { damId: dam.id, source, status: "error", progress: undefined, error: (e as Error).message });
  }
  return true;
}

/** An import that ended after its run was dropped: its grids go too, unless another import of the run has begun. */
function outOfTurn(key: string): false {
  if (!useResults.getState().runs[key]) void results.drop(key).catch(() => {});
  return false;
}

export function dropRun(dam: DamRecord, source: ResultSource) {
  const key = runKey(dam.id, source);
  nextTurn(key);
  useResults.getState().remove(key);
  // A saved source of record stays (its numbers and samples are on the record); it just cannot resample.
  void results.drop(key).catch(() => {});
}

/**
 * Every run loaded or being read under this record, for when it is filled with another dam (NdDamPicker / NidDamPicker,
 * "Apply to this record"): left there, the first dam's run would be adopted as the source of record again
 * (useResultsSync). The fill is counted, so a run not yet asked for by then is not imported either (fillOf).
 */
export function dropRunsOf(dam: DamRecord) {
  countFill(dam.id);
  for (const run of runsOfDam(useResults.getState().runs, dam.id)) dropRun(dam, run.source);
}
