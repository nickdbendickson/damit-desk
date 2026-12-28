/**
 * New study, river type: the flood hydrograph at the dam (peak flow, time to peak, base flow), on the wizard's Inputs
 * step and the run panel, with the USGS StreamStats peak flows for the basin at the dam to pick the peak from. The rules
 * are in src/lib/crest/study.ts (RiverChoice) and study-inputs.ts (StreamStats); the server builds the hydrograph and
 * runs Boann (desktop/damit_desktop/storm.py run_river) and asks StreamStats (streamstats.py, GET /api/streamstats).
 */
import { useId, useState } from "react";

import { crestApiHeaders, hasDesktopServer } from "@/lib/crest/desktop-server";
import { useProfile } from "@/lib/crest/profile";
import { siteOf } from "@/lib/crest/refill";
import { useDesk } from "@/lib/crest/store";
import { riverText, type RiverChoice } from "@/lib/crest/study";
import { aepWords, parseStreamStats, streamStatsState } from "@/lib/crest/study-inputs";
import type { DamRecord } from "@/lib/crest/types";

const inp = "mt-1 h-9 w-full rounded-sm border border-line bg-paper px-2 text-sm";
const small = "inline-flex h-8 items-center rounded-sm border border-line bg-paper px-3 text-xs disabled:cursor-not-allowed disabled:opacity-50";

function NumberField({ id, label, value, max, step, onChange, testid }: { id: string; label: string; value: number; max: number; step: number; onChange: (n: number) => void; testid: string }) {
  return (
    <label className="text-xs text-muted" htmlFor={id}>
      {label}
      <input
        id={id}
        className={inp}
        type="number"
        min={0}
        max={max}
        step={step}
        value={value || ""}
        placeholder="0"
        onChange={(e) => {
          const n = e.target.value === "" ? 0 : Number(e.target.value);
          if (Number.isFinite(n) && n >= 0 && n <= max) onChange(n);
        }}
        data-testid={testid}
      />
    </label>
  );
}

const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });

/** StreamStats peak flows at the dam: fetched on the button (10 s to a minute), kept on the record. */
function StreamStatsPeaks({ dam, onUse }: { dam: DamRecord; onUse: (cfs: number, source: string) => void }) {
  const profile = useProfile((s) => s.profile);
  const updateDam = useDesk((s) => s.updateDam);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ss = dam.streamstats;
  const state = streamStatsState(profile, dam.nid);
  const ok = dam.lat != null && dam.lon != null && Number.isFinite(dam.lat) && Number.isFinite(dam.lon) && Boolean(state) && hasDesktopServer();
  const fetchPeaks = () => {
    if (!ok || busy) return;
    setBusy(true);
    setErr(null);
    // The answer takes up to a minute. It is this dam's only while the record is still this dam at this point: after
    // "Apply to this record" with another dam, or a moved location, it is not saved (refill.ts siteOf).
    const site = siteOf(dam);
    fetch(`/api/streamstats?lat=${dam.lat}&lon=${dam.lon}&state=${state}`, { headers: crestApiHeaders() })
      .then((r) => r.json())
      .then((raw: unknown) => {
        if (siteOf(useDesk.getState().dams.find((d) => d.id === dam.id)) !== site) return setErr("the dam or its location changed while StreamStats was answering, so its answer was not kept. Ask again.");
        const got = parseStreamStats(raw);
        if (got) updateDam(dam.id, { streamstats: got });
        else setErr(String((raw as { error?: unknown })?.error ?? "no peak flows came back"));
      })
      .catch(() => setErr("the desk server did not answer"))
      .finally(() => setBusy(false));
  };
  return (
    <div className="grid gap-1.5 text-xs" data-testid="river-streamstats">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={small} disabled={!ok || busy} onClick={fetchPeaks} data-testid="river-streamstats-fetch">
          {busy ? "Asking StreamStats… (up to a minute)" : ss ? "Ask StreamStats again" : "Peak flows from USGS StreamStats"}
        </button>
        {!state ? <span className="text-muted">StreamStats needs the dam&apos;s state (an NID ID such as MN00123).</span> : null}
        {err ? <span className="text-flag-red">StreamStats: {err}</span> : null}
      </div>
      {ss ? (
        <>
          <table className="w-full max-w-md text-left" data-testid="river-streamstats-table">
            <thead>
              <tr className="text-muted">
                <th className="font-normal">Flood</th>
                <th className="font-normal">Peak (cfs)</th>
                <th className="font-normal">Std. error</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {ss.peaks.map((p) => (
                <tr key={p.aepPercent}>
                  <td>{aepWords(p)}</td>
                  <td>{fmt(p.cfs)}</td>
                  <td>{p.sePercent != null ? `${p.sePercent}%` : "—"}</td>
                  <td>
                    <button type="button" className="text-water underline" onClick={() => onUse(p.cfs, `USGS StreamStats ${aepWords(p)}`)} data-testid={`river-use-${p.ari}`}>
                      Use
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-muted">
            Regional regression estimates for an unregulated site{ss.drainageMi2 != null ? `, basin ${ss.drainageMi2} mi²` : ""}
            {ss.regions.length ? ` (${ss.regions.map((r) => r.name.replace(/_/g, " ")).join(", ")})` : ""}
            {ss.citation ? `. ${ss.citation.replace(/\.$/, "")}` : ""}.
            {ss.outOfRange.length ? ` Outside the equations' range: ${ss.outOfRange.join(", ")}, so the estimates are less reliable.` : ""}
          </p>
        </>
      ) : null}
    </div>
  );
}

export function RiverSettings({ dam, value, onChange }: { dam: DamRecord; value: RiverChoice; onChange: (r: RiverChoice) => void }) {
  const ids = useId();
  const set = (p: Partial<RiverChoice>) => onChange({ ...value, ...p });
  return (
    <fieldset className="grid gap-2 rounded-sm border border-line bg-paper p-3 text-sm" data-testid="river-settings">
      <legend className="px-1 font-medium">Flood hydrograph at the dam</legend>
      <StreamStatsPeaks
        dam={dam}
        // a StreamStats peak is the whole flow: the flood above base makes it up with the base flow
        onUse={(cfs, source) => set({ peakCfs: Math.max(0, Math.round(cfs - value.baseCfs)), peakSource: source })}
      />
      <div className="grid gap-2 sm:grid-cols-3">
        <NumberField id={`${ids}-peak`} label="Peak flow above base (cfs)" value={value.peakCfs} max={5e7} step={100} onChange={(n) => set({ peakCfs: n, peakSource: undefined })} testid="river-peak" />
        <NumberField id={`${ids}-tp`} label="Time to peak (hours)" value={value.tpHr} max={240} step={0.5} onChange={(n) => n > 0 && set({ tpHr: n })} testid="river-tp" />
        <NumberField id={`${ids}-base`} label="Base flow (cfs)" value={value.baseCfs} max={5e7} step={10} onChange={(n) => set({ baseCfs: n })} testid="river-base" />
      </div>
      <p className="text-xs" data-testid="river-summary">
        {riverText(value)}
        {value.peakSource ? ` (${value.peakSource})` : ""}. The flood rises and falls in the shape of the NRCS unit hydrograph and goes in at the lowest ground within 150 m
        of the dam point (the outlet channel at the toe, not the reservoir); the dam does not breach. The run goes on 6 hours after the flood.
      </p>
    </fieldset>
  );
}
