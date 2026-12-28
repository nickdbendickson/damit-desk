/**
 * The run panel's jobs across dam switches and reloads (field test 2026-12-01): the server's job list
 * (GET /api/jobs), which running job to reattach to after a reload, the request path of a job kind, and which typed
 * raster paths belong to a dam's own folder. Pure functions; desk.tsx does the fetching.
 */
import { isPlaceholderNid } from "./nid-dams.ts";
import type { ReadyRow, RunFields } from "./run-setup.ts";
import type { DamRecord } from "./types.ts";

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
  storm: "/api/storm",
  river: "/api/river",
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

/**
 * The names this dam's own folder under <work>/dams can have: the record's id, and the id in its NID box or from its
 * NID pick (the desk server files a dam under its NID ID, in the North Dakota profile a DWR id, else the record's own
 * id: handoff.py dam_folder_name). Never the "NEW" placeholder: <work>/dams/NEW is where an older desk put every dam
 * added by hand, so a file in it may be another dam's and is asked about like any other foreign path.
 */
export function damFolderKeys(dam: Pick<DamRecord, "id" | "nid" | "nidId">): string[] {
  const boxed = [dam.nid ?? "", dam.nidId ?? ""].filter((k) => k.trim() && !isPlaceholderNid(k));
  return [...new Set([dam.id, ...boxed])];
}

/**
 * The key a dam's run times are kept under on this computer (GET /api/estimate `dam`): what is in its NID box
 * (trimmed), else the record's own id, as the desk server keeps them (jobtimes.py dam_key). Never the "NEW"
 * placeholder, which every dam added by hand on an older desk shares: under it a second new dam's estimate read "this
 * dam's last run here" for the first dam's run. A box that holds only spaces is blank, for the same reason.
 *
 * Both sides take the same blanks off the ends of the box (keyBlank), or the page asks under one key and the server
 * keeps the run under another, and the estimate never reads "this dam's last run here".
 */
export function runTimeKey(dam: Pick<DamRecord, "id" | "nid">): string {
  const box = String(dam.nid || "");
  let a = 0;
  let b = box.length;
  while (a < b && keyBlank(box[a])) a++;
  while (b > a && keyBlank(box[b - 1])) b--;
  const nid = box.slice(a, b);
  return (nid && !isPlaceholderNid(nid) ? nid : "") || dam.id;
}

/**
 * A blank at an end of the NID box, to the page and to the desk server alike: what trim() takes off, and U+001C to
 * U+001F and U+0085, which only Python's str.strip() does. jobtimes.py adds the byte order mark (U+FEFF), which only
 * trim() does. One character at a time, so no control character has to be written into a pattern.
 */
const keyBlank = (c: string) => c.trim() === "" || (c >= "\u001c" && c <= "\u001f") || c === "\u0085";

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

/** The words for each raster field. */
export const RASTER_LABEL: Record<RasterKey, string> = {
  depth: "Depth raster",
  velocity: "Velocity raster",
  dv: "Depth × velocity raster",
  wse: "WSE raster",
  nonbreach: "Non-breach depth raster",
  arrival: "Arrival raster",
};

/** Where a typed path comes from, in words: the dam folder name of <work>/dams/<name>/..., else the file's folder. */
export function rasterOrigin(path: string): string {
  const segs = parts(path);
  for (let i = 0; i + 2 < segs.length; i++) if (segs[i].toLowerCase() === "dams") return segs[i + 1];
  const dir = path.replace(/[\\/][^\\/]*$/, "");
  return dir && dir !== path ? dir : path;
}

export type ForeignRaster = { key: RasterKey; path: string; folder: string };

/** The typed raster paths outside this dam's own folder, with where they come from (the paths staleRasterPaths used to
 * clear when the dam changed; now the desk asks Keep / Clear instead). */
export function foreignRasters(fields: Pick<RunFields, RasterKey>, damKeys: string[]): ForeignRaster[] {
  const out: ForeignRaster[] = [];
  for (const k of RASTER_KEYS) {
    const v = (fields[k] ?? "").trim();
    if (v && !insideDamFolder(v, damKeys)) out.push({ key: k, path: v, folder: rasterOrigin(v) });
  }
  return out;
}

/** Paths flagged when the dam changed, per field. */
export type FlaggedRasters = Partial<Record<RasterKey, string>>;

export function flagOf(list: ForeignRaster[]): FlaggedRasters {
  const out: FlaggedRasters = {};
  for (const f of list) out[f.key] = f.path;
  return out;
}

/**
 * A record filled with another dam ("Apply to this record"): the typed raster paths that go with the first dam. Every
 * one outside the new dam's own folder, <work>/dams/<its NID ID>; the record's own id is not its folder here, since
 * what was filed under it was the first dam's. The picker clears them (run-store.ts clearRefillRasters).
 */
export function refillRasters(fields: Pick<RunFields, RasterKey>, nid: string | undefined): FlaggedRasters {
  const key = (nid ?? "").trim();
  return flagOf(foreignRasters(fields, key && !isPlaceholderNid(key) ? [key] : []));
}

/**
 * The confirm dialog's entries for "Apply to this record": the picker's own (prefillPatch `replaced`), and
 * "rasterPaths" (refill.ts REFILL_LABEL) when the fill is another dam and the run panel holds raster paths typed for
 * the first one. `fields` is the record's run-panel fields, absent when it has none.
 */
export function refillListed(replaced: string[], otherDam: boolean, fields: Pick<RunFields, RasterKey> | undefined, nid: string | undefined): string[] {
  return otherDam && fields && Object.keys(refillRasters(fields, nid)).length ? [...replaced, "rasterPaths"] : replaced;
}

/** The flagged paths not answered yet: still in their field as they were flagged (a path typed again or changed since
 * is the user's answer). */
export function unansweredRasters(fields: Pick<RunFields, RasterKey>, flagged: FlaggedRasters | undefined): ForeignRaster[] {
  const out: ForeignRaster[] = [];
  for (const k of RASTER_KEYS) {
    const want = flagged?.[k];
    if (want && (fields[k] ?? "").trim() === want) out.push({ key: k, path: want, folder: rasterOrigin(want) });
  }
  return out;
}

/** The patch that clears the unanswered paths (Clear, and what Run does when nobody answered). */
export function clearPatch(list: ForeignRaster[]): Partial<Pick<RunFields, RasterKey>> {
  const out: Partial<Pick<RunFields, RasterKey>> = {};
  for (const f of list) out[f.key] = "";
  return out;
}

/** One line for an unanswered path: "Depth raster is from another dam (ND00200)". */
export function foreignText(f: ForeignRaster): string {
  return `${RASTER_LABEL[f.key]} is from another dam (${f.folder})`;
}

/** The Run checklist's row for unanswered paths (amber: Run clears them unless kept), or null when there are none. */
export function rastersRow(list: ForeignRaster[]): ReadyRow | null {
  if (!list.length) return null;
  return {
    key: "rasters",
    label: "Rasters",
    tone: "amber",
    text: `${foreignText(list[0])}: Keep or Clear. Run clears ${list.length === 1 ? "it" : "them"} if not answered.`,
    lines: list.slice(1).map((f) => ({ tone: "amber", text: foreignText(f) })),
    fixes: [
      { label: "Keep", action: { kind: "keep-rasters" } },
      { label: "Clear", action: { kind: "clear-rasters" } },
    ],
  };
}
