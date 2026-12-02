/**
 * The run panel's jobs across dam switches and reloads (field test 2026-12-01): the server's job list
 * (GET /api/jobs), which running job to reattach to after a reload, the request path of a job kind, and which typed
 * raster paths belong to a dam's own folder. Pure functions; desk.tsx does the fetching.
 */
import type { RunFields } from "./run-setup.ts";

export type JobState = "running" | "ok" | "failed" | "cancelled" | "partial";

/** One job as GET /api/jobs lists it (desktop/damit_desktop/__main__.py jobs_list). */
export type JobSummary = {
  id: string;
  kind: string;
  damId: string;
  damName: string;
  /** Seconds since the epoch, or null. */
  startedAt: number | null;
  state: JobState;
  step: string;
};

/** Job kind (server) → the POST path that starts it (the page's JobPath). */
export const KIND_PATH: Record<string, string> = {
  screen: "/api/screen",
  rerun_from: "/api/rerun_from",
  model: "/api/model",
  folder: "/api/folder",
  layers: "/api/layers",
  classify: "/api/classify",
  review: "/api/review",
  data: "/api/data",
  pmp: "/api/pmp",
  finder: "/api/finder",
  check: "/api/check",
  download_dem: "/api/dem/download",
  locate_lisflood: "/api/engines/locate_lisflood",
  install_lisflood: "/api/engines/install_lisflood",
  locate_anuga: "/api/engines/locate_anuga",
  install_anuga: "/api/engines/install_anuga",
};

const STATES: JobState[] = ["running", "ok", "failed", "cancelled", "partial"];
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");

/** The server's {jobs: [...]}, checked; unknown kinds and malformed rows are dropped. */
export function parseJobs(raw: unknown): JobSummary[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { jobs?: unknown }).jobs) ? (raw as { jobs: unknown[] }).jobs : [];
  const out: JobSummary[] = [];
  for (const j of list) {
    if (!j || typeof j !== "object") continue;
    const r = j as Record<string, unknown>;
    const id = str(r.id, 40);
    const kind = str(r.kind, 40);
    if (!id || !(kind in KIND_PATH)) continue;
    const state = STATES.includes(r.state as JobState) ? (r.state as JobState) : "failed";
    out.push({
      id,
      kind,
      damId: str(r.damId),
      damName: str(r.damName),
      startedAt: typeof r.startedAt === "number" && Number.isFinite(r.startedAt) ? r.startedAt : null,
      state,
      step: str(r.step),
    });
  }
  return out;
}

/** The job a reloaded page reattaches to: the newest running dam job (a QGIS / CLI run), else the newest running
 * side job (engine install / locate; Download DEM keeps its own dialog), else null. */
export function reattachJob(jobs: JobSummary[]): JobSummary | null {
  const running = jobs.filter((j) => j.state === "running" && j.kind !== "download_dem").sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
  const side = (k: string) => k.startsWith("install_") || k.startsWith("locate_");
  return running.find((j) => !side(j.kind)) ?? running[0] ?? null;
}

/** The name the desk server gives a dam folder (handoff.safe_name): non-word characters except "-" and " " → "_". */
export function damFolderName(id: string): string {
  return id.replace(/[^\w\- ]+/g, "_").trim() || "dam";
}

const parts = (p: string) => p.replace(/\\/g, "/").split("/").filter(Boolean);

/** True when `path` is inside <work>/dams/<one of the dam's folder names>/ (case-insensitive, either slash). */
export function insideDamFolder(path: string, damKeys: string[]): boolean {
  const segs = parts(path).map((s) => s.toLowerCase());
  const names = new Set(damKeys.filter(Boolean).map((k) => damFolderName(k).toLowerCase()));
  for (let i = 0; i + 2 < segs.length; i++) if (segs[i] === "dams" && names.has(segs[i + 1])) return true;
  return false;
}

/** The typed raster paths the run panel keeps per dam (Advanced: use my own model output for Classify). */
export const RASTER_KEYS = ["depth", "velocity", "dv", "wse", "nonbreach", "arrival"] as const;
export type RasterKey = (typeof RASTER_KEYS)[number];

/**
 * When the active dam changes: the raster paths in that dam's fields that are not inside its own dam folder, as a
 * patch that blanks them (empty when there is nothing to clear). A path typed for another dam must never be sent to
 * Classify for this one.
 */
export function staleRasterPaths(fields: Pick<RunFields, RasterKey>, damKeys: string[]): Partial<Pick<RunFields, RasterKey>> {
  const out: Partial<Pick<RunFields, RasterKey>> = {};
  for (const k of RASTER_KEYS) {
    const v = (fields[k] ?? "").trim();
    if (v && !insideDamFolder(v, damKeys)) out[k] = "";
  }
  return out;
}
