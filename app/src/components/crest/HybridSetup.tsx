import { lazy, Suspense, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { MISSING_FIELD } from "@/lib/crest/checklist";
import { boundsOf, crest, DISCLAIMER } from "@/lib/crest/dashboard";
import { damLocation } from "@/lib/crest/engine";
import { floodStrip, type FloodStrip } from "@/lib/crest/floodstrip";
import {
  type BuildStatus,
  type GuidedKey,
  guidedFlags,
  guidedNext,
  guidedPrev,
  guidedSteps,
  stackFlags,
  type StepState,
} from "@/lib/crest/guided";
import { num } from "@/lib/crest/format";
import { outlineState } from "@/lib/crest/outline";
import { receptorPoints } from "@/lib/crest/results";
import { useDesk } from "@/lib/crest/store";
import type { Analysis, DamRecord, StepId } from "@/lib/crest/types";
import type { DashFlag } from "@/lib/crest/dashboard";
import { ClientOnly } from "./ClientOnly";
import { showReportPart } from "./page-store";
import type { DashPoint } from "./DashboardMap";
import { useOnline } from "./use-online";

const DashboardMap = lazy(() =>
  import("./DashboardMap").then((m) => ({ default: m.DashboardMap })),
);

const CLASS_COLOR: Record<string, string> = {
  High: crest.red,
  Medium: crest.amber,
  Low: crest.green,
};

/** What the desk hands the guided setup for each step: the same step views as the classic desk, so nothing differs. */
export type RenderStep = (
  key: Exclude<GuidedKey, "review">,
  onStatus: (s: BuildStatus) => void,
) => ReactNode;

/**
 * Style C: guided setup. Left rail = setup steps with their state, right = the active step's form, fully editable
 * (nothing is locked, C4), with a live map preview of the record and flood layer under it, flags stacked bottom-left
 * of the map. A broken step says why on its own card (C2). The map redraws as soon as the record changes or the
 * terrain build saves its layer (C1), with no reload.
 *
 * Field test 2026-12-01: the cards showed no fields above the fold and the only button, "Next: Flood", skipped the
 * Record step. The form now sits beside the cards; a card's click opens its form and focuses the first missing field;
 * Back / Next walk Record → Breach → Flood → Review, and Next is held by the same missing-input rule as every step
 * (`blocked`, checklist.ts nextBlockers). The card each dam is on is kept per dam (store.ts guidedByDam).
 */
export function HybridSetup({
  dam,
  result,
  renderStep,
  blocked = [],
}: {
  dam: DamRecord;
  result: Analysis;
  renderStep: RenderStep;
  /** Missing inputs that hold Next (checklist.ts nextBlockers words). */
  blocked?: string[];
}) {
  const setStep = useDesk((s) => s.setStep);
  const setGuided = useDesk((s) => s.setGuided);
  const active: GuidedKey = useDesk((s) => s.guidedByDam?.[s.activeId]) ?? "record";
  const formRef = useRef<HTMLDivElement>(null);
  const [build, setBuild] = useState<BuildStatus>({ busy: null, error: null });
  const online = useOnline();
  const outline = useMemo(() => outlineState(dam, result, online), [dam, result, online]);
  const steps = useMemo(
    () => guidedSteps(dam, result, outline, active, build),
    [dam, result, outline, active, build],
  );
  const flags = useMemo(() => guidedFlags(steps), [steps]);
  const depth = useMemo<FloodStrip | null>(
    () => (outline.state === "ready" ? outline.outline : floodStrip(dam, result).strip),
    [outline, dam, result],
  );

  // Open a card's form: scrolled into view, its first missing field (else its first field) focused.
  const open = (k: GuidedKey) => {
    setGuided(k);
    requestAnimationFrame(() => {
      const root = formRef.current?.querySelector<HTMLElement>(`[data-guided="${k}"]`) ?? formRef.current;
      if (!root) return;
      root.scrollIntoView({ block: "start", behavior: "smooth" });
      const want = k === "record" ? blocked.map((m) => MISSING_FIELD[m]?.target).find(Boolean) : null;
      const el =
        (want ? root.querySelector<HTMLElement>(want) : null) ??
        root.querySelector<HTMLElement>("input:not([disabled]), select:not([disabled]), button:not([disabled])");
      el?.focus({ preventScroll: true });
    });
  };

  // A drawn breach point, dam line or reservoir point locates the dam too, as on the checklist (runLocationProblem).
  const at = useMemo(() => damLocation(dam), [dam]);
  const points = useMemo<DashPoint[]>(() => {
    const byId = new Map(result.flood.receptors.map((r) => [r.id, r]));
    const pts: DashPoint[] = receptorPoints(dam, result).map((p) => {
      const r = byId.get(p.id);
      return {
        id: p.id,
        name: p.name,
        lon: p.lon,
        lat: p.lat,
        color: r?.ndClass ? CLASS_COLOR[r.ndClass] : r?.flooded ? crest.teal : "#9CA3AF",
        label: `${p.name}: ${r ? (r.flooded ? `${num(r.depthFt, 2)} ft` : r.unresolved ? "unresolved" : "dry") : "—"}`,
      };
    });
    if (at)
      pts.unshift({
        id: "dam",
        name: dam.name,
        lon: at.lon,
        lat: at.lat,
        color: crest.tealDark,
        ring: true,
        label: `${dam.name} (dam)`,
      });
    return pts;
  }, [dam, result, at]);

  const fit = useMemo(() => {
    const b = boundsOf(depth);
    if (b) return b;
    if (!at) return null;
    return { west: at.lon - 0.03, south: at.lat - 0.02, east: at.lon + 0.03, north: at.lat + 0.02 };
  }, [depth, at]);

  const current = steps.find((s) => s.key === active)!;
  return (
    <section className="hyb-root" data-testid="guided-setup">
      <div className="hyb-split">
        <aside className="hyb-sidebar" aria-label="Setup steps">
          <h5>Set up {dam.nid || dam.name}</h5>
          <ol>
            {steps.map((s, i) => (
              <li key={s.key}>
                <StepCard
                  step={s}
                  n={i + 1}
                  current={s.key === active}
                  onClick={() => open(s.key)}
                />
              </li>
            ))}
          </ol>
          <p className="tip">
            Tip: nothing is locked. Every filled-in value stays editable; click a step to open its fields.
          </p>
        </aside>
        <div className="hyb-form" ref={formRef} data-testid={`guided-form-${active}`}>
          {current.state === "broken" && current.error ? (
            <p className="hyb-inline-error" role="alert">
              ⚑ {current.error}
            </p>
          ) : null}
          {active === "review" ? (
            <ReviewPane
              steps={steps}
              result={result}
              onOpen={() => setStep("dashboard")}
              onReport={() => showReportPart("report")}
            />
          ) : null}
          {/* All three stay mounted so a terrain build keeps reporting while another step is open. */}
          {(["record", "breach", "terrain"] as const).map((k) => (
            <div key={k} hidden={k !== active} data-guided={k}>
              {renderStep(k, setBuild)}
            </div>
          ))}
          <GuidedNav active={active} blocked={blocked} onCard={open} onStep={setStep} />
        </div>
      </div>
      <div className="hyb-map hyb-map-below" data-testid="guided-map">
        <ClientOnly fallback={<p className="p-4 text-sm text-muted">Loading the map…</p>}>
          <Suspense fallback={<p className="p-4 text-sm text-muted">Loading the map…</p>}>
            <DashboardMap
              home={dam.id}
              depth={depth}
              points={points}
              arrival={[]}
              hillshade={false}
              overlays={[]}
              fit={fit}
            />
          </Suspense>
        </ClientOnly>
        <FlagStack flags={flags} />
      </div>
      {/* Below the map box, not in it: the map fills that box and would cover the note. */}
      {!at ? (
        <p className="px-3 py-1 text-xs text-muted" data-testid="guided-no-location">
          No dam location yet. The map shows North Dakota, not a chosen site.
        </p>
      ) : null}
      <p className="disclaimer">{DISCLAIMER}</p>
    </section>
  );
}

/** Back / Next inside the guided setup: Record → Breach → Flood → Review, then the Results step. */
function GuidedNav({
  active,
  blocked,
  onCard,
  onStep,
}: {
  active: GuidedKey;
  blocked: string[];
  onCard: (k: GuidedKey) => void;
  onStep: (s: StepId) => void;
}) {
  const prev = guidedPrev(active);
  const next = guidedNext(active);
  const btn = "inline-flex h-11 items-center gap-1 rounded-sm border px-4 text-sm";
  return (
    <nav className="mt-4 flex items-center justify-between gap-3" aria-label="Guided setup navigation" data-testid="guided-nav">
      {prev ? (
        <button type="button" onClick={() => onCard(prev.key)} className={`${btn} border-line bg-card text-ink`}>
          <ChevronLeft className="size-4" aria-hidden="true" />
          Back: {prev.label}
        </button>
      ) : (
        <span />
      )}
      <span className="flex flex-col items-end gap-1">
        <button
          type="button"
          disabled={blocked.length > 0}
          onClick={() => ("key" in next ? onCard(next.key) : onStep(next.step))}
          className={`${btn} border-water bg-water text-card disabled:cursor-not-allowed disabled:opacity-50`}
          data-testid="guided-next"
        >
          Next: {next.label}
          <ChevronRight className="size-4" aria-hidden="true" />
        </button>
        {blocked.length > 0 ? <span className="text-xs text-amber">Enter first: {blocked.join(", ")}</span> : null}
      </span>
    </nav>
  );
}

function StepCard({
  step: s,
  n,
  current,
  onClick,
}: {
  step: StepState;
  n: number;
  current: boolean;
  onClick: () => void;
}) {
  const cls =
    "hyb-step " +
    (current ? "active " : "") +
    (s.state === "done" ? "done " : "") +
    (s.state === "broken" ? "broken" : "");
  return (
    <button
      type="button"
      className={cls}
      onClick={onClick}
      aria-current={current ? "step" : undefined}
      data-testid={`guided-step-${s.key}`}
    >
      <b>
        {n}. {s.label}
        {s.state === "done" ? (
          <span className="text-flag-green">
            {" "}
            ✓<span className="sr-only"> done</span>
          </span>
        ) : null}
      </b>
      <span className="mini">
        {s.state === "broken" ? (
          <span className="err" data-testid={`guided-error-${s.key}`}>
            ⚑ <span className="sr-only">Problem: </span>
            {s.error}
          </span>
        ) : (
          s.detail
        )}
      </span>
      {s.progress != null && s.progress < 100 ? (
        <span
          className="prog"
          role="progressbar"
          aria-valuenow={s.progress}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${s.label} progress`}
        >
          <span style={{ width: `${s.progress}%` }} />
        </span>
      ) : null}
    </button>
  );
}

const SEV_WORD = { critical: "Critical", warning: "Warning", info: "Note" } as const;

export function FlagStack({ flags }: { flags: DashFlag[] }) {
  const { shown, moreText } = stackFlags(flags);
  if (!shown.length) return null;
  return (
    <div
      className="flag-stack"
      data-testid="flag-stack"
      title={flags.map((f) => f.text).join("\n")}
    >
      {shown.map((f) => (
        <span key={f.key} className={"flag-pill " + f.sev}>
          <span className="sr-only">{SEV_WORD[f.sev]}: </span>
          {f.code ? <code style={{ marginRight: 4, opacity: 0.8 }}>{f.code}</code> : null}
          {f.text}
        </span>
      ))}
      {moreText ? <span className="flag-pill info">{moreText}</span> : null}
    </div>
  );
}

function ReviewPane({
  steps,
  result,
  onOpen,
  onReport,
}: {
  steps: StepState[];
  result: Analysis;
  onOpen: () => void;
  onReport: () => void;
}) {
  const open = steps.filter((s) => s.key !== "review" && s.state !== "done");
  return (
    <div className="rounded-md border border-line bg-card p-4">
      <h2 className="text-xl">Review results</h2>
      <p className="mt-1 text-sm text-muted">
        Desk screen (schematic preview, ND / TM 11 rules) {result.screen.label}. Peak {num(result.breach.peakCfs, 0)} cfs,{" "}
        {result.flood.receptors.filter((r) => r.flooded).length} of {result.flood.receptors.length}{" "}
        structures wet.
      </p>
      {open.length ? (
        <p className="mt-2 text-sm text-amber">
          Still open: {open.map((s) => s.label).join(", ")}. You can review now; the results say
          which layer they use.
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onOpen}
          className="inline-flex h-10 items-center rounded-sm bg-water px-4 text-sm text-card"
        >
          Open the dashboard
        </button>
        <button
          type="button"
          onClick={onReport}
          className="inline-flex h-10 items-center rounded-sm border border-line bg-paper px-4 text-sm text-ink"
        >
          Open the report
        </button>
      </div>
    </div>
  );
}
