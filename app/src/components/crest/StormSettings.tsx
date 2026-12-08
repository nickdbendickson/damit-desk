/**
 * New study, storm type: the design storm and its losses (duration, recurrence interval, curve-number losses and the
 * soil group), on the wizard's Inputs step and the run panel. The rules are in src/lib/crest/study.ts (StormChoice);
 * the server builds and runs the Boann rain-on-grid case from them (desktop/damit_desktop/storm.py).
 */
import { useId } from "react";

import { rainDepth } from "@/lib/crest/study-inputs";
import {
  HSG_WORDS,
  STORM_ARI,
  STORM_DURATION_WORDS,
  STORM_DURATIONS,
  stormText,
  type StormChoice,
  type StormDuration,
} from "@/lib/crest/study";
import type { DamRecord } from "@/lib/crest/types";

const sel = "mt-1 h-9 w-full rounded-sm border border-line bg-paper px-2 text-sm";

export function StormSettings({
  dam,
  value,
  onChange,
}: {
  dam: DamRecord;
  value: StormChoice;
  onChange: (s: StormChoice) => void;
}) {
  const ids = useId();
  const set = (p: Partial<StormChoice>) => onChange({ ...value, ...p });
  const r = dam.rainfall;
  return (
    <fieldset
      className="grid gap-2 rounded-sm border border-line bg-paper p-3 text-sm"
      data-testid="storm-settings"
    >
      <legend className="px-1 font-medium">Design storm</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs text-muted" htmlFor={`${ids}-dur`}>
          Duration
          <select
            id={`${ids}-dur`}
            className={sel}
            value={value.duration}
            onChange={(e) => set({ duration: e.target.value as StormDuration })}
            data-testid="storm-duration"
          >
            {STORM_DURATIONS.map((d) => (
              <option key={d} value={d}>
                {STORM_DURATION_WORDS[d]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-muted" htmlFor={`${ids}-ari`}>
          Recurrence interval
          <select
            id={`${ids}-ari`}
            className={sel}
            value={value.ari}
            onChange={(e) => set({ ari: Number(e.target.value) })}
            data-testid="storm-ari"
          >
            {STORM_ARI.map((a) => {
              const d = r ? rainDepth(r, value.duration, a) : null;
              return (
                <option key={a} value={a}>
                  {a}-year{d != null ? ` (${d.toFixed(2)} in)` : ""}
                </option>
              );
            })}
          </select>
        </label>
        <label className="text-xs text-muted" htmlFor={`${ids}-loss`}>
          Losses (rain that soaks in)
          <select
            id={`${ids}-loss`}
            className={sel}
            value={value.losses}
            onChange={(e) => set({ losses: e.target.value === "none" ? "none" : "scs" })}
            data-testid="storm-losses"
          >
            <option value="scs">SCS curve number (from land cover and soil)</option>
            <option value="none">None: all rain runs off</option>
          </select>
        </label>
        {value.losses === "scs" ? (
          <label className="text-xs text-muted" htmlFor={`${ids}-hsg`}>
            Hydrologic soil group (whole area)
            <select
              id={`${ids}-hsg`}
              className={sel}
              value={value.hsg}
              onChange={(e) => set({ hsg: e.target.value as StormChoice["hsg"] })}
              data-testid="storm-hsg"
            >
              {(Object.keys(HSG_WORDS) as StormChoice["hsg"][]).map((h) => (
                <option key={h} value={h}>
                  {HSG_WORDS[h]}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {value.losses === "scs" && !dam.landcover?.path ? (
          <label className="text-xs text-muted" htmlFor={`${ids}-cn`}>
            Curve number (no land cover downloaded)
            <input
              id={`${ids}-cn`}
              className={sel}
              type="number"
              min={30}
              max={100}
              step={1}
              value={value.cn}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n) && n >= 30 && n <= 100) set({ cn: Math.round(n) });
              }}
              data-testid="storm-cn"
            />
          </label>
        ) : null}
      </div>
      <p className="text-xs" data-testid="storm-summary">
        {stormText(value, r)}. The storm is the Atlas 14 depth at the dam, in 15-minute blocks with
        the peak in the middle, on the whole DEM; the run goes on 12 hours after the rain stops.
      </p>
    </fieldset>
  );
}
