/**
 * Run setup's pieces (field test 2026-12-01): the readiness checklist, the Run chain's step list, the server answers it
 * reads (GET /api/engines, /api/dem/check, /api/work/check) and the Download DEM dialog. The logic is in
 * lib/crest/run-setup.ts; desk.tsx's run panel puts them together.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";

import { crestApiHeaders } from "@/lib/crest/desktop-server";
import { handoffDam } from "@/lib/crest/handoff";
import { loadDemSource, publishDemSource } from "@/lib/crest/dem-source";
import { useProfile } from "@/lib/crest/profile";
import {
  aoiBox,
  bearingValue,
  customMiles,
  DEFAULT_DEM_BUFFER_MI,
  DEM_BUFFERS_MI,
  DEM_GRIDS,
  demEstimate,
  type ChainStep,
  type DemArea,
  type Fix,
  type ReadyRow,
  type Tone,
} from "@/lib/crest/run-setup";
import { useRunStore } from "@/lib/crest/run-store";
import type { DamRecord } from "@/lib/crest/types";

const TONE: Record<Tone | "muted", { dot: string; word: string; text: string }> = {
  green: { dot: "bg-flag-green", word: "Ready", text: "text-ink" },
  amber: { dot: "bg-amber", word: "Check", text: "text-ink" },
  red: { dot: "bg-flag-red", word: "Blocks Run", text: "text-ink" },
  muted: { dot: "bg-line", word: "", text: "text-muted" },
};

// ---- the checklist -------------------------------------------------------------------------------------------

function ReadyRowView({ r, onFix, busy }: { r: ReadyRow; onFix: (f: Fix, row: ReadyRow) => void; busy: boolean }) {
  const lines = r.lines.filter((l) => !l.other);
  const otherLines = r.lines.filter((l) => l.other);
  const fixes = r.fixes.filter((f) => !f.other);
  const otherFixes = r.fixes.filter((f) => f.other);
  const fixButton = (f: Fix) => (
    <button
      key={f.label}
      type="button"
      disabled={busy && (f.action.kind === "check" || f.action.kind === "engine")}
      className="rounded-sm border border-line bg-paper px-2 py-0.5 text-xs text-ink disabled:opacity-50"
      onClick={() => onFix(f, r)}
    >
      {f.label}
    </button>
  );
  const lineList = (ls: typeof r.lines) => (
    <ul className="mt-0.5 space-y-0.5 text-xs">
      {ls.map((l, i) => (
        <li key={i} className="flex items-start gap-1.5">
          <span className={`mt-1 inline-block size-1.5 shrink-0 rounded-full ${TONE[l.tone].dot}`} aria-hidden="true" />
          <span className={l.tone === "muted" ? "text-muted" : ""}>{l.text}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <li className="flex items-start gap-x-2.5 p-2 text-sm" data-row={r.key} data-tone={r.tone}>
      <span className={`mt-1.5 inline-block size-2.5 shrink-0 rounded-full ${TONE[r.tone].dot}`} aria-hidden="true" />
      {/* The text takes the row's width and the buttons go under it (layout 2026-12-30: a column of buttons beside
          it left the text 140 px, so a row ran to fifteen lines). */}
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <p>
          <span className="font-medium">{r.label}</span>
          <span className="sr-only"> ({TONE[r.tone].word})</span>
          <span className="text-muted"> · </span>
          {r.text}
        </p>
        {lines.length ? lineList(lines) : null}
        {fixes.length ? <div className="mt-1.5 flex flex-wrap gap-1">{fixes.map(fixButton)}</div> : null}
        {otherLines.length || otherFixes.length ? (
          <details className="mt-1 text-xs" data-testid={`ready-other-${r.key}`}>
            <summary className="cursor-pointer text-water">Other engines</summary>
            {otherLines.length ? lineList(otherLines) : null}
            {otherFixes.length ? <div className="mt-1.5 flex flex-wrap gap-1">{otherFixes.map(fixButton)}</div> : null}
          </details>
        ) : null}
      </div>
    </li>
  );
}

/**
 * What must be in place before Run. Rows that need something lead; the rows that are ready fold into one line ("5
 * ready: QGIS, Dam, …"), so the list is as long as the work left (layout 2026-12-30).
 */
export function ReadinessList({ rows, onFix, busy }: { rows: readonly ReadyRow[]; onFix: (f: Fix, row: ReadyRow) => void; busy: boolean }) {
  const open = rows.filter((r) => r.tone !== "green");
  const ready = rows.filter((r) => r.tone === "green");
  return (
    <div className="mt-2 rounded-sm border border-line" data-testid="run-readiness">
      {open.length ? (
        <ul className="divide-y divide-line" data-testid="run-readiness-open">
          {open.map((r) => (
            <ReadyRowView key={r.key} r={r} onFix={onFix} busy={busy} />
          ))}
        </ul>
      ) : (
        <p className="flex items-center gap-2.5 p-2 text-sm" data-testid="run-readiness-clear">
          <span className={`inline-block size-2.5 shrink-0 rounded-full ${TONE.green.dot}`} aria-hidden="true" />
          Everything is ready.
        </p>
      )}
      {ready.length ? (
        <details className={open.length ? "border-t border-line" : "border-t border-line"} data-testid="run-readiness-ready">
          <summary className="flex cursor-pointer items-center gap-2.5 p-2 text-sm">
            <span className={`inline-block size-2.5 shrink-0 rounded-full ${TONE.green.dot}`} aria-hidden="true" />
            <span>
              <span className="font-medium">{ready.length} ready</span>
              <span className="text-muted">: {ready.map((r) => r.label).join(", ")}</span>
            </span>
          </summary>
          <ul className="divide-y divide-line border-t border-line">
            {ready.map((r) => (
              <ReadyRowView key={r.key} r={r} onFix={onFix} busy={busy} />
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

const STEP_MARK: Record<ChainStep["status"], { glyph: string; cls: string; word: string }> = {
  pending: { glyph: "○", cls: "text-muted", word: "waiting" },
  running: { glyph: "◐", cls: "text-water", word: "running" },
  done: { glyph: "✓", cls: "text-flag-green", word: "done" },
  partial: { glyph: "◑", cls: "text-amber", word: "partial result" },
  failed: { glyph: "✕", cls: "text-flag-red", word: "failed" },
  cancelled: { glyph: "–", cls: "text-muted", word: "cancelled" },
  skipped: { glyph: "–", cls: "text-muted", word: "not run" },
};

/** The Run chain's steps, each with its own log section (collapsed unless it failed). */
export function ChainView({ steps }: { steps: readonly ChainStep[] }) {
  return (
    <ol className="mt-3 space-y-1" data-testid="run-chain">
      {steps.map((s) => {
        const m = STEP_MARK[s.status];
        return (
          <li key={s.path} className="rounded-sm border border-line p-2 text-sm" data-status={s.status}>
            <details open={s.status === "failed" || s.status === "running"}>
              <summary className="cursor-pointer">
                <span className={`mr-2 font-semibold ${m.cls}`} aria-hidden="true">
                  {m.glyph}
                </span>
                {s.n}. {s.label} <span className="text-muted">— {m.word}{s.secs ? ` (${s.secs} s)` : ""}</span>
              </summary>
              {s.log ? <pre className="mt-1 max-h-56 overflow-auto rounded-sm bg-sand p-2 text-xs whitespace-pre-wrap">{s.log}</pre> : null}
            </details>
          </li>
        );
      })}
    </ol>
  );
}

// ---- Download DEM ----------------------------------------------------------------------------------------------

type DlJob = { id: string; log: string; done: boolean; ok: boolean; cancelled: boolean; dem?: string; extent?: number[] };

/**
 * Download DEM… (Flood step and the run panel): Area = Auto (the drawn downstream area + 1 km) | a 5-30 mi buffer
 * (15 default) | custom miles, an optional downstream bearing; Grid = 10 m (default) | 5 m | 3 m | 1 m lidar tiles.
 * The estimate (cells, MB) shows before Start; past 50 M cells it warns. The job (POST /api/dem/download) makes the
 * DEM the desk's terrain for all dams when it finishes.
 */
export function DemDownloadDialog({ dam, onClose, onDone }: { dam: DamRecord; onClose: () => void; onDone?: (dem: string) => void }) {
  const profile = useProfile((s) => s.profile);
  const work = useRunStore((s) => s.work);
  const aoi = useMemo(() => aoiBox(dam), [dam]);
  const [areaKind, setAreaKind] = useState<"auto" | "buffer" | "custom">(aoi ? "auto" : "buffer");
  const [mi, setMi] = useState<number>(DEFAULT_DEM_BUFFER_MI);
  const [customText, setCustomText] = useState("");
  const [bearingText, setBearingText] = useState("");
  const [cellM, setCellM] = useState(10);
  const [job, setJob] = useState<DlJob | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const area: DemArea = useMemo(
    () => (areaKind === "auto" ? { kind: "auto" } : areaKind === "custom" ? { kind: "custom", mi: customMiles(customText) ?? DEFAULT_DEM_BUFFER_MI } : { kind: "buffer", mi }),
    [areaKind, customText, mi],
  );
  const est = demEstimate({ area, cellM, lat: dam.lat, lon: dam.lon, aoi });
  const bearing = bearingValue(bearingText);
  const running = Boolean(job && !job.done);

  const start = useCallback(async () => {
    setErr(null);
    try {
      const r = await fetch("/api/dem/download", {
        method: "POST",
        headers: crestApiHeaders(true),
        body: JSON.stringify({
          profile,
          dam: handoffDam(dam),
          work,
          download: {
            area: areaKind === "auto" ? "auto" : "buffer",
            bufferMi: area.kind === "auto" ? undefined : area.mi,
            bearing: areaKind === "auto" ? undefined : (bearing ?? undefined),
            cell: cellM,
            use: true,
          },
        }),
      });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`);
      const { id } = (await r.json()) as { id: string };
      setJob({ id, log: "Starting…", done: false, ok: false, cancelled: false });
    } catch (e) {
      setErr(`The download did not start: ${(e as Error).message}`);
    }
  }, [profile, dam, work, areaKind, area, bearing, cellM]);

  useEffect(() => {
    if (!job || job.done) return;
    const t = window.setInterval(async () => {
      try {
        const f = (await (await fetch(`/api/job?id=${job.id}`, { headers: crestApiHeaders() })).json()) as Record<string, unknown>;
        const next: DlJob = {
          id: job.id,
          log: String(f.log ?? ""),
          done: Boolean(f.done),
          ok: Boolean(f.ok),
          cancelled: Boolean(f.cancelled),
          dem: typeof f.dem === "string" ? f.dem : undefined,
          extent: Array.isArray(f.extent) ? (f.extent as number[]) : undefined,
        };
        setJob(next);
        if (next.done) {
          window.clearInterval(t);
          if (next.ok && next.dem) {
            // The job made it the desk's terrain: read the choice again so every terrain read uses it.
            publishDemSource(await loadDemSource());
            onDone?.(next.dem);
          }
        }
      } catch {
        window.clearInterval(t);
        setErr("The desk lost contact with the download; it may still be running.");
      }
    }, 1000);
    return () => window.clearInterval(t);
  }, [job, onDone]);

  const cancel = () => {
    if (job && !job.done) void fetch(`/api/cancel?id=${job.id}`, { method: "POST", headers: crestApiHeaders() });
  };
  const radio = "flex items-center gap-1.5";
  const field = "h-8 rounded-sm border border-line bg-paper px-2 text-sm text-ink";
  // A portal to <body> above everything: the Flood step's Leaflet panes and controls stack up to z-index 1000.
  return createPortal(
    <div className="fixed inset-0 z-[2000] flex items-start justify-center overflow-y-auto bg-ink/40 p-4" role="dialog" aria-modal="true" aria-labelledby="dem-dl-title" data-testid="dem-download-dialog">
      <div className="mt-10 w-full max-w-xl rounded-md border border-line bg-card p-4 shadow-lg">
        <div className="flex items-start justify-between gap-3">
          <h3 id="dem-dl-title" className="text-lg">
            Download DEM — {dam.name}
          </h3>
          <button type="button" className="text-sm text-muted underline" onClick={onClose}>
            {running ? "Hide" : "Close"}
          </button>
        </div>
        <p className="mt-1 text-xs text-muted">
          USGS 3DEP, EPSG:5070, metres.{" "}
          {profile === "nd" ? "The ND profile uses DamSafety Screening's downloaddem when it is installed; else the" : "The"} desk&apos;s own download
          tries each tile up to 30 times and keeps finished tiles. The DEM becomes the terrain for all dams.
        </p>
        <fieldset className="mt-3" disabled={running}>
          <legend className="text-sm font-medium">Area</legend>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <label className={radio}>
              <input type="radio" name="dem-area" checked={areaKind === "auto"} onChange={() => setAreaKind("auto")} />
              Auto (the drawn downstream area + 1 km){aoi ? "" : " — none drawn"}
            </label>
            <label className={radio}>
              <input type="radio" name="dem-area" checked={areaKind === "buffer"} onChange={() => setAreaKind("buffer")} />
              Buffer
              <select className={field} value={mi} onChange={(e) => (setAreaKind("buffer"), setMi(Number(e.target.value)))} aria-label="Buffer (miles)">
                {DEM_BUFFERS_MI.map((b) => (
                  <option key={b} value={b}>
                    {b} mi{b === DEFAULT_DEM_BUFFER_MI ? " (default)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className={radio}>
              <input type="radio" name="dem-area" checked={areaKind === "custom"} onChange={() => setAreaKind("custom")} />
              Custom
              <input className={`${field} w-20`} inputMode="decimal" value={customText} placeholder="mi" onChange={(e) => (setAreaKind("custom"), setCustomText(e.target.value))} aria-label="Custom buffer (miles)" />
            </label>
          </div>
          {areaKind !== "auto" ? (
            <label className="mt-2 flex items-center gap-2 text-sm">
              Downstream bearing (optional, ° from north)
              <input className={`${field} w-20`} inputMode="decimal" value={bearingText} placeholder="centred" onChange={(e) => setBearingText(e.target.value)} />
            </label>
          ) : null}
        </fieldset>
        <fieldset className="mt-3" disabled={running}>
          <legend className="text-sm font-medium">Grid</legend>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {DEM_GRIDS.map((g) => (
              <label key={g.cellM} className={radio}>
                <input type="radio" name="dem-grid" checked={cellM === g.cellM} onChange={() => setCellM(g.cellM)} />
                {g.label}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="mt-3 text-sm" data-testid="dem-estimate">
          {est.areaText}: {(est.widthM / 1000).toFixed(1)} × {(est.heightM / 1000).toFixed(1)} km, about{" "}
          {est.cells >= 1e6 ? `${(est.cells / 1e6).toFixed(1)} M` : est.cells.toLocaleString("en-US")} cells, {est.mb.toFixed(0)} MB before compression
          {cellM === 1 ? "" : `, ${est.requests} tile request${est.requests === 1 ? "" : "s"}`}.
        </p>
        {est.warning ? (
          <p className="mt-1 rounded-sm border border-amber bg-amber/10 p-2 text-sm" role="alert">
            {est.warning}
          </p>
        ) : null}
        {err ? <p className="mt-2 text-sm text-red-700">{err}</p> : null}
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            className="inline-flex h-10 items-center rounded-sm border border-water bg-water px-4 text-sm text-card disabled:opacity-50"
            disabled={running || (areaKind === "custom" && customMiles(customText) == null)}
            onClick={() => void start()}
            data-testid="dem-download-start"
          >
            {running ? "Downloading…" : job?.done ? "Download again" : "Start download"}
          </button>
          {running ? (
            <button type="button" className="inline-flex h-10 items-center rounded-sm border border-line bg-paper px-3 text-sm" onClick={cancel}>
              Cancel
            </button>
          ) : null}
        </div>
        {job ? (
          <>
            {job.done ? (
              <p className={`mt-2 text-sm ${job.ok ? "" : "text-red-700"}`} role="status">
                {job.ok ? `Done: ${job.dem} is now the terrain for all dams.` : job.cancelled ? "Cancelled. Finished tiles are kept for the next try." : "The download stopped; see the log."}
              </p>
            ) : null}
            <pre className="mt-2 max-h-64 overflow-auto rounded-sm bg-sand p-2 text-xs whitespace-pre-wrap">{job.log}</pre>
          </>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
