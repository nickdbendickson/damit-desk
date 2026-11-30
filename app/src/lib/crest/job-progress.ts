/**
 * A running plugin job's progress, as the desk server reads it from the plugin's output (desktop/damit_desktop/
 * progress.py; installer test 2026-11-30: the screening chain ran for minutes with nothing on screen but "running").
 * The server sends what the plugin printed: the step (k of n) and its title when the plugin names steps, the current
 * algorithm's percent (qgis_process's 0...10...20 progress), an overall fraction when both are known, and when the
 * plugin last printed anything. Nothing here guesses a percentage the plugin did not report.
 */

export type JobProgress = {
  step: number | null;
  /** The plugin's own name for the step (the DWR chain's "7"), when it differs from its place in the plan. */
  stepId: string;
  steps: number | null;
  title: string;
  /** The current algorithm's own percent (0-100), when qgis_process printed one. */
  pct: number | null;
  /** The whole job's share done (0-1): only when the plugin gave a step plan, or a percent with no steps. */
  fraction: number | null;
  /** When the plugin last printed something (ms since the epoch), or null. */
  lastOutputMs: number | null;
  /** When the current step (or, with no named steps, the current percent run) began, and when its percent was last
   * seen (ms since the epoch). */
  stepStartedMs: number | null;
  pctAtMs: number | null;
};

/** What the same kind of job took on this computer before (desktop/damit_desktop/jobtimes.py). */
export type JobEstimate = { secs: number; basis: string };

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The server's job.progress, checked; null when there is none or it is not an object. */
export function parseJobProgress(raw: unknown): JobProgress | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const step = num(r.step);
  const steps = num(r.steps);
  const pct = num(r.pct);
  const fraction = num(r.fraction);
  const last = num(r.lastOutput);
  const stepStarted = num(r.stepStarted);
  const pctAt = num(r.pctAt);
  return {
    step: step != null && step >= 1 ? Math.round(step) : null,
    stepId: typeof r.stepId === "string" ? r.stepId.slice(0, 20) : "",
    steps: steps != null && steps >= 1 ? Math.round(steps) : null,
    title: typeof r.title === "string" ? r.title.slice(0, 200) : "",
    pct: pct != null ? Math.min(100, Math.max(0, Math.round(pct))) : null,
    fraction: fraction != null ? Math.min(1, Math.max(0, fraction)) : null,
    lastOutputMs: last != null ? last * 1000 : null,
    stepStartedMs: stepStarted != null ? stepStarted * 1000 : null,
    pctAtMs: pctAt != null ? pctAt * 1000 : null,
  };
}

/** The server's job.estimate, checked; null when there is none. */
export function parseJobEstimate(raw: unknown): JobEstimate | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const secs = num(r.secs);
  if (secs == null || secs <= 0) return null;
  return { secs, basis: typeof r.basis === "string" ? r.basis.slice(0, 200) : "" };
}

/** A short duration: "45 s", "3 min 05 s", "1 h 12 min". */
export function durationText(secs: number): string {
  const s = Math.max(0, Math.round(secs));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
  return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
}

/** The whole job against what it took here before: "usually about 12 min here (…); about 5 min left", or that it is
 * running longer than that. "" without an estimate. */
export function estimateText(est: JobEstimate | null, elapsedSecs: number): string {
  if (!est) return "";
  const usual = `usually about ${durationText(est.secs)} here${est.basis ? ` (${est.basis})` : ""}`;
  const left = est.secs - elapsedSecs;
  if (left >= 5) return `${usual}; about ${durationText(left)} left`;
  return `${usual}; this run is taking longer`;
}

/** "about 2 min 10 s left in this step", from how fast the step's own percent has moved; "" until it is 5% in and
 * 20 s old, so an early burst is not read as the rate. */
export function stepLeftText(p: JobProgress | null): string {
  if (
    !p ||
    p.pct == null ||
    p.pct < 5 ||
    p.pct >= 100 ||
    p.stepStartedMs == null ||
    p.pctAtMs == null
  )
    return "";
  const spent = (p.pctAtMs - p.stepStartedMs) / 1000;
  if (spent < 20) return "";
  return `about ${durationText((spent * (100 - p.pct)) / p.pct)} left in this step`;
}

/** "Step 3 of 8: Cache terrain per dam · 40% of this step", or "" when the plugin named no step and gave no percent. */
export function progressText(p: JobProgress | null): string {
  if (!p) return "";
  const parts: string[] = [];
  if (p.step != null) {
    const of = p.steps != null ? ` of ${p.steps}` : "";
    const named =
      p.stepId && p.stepId !== String(p.step)
        ? `Step ${p.stepId} (${p.step}${of})`
        : `Step ${p.step}${of}`;
    parts.push(`${named}${p.title ? `: ${p.title}` : ""}`);
  }
  if (p.pct != null) parts.push(p.step != null ? `${p.pct}% of this step` : `${p.pct}%`);
  return parts.join(" · ");
}

/** "last output 2 min 05 s ago" once the plugin has been quiet for 30 s or more, else "". */
export function quietText(p: JobProgress | null, nowMs: number): string {
  if (!p || p.lastOutputMs == null) return "";
  const s = Math.round((nowMs - p.lastOutputMs) / 1000);
  if (s < 30) return "";
  const t = s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
  return `last output ${t} ago (a long step, such as the flood, can be quiet; it is still running while this counts up)`;
}
