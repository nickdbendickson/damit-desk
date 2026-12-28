/**
 * What the status bar shows about the DamIT plugins (DamIT Desk UI, 2026-11-21): whether a plugin job is running, how
 * the last one ended, and the last "Check QGIS hand-off" result. The Report step's plugin panel writes it; nothing here
 * starts QGIS by itself. Also a small hand-off so the command palette can ask that panel to start a job once it is
 * on screen (the panel holds the work folder, DEM and raster fields the job needs).
 */
import { create } from "zustand";

/** timedOut: qgis_process gave no answer in time (a busy computer), which is not the same as the plugin missing. */
export type CheckRow = { role: string; algorithm: string; found: boolean; timedOut?: boolean };

export type JobStatus = {
  busy: boolean;
  /** The running (or last) job, in words: "Check QGIS hand-off", "Run the flood model", … */
  label: string | null;
  /** The desk record the running job was started for; null when it is not known (a job taken up again after a reload
   * that did not say). */
  damId: string | null;
  last: { label: string; ok: boolean; cancelled: boolean; partial: boolean; at: string } | null;
  check: { ok: boolean; found: number; total: number; missing: string[]; slow?: string[]; at: string } | null;
  /** No desk server answered (a page opened without bin/damit-desk). */
  noServer: boolean;
};

export const useJobStatus = create<JobStatus>(() => ({ busy: false, label: null, damId: null, last: null, check: null, noServer: false }));

export const JOB_LABEL: Record<string, string> = {
  "/api/check": "Check QGIS hand-off",
  "/api/layers": "Get layers",
  "/api/folder": "Write the dam folder",
  "/api/screen": "Write folder and run screening",
  "/api/model": "Run the flood model",
  "/api/storm": "Run the design storm",
  "/api/river": "Run the river flood",
  "/api/classify": "Classify",
  "/api/data": "Download layers",
  "/api/pmp": "Atlas 14 point",
  "/api/finder": "Find fills",
  "/api/review": "Save review and re-run Classify",
  "/api/engines/install_lisflood": "Install LISFLOOD-FP",
  "/api/engines/locate_lisflood": "Locate LISFLOOD-FP",
  "/api/engines/install_anuga": "Install ANUGA",
  "/api/engines/locate_anuga": "Locate ANUGA",
  "/api/dem/download": "Download DEM",
  "/api/rerun_from": "Re-run the screening from a step",
};

export function jobStarted(path: string, damId: string | null = null): void {
  useJobStatus.setState({ busy: true, label: JOB_LABEL[path] ?? path, damId, noServer: false });
}

/**
 * Why "Apply to this record" with another dam must wait (NdDamPicker / NidDamPicker), or null. A job that is still
 * running saves its screening or Classify result on the record it was started for when it ends: on a record filled
 * with another dam meanwhile that would be the first dam's result on the new dam, which the refill has just cleared
 * (refill.ts otherDamReset). Another record is not held; a job whose record is not known holds every record.
 */
export function refillWait(s: Pick<JobStatus, "busy" | "label" | "damId">, damId: string): string | null {
  if (!s.busy || (s.damId != null && s.damId !== damId)) return null;
  return `${s.label ?? "A plugin job"} is still running${s.damId != null ? " for this record" : ""}. Wait for it to end, or cancel it, before filling the record with another dam: what it saves would be the first dam's.`;
}

/** A finished job, from the server's job record (GET /api/job). */
export function jobFinished(
  path: string,
  found: { ok?: boolean; cancelled?: boolean; partial?: boolean; check?: CheckRow[] } | null,
  now = new Date(),
): void {
  const label = JOB_LABEL[path] ?? path;
  const at = now.toISOString();
  const patch: Partial<JobStatus> = {
    busy: false,
    label,
    last: { label, ok: Boolean(found?.ok), cancelled: Boolean(found?.cancelled), partial: Boolean(found?.partial), at },
  };
  if (path === "/api/check" && found && !found.cancelled) patch.check = checkSummary(found.check ?? [], Boolean(found.ok), at);
  useJobStatus.setState(patch);
}

export function jobNoServer(): void {
  useJobStatus.setState({ busy: false, noServer: true });
}

export function checkSummary(rows: CheckRow[], ok: boolean, at: string): NonNullable<JobStatus["check"]> {
  return {
    ok: ok && rows.length > 0 && rows.every((r) => r.found),
    found: rows.filter((r) => r.found).length,
    total: rows.length,
    missing: rows.filter((r) => !r.found && !r.timedOut).map((r) => r.algorithm),
    slow: rows.filter((r) => !r.found && r.timedOut).map((r) => r.algorithm),
    at,
  };
}

/** The check's outcome in words when it is not ready: what is missing, and what QGIS was too slow to answer for. */
export function checkProblem(c: NonNullable<JobStatus["check"]>): string {
  if (c.total === 0) return "qgis_process not found — install QGIS and the DamIT plugins.";
  const parts = [];
  if (c.missing.length) parts.push(`${c.missing.length} plugin(s) not found: ${c.missing.join(", ")}.`);
  if (c.slow?.length) parts.push(`QGIS did not answer in time for ${c.slow.join(", ")} (a busy computer?); check again.`);
  return parts.join(" ");
}

/** The status bar's engine line. */
export function engineText(s: Pick<JobStatus, "check" | "noServer">, server: boolean): { text: string; tone: "ok" | "warn" | "muted" } {
  if (!server || s.noServer) return { text: "Not connected to QGIS — open DamIT Desk from its icon to run models", tone: "warn" };
  if (!s.check) return { text: "QGIS hand-off: not checked yet", tone: "muted" };
  if (s.check.ok) return { text: `QGIS hand-off ✓ ${s.check.found}/${s.check.total} algorithms`, tone: "ok" };
  if (s.check.total === 0) return { text: "QGIS hand-off: qgis_process not found", tone: "warn" };
  if (!s.check.missing.length && s.check.slow?.length) return { text: `QGIS hand-off: no answer in time (${s.check.slow.join(", ")})`, tone: "warn" };
  return { text: `QGIS hand-off: ${s.check.missing.length} missing (${s.check.missing.join(", ")})`, tone: "warn" };
}

/** The status bar's run line. */
export function runText(s: Pick<JobStatus, "busy" | "label" | "last">): string {
  if (s.busy) return `Running: ${s.label ?? "a plugin job"}…`;
  if (!s.last) return "Idle";
  const end = s.last.cancelled ? "cancelled" : s.last.partial ? "partial result" : s.last.ok ? "done" : "stopped";
  return `Idle · last: ${s.last.label} ${end}`;
}

type Starter = (path: string) => void;
let starter: Starter | null = null;
let pending: string | null = null;

/** The plugin panel registers how to start a job; a job asked for before it was on screen starts now. */
export function setJobStarter(f: Starter): () => void {
  starter = f;
  if (pending) {
    const p = pending;
    pending = null;
    f(p);
  }
  return () => {
    if (starter === f) starter = null;
  };
}

/** Start a plugin job through the panel (now, or once the panel mounts). */
export function requestJob(path: string): void {
  if (starter) starter(path);
  else pending = path;
}

/** For tests. */
export function resetJobStarter(): void {
  starter = null;
  pending = null;
}
