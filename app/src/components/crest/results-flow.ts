/**
 * Results step plumbing: importing a run into the results worker, keeping its numbers and receptor samples in step
 * with the record (breach, direction, receptors), and the analysis / strip of the source of record that the Screen,
 * PLSS list, Report and exports use.
 */
import { useEffect, useMemo } from "react";
import type { analyze } from "@/lib/crest/engine";
import { floodStrip, type FloodStrip, type StripCommon } from "@/lib/crest/floodstrip";
import { CREST_VERSION } from "@/lib/crest/version";
import { adoptRunAsRecord } from "@/lib/crest/layer-of-record";
import type { RunFlood } from "@/lib/crest/nd911";
import type { InFile } from "@/lib/crest/raster-engine";
import { wantFile } from "@/lib/crest/raster-meta";
import { results } from "@/lib/crest/results-client";
import { allChecks, analysisOfRecord, receptorPoints, recordFlood, refFromRun, resultsContext } from "@/lib/crest/results";
import { runKey, runsOfDam, useResults } from "@/lib/crest/results-store";
import { useDesk } from "@/lib/crest/store";
import type { DamRecord, ResultsOfRecord, ResultSource } from "@/lib/crest/types";

// The checks of a loaded run and the run as the record keeps it are rules, not plumbing: results.ts has them.
export { allChecks, refFromRun };

type Analysis = ReturnType<typeof analyze>;

const pathOf = (f: File) => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;

/** The files of a pick that the engine reads (result grids, dam.json, zips); the rest are not even read. */
export function pickFiles(list: FileList | File[]) {
  const all = [...list];
  return { use: all.filter((f) => wantFile(pathOf(f))), total: all.length };
}

function pointsFor(dam: DamRecord, result: Analysis) {
  return receptorPoints(dam, result).map((p) => ({ id: p.id, lon: p.lon, lat: p.lat }));
}

export async function importRun(dam: DamRecord, result: Analysis, source: ResultSource, list: File[], crs: string) {
  const key = runKey(dam.id, source);
  const { patch } = useResults.getState();
  const inputs = list.map(pathOf);
  patch(key, { damId: dam.id, source, status: "loading", progress: `Reading ${list.length} file${list.length === 1 ? "" : "s"}…`, error: undefined, inputs, strip: undefined, stripKey: undefined });
  try {
    const files: InFile[] = [];
    for (const f of list) files.push({ name: pathOf(f), buf: await f.arrayBuffer() });
    const rc = resultsContext(dam, result);
    const summary = await results.import({ type: "import", key, source, files, crs, ctx: rc.ctx }, (progress) =>
      useResults.getState().patch(key, { damId: dam.id, source, progress }),
    );
    const points = pointsFor(dam, result);
    const samples = await results.sample({ type: "sample", key, points });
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
    patch(key, { damId: dam.id, source, status: "error", progress: undefined, error: (e as Error).message });
  }
}

export function dropRun(dam: DamRecord, source: ResultSource) {
  const key = runKey(dam.id, source);
  useResults.getState().remove(key);
  // A saved source of record stays (its numbers and samples are on the record); it just cannot resample.
  void results.drop(key).catch(() => {});
}

/**
 * Every run loaded under this record, for when it is filled with another dam (NdDamPicker / NidDamPicker, "Apply to
 * this record"): left loaded, the first dam's run would be adopted as the source of record again (useResultsSync).
 */
export function dropRunsOf(dam: DamRecord) {
  for (const run of runsOfDam(useResults.getState().runs, dam.id)) dropRun(dam, run.source);
}

const sameRef = (a: ResultsOfRecord | undefined, b: ResultsOfRecord | null) =>
  !!a && !!b && JSON.stringify({ ...a, importedAt: "" }) === JSON.stringify({ ...b, importedAt: "" });

/** The strip a run gives for the PLSS list: its max-depth raster coarsened to ≥ 60 m, banded like the desk strip. */
function stripCommon(dam: DamRecord, result: Analysis, label: string): StripCommon {
  const desk = floodStrip(dam, result).strip;
  return {
    disclaimer: `Depth bands from the ${label} max-depth raster (cells merged to 60 m or more); a model result, not a mapped flood extent of record`,
    dam_id: dam.nid || dam.id,
    dam_name: dam.name,
    crest_navd88_ft: desk?.properties.crest_navd88_ft ?? Math.round(result.datum.crestNavdFt * 1000) / 1000,
    peak_cfs: Math.round(result.breach.peakCfs),
    engine_version: label,
    crest_version: CREST_VERSION,
  };
}

/**
 * Keeps every loaded run of the active dam in step with the record: rescans when the breach or direction moves,
 * resamples when receptors move, refreshes the saved source of record, and builds its PLSS strip.
 */
export function useResultsSync(dam: DamRecord, result: Analysis) {
  const runs = useResults((s) => s.runs);
  const update = useDesk((s) => s.update);
  const rc = useMemo(() => resultsContext(dam, result), [dam, result]);
  const ctxKey = JSON.stringify(rc.ctx);
  const points = useMemo(() => pointsFor(dam, result), [dam, result]);
  const pointsKey = JSON.stringify(points);
  useEffect(() => {
    const { patch } = useResults.getState();
    for (const run of Object.values(runs)) {
      if (run.damId !== dam.id || run.status !== "ready") continue;
      if (rc.ctx && run.ctxKey !== ctxKey) {
        patch(run.key, { damId: run.damId, source: run.source, ctxKey, status: "loading", progress: "Rescanning for the new breach location…" });
        void results
          .rescan({ type: "rescan", key: run.key, ctx: rc.ctx })
          .then((summary) => patch(run.key, { damId: run.damId, source: run.source, summary, status: "ready", progress: undefined, strip: undefined, stripKey: undefined }))
          .catch((e: Error) => patch(run.key, { damId: run.damId, source: run.source, status: "error", error: e.message }));
        continue;
      }
      if (run.pointsKey !== pointsKey) {
        patch(run.key, { damId: run.damId, source: run.source, pointsKey });
        void results
          .sample({ type: "sample", key: run.key, points })
          .then((samples) => patch(run.key, { damId: run.damId, source: run.source, samples }))
          .catch(() => {});
        continue;
      }
      // A clean Runner run becomes the layer of record on its own, whatever the flood-size gate picks
      // (layer-of-record.ts). The strip is built on the next pass, once the record names this run.
      if (adoptRunAsRecord(dam, { source: run.source, blocked: allChecks(dam, result, run).some((c) => c.level === "error") })) {
        const ref = refFromRun(dam, result, run);
        if (ref) {
          update({ resultsOfRecord: ref });
          continue;
        }
      }
      const rec = dam.resultsOfRecord;
      if (rec?.source === run.source) {
        const ref = refFromRun(dam, result, run);
        if (ref && !sameRef(rec, ref) && !allChecks(dam, result, run).some((c) => c.level === "error"))
          update({ resultsOfRecord: { ...ref, importedAt: rec.importedAt } });
        if (rc.ctx && run.stripKey !== ctxKey) {
          // The strip is asked for once for this dam point and direction. One left from an earlier dam point is not
          // kept under the new key, and an answer that lands after the dam point moved again, or after the run was
          // imported again, is for a flood the record no longer has: it is dropped (results.ts recordFlood reads
          // strip and stripKey together).
          patch(run.key, { damId: run.damId, source: run.source, stripKey: ctxKey, strip: undefined });
          const land = (strip: FloodStrip | null) => {
            const now = useResults.getState().runs[run.key];
            if (now?.stripKey === ctxKey && now.importedAt === run.importedAt) patch(run.key, { damId: run.damId, source: run.source, strip });
          };
          void results
            .strip({ type: "strip", key: run.key, ctx: rc.ctx, common: stripCommon(dam, result, run.summary!.label), direction: rc.direction ?? "" })
            .then(land)
            .catch(() => land(null));
        }
      }
    }
  }, [runs, dam, result, rc, ctxKey, points, pointsKey, update]);
}

/** The analysis the Screen, Report and dam.json use: the desk's, or re-ranked on the source of record. */
export function useAnalysisOfRecord(dam: DamRecord, result: Analysis) {
  return useMemo(() => analysisOfRecord(dam, result), [dam, result]);
}

/** What stands in for the run of record's strip when it is not the flood shown, by why (results.ts recordFlood). */
const STAND_IN: Record<Exclude<RunFlood, "own">, (label: string) => string> = {
  building: (label) => `the desk strip until the ${label} strip is built`,
  empty: (label) => `the desk strip: ${label} is the source of record but it gives no flood strip below the dam (check the dam location and the downstream direction)`,
  other: (label) => `the desk strip: ${label} is the source of record but the run loaded in this session is not that run (import the run of record again on Results to list its sections)`,
  absent: (label) => `the desk strip: ${label} is the source of record but its rasters are not loaded in this session (import them on Results to list its sections)`,
};

/**
 * The strip behind the PLSS list and the strip exports: the source of record's raster strip when that run is loaded
 * in this session, else the desk strip (with a note saying why when a run is the source of record).
 */
export function useStripOfRecord(dam: DamRecord, result: Analysis): {
  strip: FloodStrip | null;
  reason: string | null;
  basis: string;
  pending: boolean;
  /**
   * The strip is the raster strip of the run the record names, cut at the dam point and direction the record has now
   * (results.ts recordFlood "own"). Never the strip of another run loaded over it that an import check keeps from
   * becoming the record, and never one left from an earlier dam point: neither is the record's flood, so nothing is
   * listed, added, looked up or exported against it under the record's name.
   */
  fromRun: boolean;
  /** How the run of record's own flood stands (results.ts recordFlood); null with no run of record. */
  flood: RunFlood | null;
} {
  const run = useResults((s) => (dam.resultsOfRecord ? s.runs[runKey(dam.id, dam.resultsOfRecord.source)] : undefined));
  return useMemo(() => {
    const drawn = floodStrip(dam, result);
    // No stations: the desk computed no flood (elevations missing), which is not the same as a shallow one.
    const desk = result.flood.stations.length ? drawn : { ...drawn, reason: `No flood strip: the desk flood is ${result.flood.engineLabel}.` };
    const rec = dam.resultsOfRecord;
    const flood = recordFlood(dam, result, run);
    if (!rec || !flood) return { strip: desk.strip, reason: desk.reason, basis: "the schematic desk strip", pending: false, fromRun: false, flood: null };
    if (flood === "own" && run?.strip) return { strip: run.strip, reason: null, basis: `the ${rec.label} max-depth raster (source of record)`, pending: false, fromRun: true, flood };
    return { strip: desk.strip, reason: desk.reason, basis: STAND_IN[flood === "own" ? "building" : flood](rec.label), pending: flood === "building", fromRun: false, flood };
  }, [dam, result, run]);
}
