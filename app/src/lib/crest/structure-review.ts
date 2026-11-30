/**
 * Structure Review (North Dakota profile): the wet structures a DamSafety Hazard classify run found that need an
 * engineer's look, the decisions made on them in the desk, and the before / after of Save and re-run. Pure; the
 * component (StructureReview.tsx) fetches, draws and sends. The desk server reads the list from
 * Habitable_Structures.gpkg and writes the decisions through Hazard's own review code into
 * outputs/Structure_Review_Decisions.csv, the file QGIS's Review tab uses (structure_review.py).
 */
import { create } from "zustand";
import type { HazardResult } from "./types.ts";

export type Habitable = "yes" | "no" | "";
/** house = house on foundation, mobile = mobile home, other = not a dwelling (people work or gather there). */
export type Kind = "house" | "mobile" | "other" | "";

export type SavedDecision = {
  habitable: Habitable;
  kind: Kind;
  persons: number | null;
  note: string;
  reviewer: string;
  date: string;
};

export type ReviewRow = {
  id: number;
  name: string;
  /** 1 unverified in a high-danger or judgment zone, 2 habitable by the existing rule only, 3 other unverified, 4 reviewed. */
  group: 1 | 2 | 3 | 4;
  groupText: string;
  habitable: string;
  acerType: string;
  zone: string;
  dangerZone: string;
  outcome: string;
  occupancy: string;
  sources: string[];
  is911: boolean;
  persons: number | null;
  depthFt: number | null;
  velFps: number | null;
  reviewed: string;
  notes: string;
  at: [number, number] | null;
  bbox: [number, number, number, number] | null;
  decision: SavedDecision | null;
};

export type RunCounts = {
  wet: number;
  habitable: number;
  unverified: number;
  notHabitable: number;
  reviewed: number;
  high: number;
  judgment: number;
  persons: number;
};

export type RunSummary = { nd: string | null; tm11: string | null; lij: number | null; time: string | null; counts: RunCounts };

export type ReviewList = {
  gpkg: string;
  outputs: string;
  decisionsFile: string;
  decisionsSaved: number;
  decisionsProblem: string | null;
  wet: number;
  unverified: number;
  rows: ReviewRow[];
  reviewer: string;
  summary: RunSummary;
};

export type ReviewOutcome = {
  before: RunSummary;
  after: RunSummary;
  written: number;
  cleared: number;
  skipped: string[];
  file: string;
  reclassified: boolean;
  at: string;
};

/** A decision being made in the desk (not saved yet). clear = remove the saved decision. */
export type Draft = { habitable: Habitable; kind: Kind; persons: number | null; note: string; clear?: boolean };

export const KIND_LABEL: Record<Exclude<Kind, "">, string> = { house: "House", mobile: "Mobile home", other: "Not a dwelling" };

/** The review needs Hazard's structures layer (ndhazard:classify); damit:classify (US profile) keeps its own file. */
export function reviewable(hr: HazardResult | null | undefined): boolean {
  const g = hr?.gpkg ?? "";
  return /[\\/]Habitable_Structures\.gpkg$/i.test(g) || (hr?.source ?? "").startsWith("ndhazard:");
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const pair = (v: unknown) => (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === "number" && Number.isFinite(x)) ? (v as [number, number]) : null);
const box = (v: unknown) =>
  Array.isArray(v) && v.length === 4 && v.every((x) => typeof x === "number" && Number.isFinite(x)) ? (v as [number, number, number, number]) : null;

function parseCounts(v: unknown): RunCounts {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const n = (k: string) => num(o[k]) ?? 0;
  return {
    wet: n("wet"),
    habitable: n("habitable"),
    unverified: n("unverified"),
    notHabitable: n("notHabitable"),
    reviewed: n("reviewed"),
    high: n("high"),
    judgment: n("judgment"),
    persons: n("persons"),
  };
}

export function parseSummary(v: unknown): RunSummary {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return { nd: str(o.nd) || null, tm11: str(o.tm11) || null, lij: num(o.lij), time: str(o.time) || null, counts: parseCounts(o.counts) };
}

function parseSaved(v: unknown): SavedDecision | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const hab = str(o.habitable);
  const kind = str(o.kind);
  return {
    habitable: hab === "yes" || hab === "no" ? hab : "",
    kind: kind === "house" || kind === "mobile" || kind === "other" ? kind : "",
    persons: num(o.persons),
    note: str(o.note),
    reviewer: str(o.reviewer),
    date: str(o.date),
  };
}

/** A checked list from the server's JSON (GET /api/review/structures), or null. */
export function parseReviewList(raw: unknown): ReviewList | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.rows)) return null;
  const rows: ReviewRow[] = [];
  for (const r of o.rows as unknown[]) {
    if (!r || typeof r !== "object") continue;
    const x = r as Record<string, unknown>;
    const id = num(x.id);
    const g = num(x.group);
    if (id == null || !Number.isInteger(id) || g == null || ![1, 2, 3, 4].includes(g)) continue;
    rows.push({
      id,
      name: str(x.name) || `Structure ${id}`,
      group: g as ReviewRow["group"],
      groupText: str(x.groupText),
      habitable: str(x.habitable),
      acerType: str(x.acerType),
      zone: str(x.zone),
      dangerZone: str(x.dangerZone),
      outcome: str(x.outcome),
      occupancy: str(x.occupancy),
      sources: Array.isArray(x.sources) ? (x.sources as unknown[]).filter((s): s is string => typeof s === "string") : [],
      is911: x.is911 === true,
      persons: num(x.persons),
      depthFt: num(x.depthFt),
      velFps: num(x.velFps),
      reviewed: str(x.reviewed),
      notes: str(x.notes),
      at: pair(x.at),
      bbox: box(x.bbox),
      decision: parseSaved(x.decision),
    });
  }
  return {
    gpkg: str(o.gpkg),
    outputs: str(o.outputs),
    decisionsFile: str(o.decisionsFile),
    decisionsSaved: num(o.decisionsSaved) ?? 0,
    decisionsProblem: str(o.decisionsProblem) || null,
    wet: num(o.wet) ?? 0,
    unverified: num(o.unverified) ?? 0,
    rows,
    reviewer: str(o.reviewer),
    summary: parseSummary(o.summary),
  };
}

export function parseOutcome(v: unknown): ReviewOutcome | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!o.before || !o.after) return null;
  return {
    before: parseSummary(o.before),
    after: parseSummary(o.after),
    written: num(o.written) ?? 0,
    cleared: num(o.cleared) ?? 0,
    skipped: Array.isArray(o.skipped) ? (o.skipped as unknown[]).map(String) : [],
    file: str(o.file),
    reclassified: o.reclassified === true,
    at: str(o.at),
  };
}

/** A draft that says something to save: a yes with a type, a no, or a clear. */
export function draftComplete(d: Draft | undefined): boolean {
  if (!d) return false;
  if (d.clear) return true;
  return d.habitable === "no" || (d.habitable === "yes" && d.kind !== "");
}

/** The draft a row starts from: its saved decision, else blank. */
export function startDraft(row: ReviewRow): Draft {
  const s = row.decision;
  return s ? { habitable: s.habitable, kind: s.habitable === "yes" ? s.kind : "", persons: s.persons, note: s.note } : { habitable: "", kind: "", persons: null, note: "" };
}

/** True when the draft differs from what is saved for the row (only these are sent). */
export function draftChanged(row: ReviewRow, d: Draft | undefined): boolean {
  if (!d) return false;
  if (d.clear) return row.decision != null;
  const s = startDraft(row);
  return s.habitable !== d.habitable || s.kind !== d.kind || s.persons !== d.persons || s.note.trim() !== d.note.trim();
}

/** Apply one change to a draft: a yes keeps (or defaults) the type; a no drops type and persons. */
export function setHabitable(d: Draft, hab: Habitable): Draft {
  if (hab === "no") return { ...d, habitable: "no", kind: "", persons: null, clear: false };
  return { ...d, habitable: hab, kind: hab === "yes" ? d.kind || "house" : d.kind, clear: false };
}

export function setKind(d: Draft, kind: Kind): Draft {
  return { ...d, habitable: kind ? "yes" : d.habitable, kind, clear: false };
}

/** Persons typed: blank = Hazard's rule (persons per dwelling); otherwise a whole number 0-9999, else unchanged. */
export function parsePersons(text: string): number | null | undefined {
  const t = text.trim();
  if (!t) return null;
  if (!/^\d{1,4}$/.test(t)) return undefined;
  return Number(t);
}

/** The body Save and re-run sends: the changed, complete drafts. */
export function decisionsToSend(rows: ReviewRow[], drafts: Record<number, Draft>) {
  const out: { id: number; at: [number, number]; habitable?: Habitable; kind?: Kind; persons?: number | null; note?: string; clear?: true }[] = [];
  for (const r of rows) {
    const d = drafts[r.id];
    if (!r.at || !draftComplete(d) || !draftChanged(r, d)) continue;
    if (d!.clear) out.push({ id: r.id, at: r.at, clear: true });
    else out.push({ id: r.id, at: r.at, habitable: d!.habitable, kind: d!.habitable === "yes" ? d!.kind : "", persons: d!.habitable === "yes" ? d!.persons : null, note: d!.note.trim() });
  }
  return out;
}

/** The next row after `i` with no saved decision and no complete draft (wraps), or -1. */
export function nextOpen(rows: ReviewRow[], drafts: Record<number, Draft>, i: number): number {
  for (let k = 1; k <= rows.length; k++) {
    const j = (i + k) % rows.length;
    if (!rows[j].decision && !draftComplete(drafts[rows[j].id])) return j;
  }
  return -1;
}

export type KeyAction =
  | { kind: "move"; by: 1 | -1 }
  | { kind: "next-open" }
  | { kind: "habitable"; value: Habitable }
  | { kind: "type"; value: Exclude<Kind, ""> }
  | { kind: "focus"; field: "persons" | "note" }
  | { kind: "undo" }
  | { kind: "remove" }
  | { kind: "save" }
  | { kind: "help" };

/** The keyboard shortcuts, for the help line. */
export const SHORTCUTS: [string, string][] = [
  ["J / ↓", "next"],
  ["K / ↑", "previous"],
  ["Enter", "next not decided"],
  ["Y", "habitable"],
  ["N", "not habitable"],
  ["H", "house"],
  ["M", "mobile home"],
  ["D", "not a dwelling"],
  ["P", "persons"],
  ["E", "note"],
  ["U", "undo my change"],
  ["X", "remove the saved decision"],
  ["Ctrl/⌘ S", "save and re-run"],
  ["?", "show keys"],
];

/** The action for a key press on the review list (not in a text field), or null. */
export function keyAction(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }): KeyAction | null {
  const k = e.key;
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "s") return { kind: "save" };
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  switch (k) {
    case "ArrowDown":
    case "j":
    case "J":
      return { kind: "move", by: 1 };
    case "ArrowUp":
    case "k":
    case "K":
      return { kind: "move", by: -1 };
    case "Enter":
      return { kind: "next-open" };
    case "y":
    case "Y":
      return { kind: "habitable", value: "yes" };
    case "n":
    case "N":
      return { kind: "habitable", value: "no" };
    case "h":
    case "H":
      return { kind: "type", value: "house" };
    case "m":
    case "M":
      return { kind: "type", value: "mobile" };
    case "d":
    case "D":
      return { kind: "type", value: "other" };
    case "p":
    case "P":
      return { kind: "focus", field: "persons" };
    case "e":
    case "E":
      return { kind: "focus", field: "note" };
    case "u":
    case "U":
      return { kind: "undo" };
    case "x":
    case "X":
      return { kind: "remove" };
    case "?":
      return { kind: "help" };
    default:
      return null;
  }
}

/** A saved or drafted decision in a few words, for the list. */
export function decisionText(d: Pick<Draft, "habitable" | "kind" | "persons" | "clear"> | null | undefined): string {
  if (!d) return "";
  if (d.clear) return "remove decision";
  if (d.habitable === "no") return "not habitable";
  if (d.habitable === "yes") {
    const kind = d.kind ? KIND_LABEL[d.kind].toLowerCase() : "type?";
    return `habitable, ${kind}${d.persons != null ? `, ${d.persons} persons` : ""}`;
  }
  return "";
}

/** Before / after rows for Save and re-run: [label, before, after, changed]. */
export function compareRows(o: Pick<ReviewOutcome, "before" | "after">): [string, string, string, boolean][] {
  const b = o.before;
  const a = o.after;
  const t = (v: string | null) => v ?? "—";
  const f = (v: number | null) => (v == null ? "—" : v.toFixed(1));
  const rows: [string, string, string][] = [
    ["ND class", t(b.nd), t(a.nd)],
    ["ACER TM 11 class", t(b.tm11), t(a.tm11)],
    ["Lives in jeopardy (LIJ)", f(b.lij), f(a.lij)],
    ["Wet structures", String(b.counts.wet), String(a.counts.wet)],
    ["Habitable", String(b.counts.habitable), String(a.counts.habitable)],
    ["Unverified", String(b.counts.unverified), String(a.counts.unverified)],
    ["Reviewed", String(b.counts.reviewed), String(a.counts.reviewed)],
    ["Habitable in the high-danger zone", String(b.counts.high), String(a.counts.high)],
    ["Habitable in the judgment zone", String(b.counts.judgment), String(a.counts.judgment)],
    ["Persons in wet habitable structures", String(b.counts.persons), String(a.counts.persons)],
  ];
  return rows.map(([l, x, y]) => [l, x, y, x !== y]);
}

/** Where the desk keeps a review's unsaved choices in this browser (one structures layer each). */
export const draftKey = (gpkg: string) => `damit-desk.review-drafts:${gpkg}`;

/** Forget the unsaved choices of a layer once they are saved. */
export function clearReviewDrafts(gpkg: string): void {
  try {
    globalThis.localStorage?.removeItem(draftKey(gpkg));
  } catch {
    /* blocked storage: nothing was kept */
  }
}

/** The latest Save and re-run, kept with the dam and structures layer it was for. */
export const useReviewOutcome = create<{ outcome: (ReviewOutcome & { damId: string }) | null; set: (o: (ReviewOutcome & { damId: string }) | null) => void }>((set) => ({
  outcome: null,
  set: (outcome) => set({ outcome }),
}));

/** What Save and re-run hands the plugin panel's job starter (the panel holds the work folder and rasters). */
let pending: { damId: string; gpkg: string; reviewer: string; decisions: ReturnType<typeof decisionsToSend> } | null = null;

export function setPendingReview(p: typeof pending): void {
  pending = p;
}

/** The pending review for this dam, taken once. */
export function takePendingReview(damId: string): Omit<NonNullable<typeof pending>, "damId"> | null {
  if (!pending || pending.damId !== damId) return null;
  const { damId: _d, ...rest } = pending;
  pending = null;
  return rest;
}
