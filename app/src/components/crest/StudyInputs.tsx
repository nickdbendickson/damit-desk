/**
 * New study phase 2: the inputs the desk loads for a study, on the wizard's Inputs step and the run panel. Terrain
 * (Download DEM… for the study area), land cover (NLCD 2021 → Manning's n by the Runner's NLCD table, with a switch),
 * and NOAA Atlas 14 rainfall at the dam (fetched once, kept on the record for the study report). The rules are in
 * src/lib/crest/study-inputs.ts; the server side is desktop/damit_desktop/landcover.py and rainfall.py.
 */
import { useCallback, useEffect, useState } from "react";

import { DemDownloadDialog } from "./RunSetup";
import { useDemCheck, useDemSource } from "./use-run-setup";
import { crestApiHeaders, hasDesktopServer } from "@/lib/crest/desktop-server";
import { handoffDam } from "@/lib/crest/handoff";
import { useProfile } from "@/lib/crest/profile";
import { siteOf } from "@/lib/crest/refill";
import { useRunStore } from "@/lib/crest/run-store";
import { sharedNow } from "@/lib/crest/settings-store";
import { useDesk } from "@/lib/crest/store";
import {
  channelText,
  durationWords,
  parseCrossings,
  parseEstimate,
  parseRainfall,
  RAIN_ARI,
  rainRows,
  rainSourceText,
  roughnessText,
  type RunEstimate,
} from "@/lib/crest/study-inputs";
import type { DamRecord } from "@/lib/crest/types";

const small = "inline-flex h-8 items-center rounded-sm border border-line bg-paper px-3 text-xs disabled:cursor-not-allowed disabled:opacity-50";

type LcJob = { id: string; damId: string; done: boolean; ok: boolean; log: string };

/** NOAA Atlas 14 at the dam: fetched when the record has none (and there is a desk server), then kept on it. */
function useRainfall(dam: DamRecord): string | null {
  const updateDam = useDesk((s) => s.updateDam);
  const [err, setErr] = useState<string | null>(null);
  const { id, lat, lon } = dam;
  const have = Boolean(dam.rainfall);
  useEffect(() => {
    if (have || lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon) || !hasDesktopServer()) return;
    let live = true;
    setErr(null);
    fetch(`/api/rainfall?lat=${lat}&lon=${lon}`, { headers: crestApiHeaders() })
      .then((r) => r.json())
      .then((raw: unknown) => {
        if (!live) return;
        const table = parseRainfall(raw);
        if (table) updateDam(id, { rainfall: table });
        else setErr(String((raw as { error?: unknown })?.error ?? "no rainfall table came back"));
      })
      .catch(() => live && setErr("the desk server did not answer"));
    return () => {
      live = false;
    };
  }, [have, id, lat, lon, updateDam]);
  return err;
}

export function StudyInputs({ dam, compact = false }: { dam: DamRecord; compact?: boolean }) {
  const profile = useProfile((s) => s.profile);
  const work = useRunStore((s) => s.work);
  const updateDam = useDesk((s) => s.updateDam);
  const demState = useDemSource();
  const demPath = demState?.kind === "local" ? demState.path : null;
  const demCheck = useDemCheck(demPath, dam.lat, dam.lon, null);
  const [demOpen, setDemOpen] = useState(false);
  const [job, setJob] = useState<LcJob | null>(null);
  const [lcErr, setLcErr] = useState<string | null>(null);
  const rainErr = useRainfall(dam);
  const [xingBusy, setXingBusy] = useState(false);
  const [xingErr, setXingErr] = useState<string | null>(null);
  const server = hasDesktopServer();
  const n = Number(sharedNow().values.manning_n ?? 0.05);
  const lc = dam.landcover;
  const running = Boolean(job && !job.done);

  const startLandcover = useCallback(async () => {
    setLcErr(null);
    try {
      const r = await fetch("/api/landcover/download", {
        method: "POST",
        headers: crestApiHeaders(true),
        body: JSON.stringify({ profile, dam: handoffDam(dam), damId: dam.id, work, landcover: { extent: demCheck?.ok ? (demCheck.extent_lonlat ?? undefined) : undefined } }),
      });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`);
      const { id } = (await r.json()) as { id: string };
      setJob({ id, damId: dam.id, done: false, ok: false, log: "Starting…" });
    } catch (e) {
      setLcErr(`The download did not start: ${(e as Error).message}`);
    }
  }, [profile, dam, work, demCheck]);

  useEffect(() => {
    if (!job || job.done) return;
    const t = window.setInterval(async () => {
      try {
        const f = (await (await fetch(`/api/job?id=${job.id}`, { headers: crestApiHeaders() })).json()) as Record<string, unknown>;
        const next: LcJob = { id: job.id, damId: job.damId, done: Boolean(f.done), ok: Boolean(f.ok), log: String(f.log ?? "") };
        setJob(next);
        if (!next.done) return;
        window.clearInterval(t);
        if (next.ok && typeof f.landcover === "string") {
          // The dam it was started for, whichever is open now.
          updateDam(job.damId, {
            landcover: {
              path: f.landcover,
              use: true,
              source: typeof f.source === "string" ? f.source : "NLCD 2021 Land Cover",
              ...(typeof f.fetchedUtc === "string" ? { fetchedUtc: f.fetchedUtc } : {}),
              ...(typeof f.cells === "number" ? { cells: f.cells } : {}),
            },
          });
        } else {
          const last = next.log.trim().split("\n").pop() ?? "";
          setLcErr(`Land cover was not downloaded. ${last}`);
        }
      } catch {
        window.clearInterval(t);
        setLcErr("The desk lost contact with the download; it may still be running.");
      }
    }, 1000);
    return () => window.clearInterval(t);
  }, [job, updateDam]);

  const getCrossings = useCallback(async () => {
    const { id, lat, lon } = dam;
    if (lat == null || lon == null) return;
    setXingErr(null);
    setXingBusy(true);
    // Saved only while the record is still this dam at this point (refill.ts siteOf): not after "Apply to this
    // record" with another dam, or a moved location.
    const site = siteOf(dam);
    try {
      const q = new URLSearchParams({ lat: String(lat), lon: String(lon) });
      const box = demCheck?.ok ? demCheck.extent_lonlat : null;
      if (box && box.length === 4) q.set("box", box.join(","));
      if (dam.streamstats?.drainageMi2 != null) q.set("drainageMi2", String(dam.streamstats.drainageMi2));
      const raw = (await (await fetch(`/api/crossings?${q}`, { headers: crestApiHeaders() })).json()) as { error?: string };
      const parsed = parseCrossings(raw);
      if (siteOf(useDesk.getState().dams.find((d) => d.id === id)) !== site) setXingErr("the dam or its location changed while the streams were looked up, so the answer was not kept. Look them up again.");
      else if (parsed) updateDam(id, { crossings: parsed });
      else setXingErr(String(raw?.error ?? "no streams came back"));
    } catch {
      setXingErr("the desk server did not answer");
    } finally {
      setXingBusy(false);
    }
  }, [dam, demCheck, updateDam]);

  const rows = dam.rainfall ? rainRows(dam.rainfall) : [];
  const xings = dam.crossings;
  return (
    <div className="grid gap-2 text-sm" data-testid="study-inputs-loaded">
      <ul className="grid gap-2">
        <li data-testid="input-terrain">
          <b>Terrain:</b>{" "}
          {demPath ? <>your DEM ({demPath}){demCheck && !demCheck.ok ? <span className="text-amber"> — {demCheck.problem}</span> : null}</> : "none chosen yet (USGS 3DEP for the desk's quick estimate only)"}
          {server ? (
            <button type="button" className={`${small} ml-2`} onClick={() => setDemOpen(true)} data-testid="input-dem-download">
              {demPath ? "Download another DEM…" : "Download DEM…"}
            </button>
          ) : null}
        </li>
        <li data-testid="input-landcover">
          <b>Roughness:</b> {roughnessText(lc, n)}.
          {lc ? (
            <label className="ml-2 inline-flex items-center gap-1.5">
              <input type="checkbox" checked={lc.use} onChange={(e) => updateDam(dam.id, { landcover: { ...lc, use: e.target.checked } })} data-testid="input-landcover-use" />
              Use land-cover roughness
            </label>
          ) : null}
          {server ? (
            <button type="button" className={`${small} ml-2`} disabled={running} onClick={() => void startLandcover()} data-testid="input-landcover-download">
              {running ? "Downloading land cover…" : lc ? "Download land cover again" : "Download land cover (NLCD 2021)"}
            </button>
          ) : null}
          {!compact && !lc ? (
            <span className="block text-xs text-muted">
              30 m land-cover classes for {demCheck?.ok ? "the DEM's area" : dam.geometry?.aoi ? "the drawn downstream area" : "15 mi round the dam"}; the Runner gives each class its own n (water 0.035, crops 0.04, forest 0.10…).
            </span>
          ) : null}
          {lcErr ? <span className="block text-xs text-flag-red" data-testid="input-landcover-error">{lcErr}</span> : null}
        </li>
        <li data-testid="input-rainfall">
          <b>Rainfall:</b>{" "}
          {dam.rainfall ? (
            <>
              {rainSourceText(dam.rainfall)} at the dam (inches; used by the report now, by storm studies when they come).
              <table className="mt-1 text-xs" data-testid="input-rainfall-table">
                <thead>
                  <tr>
                    <th className="pr-3 text-left font-normal text-muted">Duration</th>
                    {RAIN_ARI.map((a) => (
                      <th key={a} className="px-1.5 text-right font-normal text-muted">
                        {a}-yr
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.duration}>
                      <td className="pr-3">{r.label}</td>
                      {r.depths.map((d, j) => (
                        <td key={j} className="px-1.5 text-right tabular-nums">
                          {d == null ? "–" : d.toFixed(2)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : rainErr ? (
            <span className="text-amber">not loaded ({rainErr}).</span>
          ) : server ? (
            "loading NOAA Atlas 14 at the dam…"
          ) : (
            "NOAA Atlas 14 at the dam, loaded when the desk app is running."
          )}
        </li>
        <li data-testid="input-crossings">
          <b>Streams &amp; crossings:</b>{" "}
          {xings ? (
            <>
              main channel {channelText(xings)}
              {xings.mainChannel?.nearestM != null ? `, ${xings.mainChannel.nearestM} m from the dam` : ""}.{" "}
              {xings.crossings.length ? (
                <>
                  {xings.crossings.length} road crossing{xings.crossings.length === 1 ? "" : "s"} over a mapped stream:
                  <ul className="mt-1 ml-4 list-disc text-xs" data-testid="input-crossings-list">
                    {xings.crossings.slice(0, 8).map((c, i) => (
                      <li key={i}>
                        {c.road ?? "a road"}
                        {c.roadClass ? ` (${c.roadClass})` : ""} over {c.stream ?? "a stream"}
                        {c.streamOrder != null ? ` (order ${c.streamOrder})` : ""}
                        {c.distM != null ? `, ${c.distM} m away` : ""}
                      </li>
                    ))}
                    {xings.crossings.length > 8 ? <li>…and {xings.crossings.length - 8} more</li> : null}
                  </ul>
                  The model treats each road as a solid fill unless a culvert or bridge is cut there, so confirm a culvert or the flood ponds behind it.
                </>
              ) : (
                "no road crosses a mapped stream in the study area."
              )}
            </>
          ) : (
            "mapped channels (USGS 3DHP) and the roads that cross them (Census TIGER), to check the grid resolves the channel and flag culvert crossings."
          )}
          {server ? (
            <button type="button" className={`${small} ml-2`} disabled={xingBusy} onClick={() => void getCrossings()} data-testid="input-crossings-get">
              {xingBusy ? "Loading streams…" : xings ? "Reload streams and crossings" : "Find streams and crossings"}
            </button>
          ) : null}
          {xingErr ? <span className="block text-xs text-flag-red" data-testid="input-crossings-error">{xingErr}</span> : null}
        </li>
      </ul>
      {demOpen ? <DemDownloadDialog dam={dam} onClose={() => setDemOpen(false)} onDone={() => setDemOpen(false)} /> : null}
    </div>
  );
}

/** "A run like this took about 12 min on this computer (…)", or nothing when none ran here yet. */
export function RunEstimateLine({ damKey, model, solver, cellM }: { damKey: string; model: string; solver?: string; cellM?: number | null }) {
  const profile = useProfile((s) => s.profile);
  const [est, setEst] = useState<RunEstimate | null>(null);
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!hasDesktopServer()) return;
    let live = true;
    const q = new URLSearchParams({ kind: "model", model, profile, dam: damKey, solver: solver ?? "", cell: cellM != null ? String(cellM) : "" });
    fetch(`/api/estimate?${q}`, { headers: crestApiHeaders() })
      .then((r) => r.json())
      .then((raw: unknown) => {
        if (!live) return;
        setEst(parseEstimate(raw));
        setAsked(true);
      })
      .catch(() => live && setAsked(true));
    return () => {
      live = false;
    };
  }, [damKey, model, solver, cellM, profile]);
  if (!asked) return null;
  return (
    <p className="text-xs text-muted" data-testid="run-estimate">
      {est
        ? `Run time: ${durationWords(est.secs)} on this computer, from ${est.basis}.`
        : "Run time: no flood run has finished on this computer yet, so there is no estimate. The first run sets one."}
    </p>
  );
}
