/**
 * New study, river type: the flood hydrograph at the dam (peak flow, time to peak, base flow), on the wizard's Inputs
 * step and the run panel. The rules are in src/lib/crest/study.ts (RiverChoice); the server builds the hydrograph and
 * runs Boann (desktop/damit_desktop/storm.py run_river).
 */
import { useId } from "react";

import { riverText, type RiverChoice } from "@/lib/crest/study";

const inp = "mt-1 h-9 w-full rounded-sm border border-line bg-paper px-2 text-sm";

function NumberField({ id, label, value, min, max, step, onChange, testid }: { id: string; label: string; value: number; min: number; max: number; step: number; onChange: (n: number) => void; testid: string }) {
  return (
    <label className="text-xs text-muted" htmlFor={id}>
      {label}
      <input
        id={id}
        className={inp}
        type="number"
        min={min}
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

export function RiverSettings({ value, onChange }: { value: RiverChoice; onChange: (r: RiverChoice) => void }) {
  const ids = useId();
  const set = (p: Partial<RiverChoice>) => onChange({ ...value, ...p });
  return (
    <fieldset className="grid gap-2 rounded-sm border border-line bg-paper p-3 text-sm" data-testid="river-settings">
      <legend className="px-1 font-medium">Flood hydrograph at the dam</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        <NumberField id={`${ids}-peak`} label="Peak flow above base (cfs)" value={value.peakCfs} min={0} max={5e7} step={100} onChange={(n) => set({ peakCfs: n })} testid="river-peak" />
        <NumberField id={`${ids}-tp`} label="Time to peak (hours)" value={value.tpHr} min={0.1} max={240} step={0.5} onChange={(n) => n > 0 && set({ tpHr: n })} testid="river-tp" />
        <NumberField id={`${ids}-base`} label="Base flow (cfs)" value={value.baseCfs} min={0} max={5e7} step={10} onChange={(n) => set({ baseCfs: n })} testid="river-base" />
      </div>
      <p className="text-xs" data-testid="river-summary">
        {riverText(value)}. The flood rises and falls in the shape of the NRCS unit hydrograph and goes in at the lowest ground within 150 m of the
        dam point (the outlet channel at the toe, not the reservoir); the dam does not breach. The run goes on 6 hours after the flood. For the peak, use the spillway
        design flow or a StreamStats peak at the dam.
      </p>
    </fieldset>
  );
}
