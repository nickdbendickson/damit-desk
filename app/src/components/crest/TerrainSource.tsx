/**
 * Terrain source: USGS 3DEP (default) or a local DEM file the user picks (desktop app). See dem-source.ts.
 * The choice is shared by the whole desk: one module-level state, so the Flood step and the Batch screen agree.
 *
 * Run setup (2026-12-01): this is the one terrain choice. The run panel's own DEM field is gone (it shows this choice
 * read-only with "Change…"); the flood model gets the local DEM chosen here. The DEM's elevation units are one control
 * beside it (run-store.ts, desk-wide, sent to the flood model as demUnits), and "Download DEM…" (with a dam) fetches a
 * DEM and makes it the choice.
 */
import { useState } from "react";

import { clearDemSource, pickDemSource, publishDemSource as publish } from "@/lib/crest/dem-source";
import { useDemSource } from "./use-run-setup";
import { DEM_UNIT_OPTIONS, unitLabel, type DemUnits } from "@/lib/crest/run-setup";
import { setDemUnits, useRunStore } from "@/lib/crest/run-store";

export function TerrainSource({ compact = false, onDownload, status }: { compact?: boolean; onDownload?: () => void; status?: React.ReactNode }) {
  const s = useDemSource();
  const units = useRunStore((st) => st.demUnits);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const btn = "inline-flex h-11 items-center rounded-sm border border-line bg-paper px-3 text-sm text-ink disabled:opacity-50";
  const pick = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await pickDemSource();
      if (r.error) setErr(r.error);
      if (r.state) publish(r.state);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const clear = async () => {
    setBusy(true);
    setErr(null);
    publish(await clearDemSource());
    setBusy(false);
  };
  if (!s) return null;
  return (
    <div className={`rounded-md border border-line p-3 text-sm ${compact ? "" : "mt-3"}`} data-testid="terrain-source">
      <p>
        <span className="text-muted">Terrain (DEM): </span>
        {s.kind === "local" ? (
          <>
            <span className="font-medium">local file</span> <span className="break-all">{s.path}</span>
          </>
        ) : (
          <span className="font-medium">USGS 3DEP (online)</span>
        )}
      </p>
      {s.kind === "unavailable" ? (
        <p className="mt-1 text-xs text-muted">
          A local DEM (e.g. the statewide 1 m VRT) can be chosen when the desk runs from bin/damit-desk; a page opened on its own cannot open a file on your drive by path. For a
          batch from the command line: <code>npm run batch:dams -- --dem /path/to/ND_1m_EPSG26914.vrt</code>.
        </p>
      ) : (
        <>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={btn} disabled={busy} onClick={() => void pick()} data-testid="terrain-choose-dem">
              {s.kind === "local" ? "Choose another DEM file…" : "Use a local DEM file (.vrt, .tif)…"}
            </button>
            {onDownload ? (
              <button type="button" className={btn} disabled={busy} onClick={onDownload} data-testid="terrain-download-dem">
                Download DEM…
              </button>
            ) : null}
            {s.kind === "local" ? (
              <button type="button" className={btn} disabled={busy} onClick={() => void clear()}>
                Back to USGS 3DEP
              </button>
            ) : null}
          </div>
          <label className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">Elevation units</span>
            <select
              className="h-9 rounded-sm border border-line bg-paper px-2 text-sm text-ink"
              value={units}
              data-testid="terrain-dem-units"
              title="The flood model needs the DEM's elevation units. A VRT mosaic often has no unit tag, so choose them here."
              onChange={(e) => setDemUnits(e.target.value as DemUnits)}
            >
              {DEM_UNIT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <span className="text-xs text-muted">applies to all dams</span>
          </label>
          {status}
          {!s.gdalwarp ? (
            <p className="mt-1 text-xs text-amber">gdalwarp was not found: install QGIS (it ships gdalwarp) or put GDAL on PATH before using a local DEM.</p>
          ) : null}
          <p className="mt-1 text-xs text-muted">
            The terrain choice applies to all dams. Units: {s.kind === "local" ? unitLabel(units) : "metres (3DEP)"}; elevations are taken as NAVD 88. Only the window around each dam
            is read from the file. Cells with no data in the mosaic are left blank, as 3DEP gaps are.
          </p>
        </>
      )}
      {err ? <p className="mt-1 text-xs text-red-700">{err}</p> : null}
    </div>
  );
}
