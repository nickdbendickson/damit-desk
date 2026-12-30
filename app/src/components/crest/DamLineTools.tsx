/**
 * The dam line where it is asked for: "Use DWR line" (North Dakota profile, nd-dam-lines.ts) and placing it from the
 * terrain, shared by the Flood step, the guided setup's flood page and the run panel's Dam line row. Drawing by hand
 * stays on the Flood step's map; the other two lead there.
 */
import { type DwrLine, isDwrLine } from "@/lib/crest/nd-dam-lines";
import type { DamRecord } from "@/lib/crest/types";

import { useDwrLine, usePlaceLine } from "./use-dam-line";

const btn = "inline-flex min-h-11 items-center rounded-sm border px-3 py-1 text-sm disabled:opacity-50";
const feet = (m: number) => Math.round(m / 0.3048).toLocaleString("en-US");

export function UseDwrLineButton({ dam, line, busy, onUse }: { dam: DamRecord; line: DwrLine | null; busy: boolean; onUse: (l: Extract<DwrLine, { ok: true }>) => void }) {
  if (!line?.ok || isDwrLine(dam.geometry, line)) return null;
  return (
    <button type="button" className={`${btn} border-line bg-card text-ink`} disabled={busy} onClick={() => onUse(line)} data-testid="use-dwr-line">
      Use DWR line (DWR-{line.id}, {feet(line.lengthM)} ft)
    </button>
  );
}

/** The guided setup's flood page: the dam line it needs, with the ways to give it. */
export function GuidedDamLine({ dam, onDraw }: { dam: DamRecord; onDraw: () => void }) {
  const dwr = useDwrLine(dam);
  const { busy, note, error, place } = usePlaceLine(dam);
  const has = Boolean(dam.geometry?.damLine);
  return (
    <div className="mb-4 rounded-md border border-line bg-card p-4" data-testid="guided-dam-line">
      <h3 className="text-lg">Dam line</h3>
      <p className="mt-1 text-sm text-muted">
        {!has
          ? "The flood needs the dam line and a reservoir point to know which way is downstream."
          : isDwrLine(dam.geometry, dwr)
            ? `DWR's line for DWR-${dwr!.id}.`
            : dam.geometry?.reservoirPoint
              ? "On the record. Check it on the Flood step's map."
              : "On the record, but there is no reservoir point yet, so the downstream side is not known."}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <UseDwrLineButton dam={dam} line={dwr} busy={busy} onUse={(l) => void place(l)} />
        <button type="button" className={`${btn} ${has ? "border-line bg-card text-ink" : "border-water bg-water text-card"}`} disabled={busy} onClick={() => void place(null)} data-testid="guided-auto-line">
          {busy ? "Reading the terrain…" : has ? "Pick breach point automatically" : "Place it from the terrain"}
        </button>
        <button type="button" className={`${btn} border-line bg-card text-ink`} onClick={onDraw} data-testid="guided-draw-line">
          {has ? "Redraw on the map…" : "Draw on the map…"}
        </button>
      </div>
      {dwr && !dwr.ok && !has ? <p className="mt-2 text-xs text-muted">{dwr.reason}</p> : null}
      {note ? <p className="mt-2 text-sm text-muted" role="status">{note}</p> : null}
      {error ? <p className="mt-2 text-sm text-red-700" role="alert">{error}</p> : null}
    </div>
  );
}
