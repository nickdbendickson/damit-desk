/**
 * The persistent class banner, above every desk step (2026-11-27): the class for the chosen jurisdiction with its
 * caveats (INCOMPLETE lower bound, out of date, needs a ruling) and what it rests on, so no view shows a class without
 * them. The words are the Report lead's (reportLead) and the badge's ruling flag (rulingFlag): class-banner.ts reuses
 * that state and decides nothing itself.
 */
import { useMemo, useState } from "react";
import { classBanner } from "@/lib/crest/class-banner";
import { useProfile } from "@/lib/crest/profile";
import type { Analysis, DamRecord } from "@/lib/crest/types";
import { showReportPart } from "./page-store";
import { useClassifyReceptors } from "./use-classify-receptors";
import { useRationaleExport } from "./use-rationale-export";

const TONE: Record<string, string> = {
  alert: "border-2 border-amber bg-sand",
  warn: "border border-amber bg-sand",
  ok: "border border-water bg-card",
  none: "border border-line bg-card",
};

export function ClassBanner({ dam, result }: { dam: DamRecord; result: Analysis }) {
  const profile = useProfile((s) => s.profile);
  const load = useClassifyReceptors(dam);
  const b = useMemo(() => classBanner(dam, result, profile, load.list ?? null), [dam, result, profile, load.list]);
  const exp = useRationaleExport(dam, result);
  // One line (layout 2026-12-30: with Getting started it took the top third of the window). What the class rests on
  // is under "Why"; an alert (an INCOMPLETE lower bound) shows it at once, so no class is on screen without its caveat.
  const [why, setWhy] = useState(false);
  const more = Boolean(b.detail || b.drivers);
  const open = why || b.tone === "alert";
  const small = "h-7 shrink-0 rounded-sm border border-line bg-paper px-2 text-xs text-ink";
  return (
    <div
      className={`mb-2 rounded-md px-3 py-1.5 text-sm ${TONE[b.tone]}`}
      data-testid="class-banner"
      data-tone={b.tone}
      data-kind={b.kind}
      data-incomplete={b.incomplete ? "true" : undefined}
      data-ruling={b.ruling ?? undefined}
      role={b.tone === "alert" ? "alert" : "status"}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="min-w-0 flex-1 font-semibold break-words" data-testid="class-banner-title">
          {b.title}
          {b.ruling ? (
            <span className="ml-2 rounded-sm border border-amber px-1 text-[11px] font-normal text-amber" title={b.rulingText ?? undefined} data-testid="class-banner-ruling">
              {b.ruling}
            </span>
          ) : null}
        </p>
        {more && b.tone !== "alert" ? (
          <button type="button" className="shrink-0 text-xs text-water underline" aria-expanded={open} onClick={() => setWhy((w) => !w)} data-testid="class-banner-why">
            {open ? "Hide why" : "Why"}
          </button>
        ) : null}
        <button type="button" className={small} onClick={() => showReportPart("class")} data-testid="class-banner-results">
          Open Results
        </button>
        <button
          type="button"
          className={small + " disabled:opacity-50"}
          onClick={() => void exp.run()}
          disabled={exp.busy}
          data-testid="export-rationale-banner"
          title="Save rationale.json: the class, its status, the receptors and criteria that drove it, the DEM and model versions"
        >
          {exp.busy ? "Exporting…" : "Export rationale…"}
        </button>
      </div>
      {open && b.detail ? <p className="mt-1 text-xs break-words text-muted">{b.detail}</p> : null}
      {open && b.drivers ? (
        <p className="text-xs text-muted" data-testid="class-banner-drivers">
          {b.drivers}
        </p>
      ) : null}
      {exp.note ? (
        <p className="text-xs text-muted" role="status">
          {exp.note}
        </p>
      ) : null}
    </div>
  );
}
