/**
 * Structure Review: the wet structures a classify run found that need an engineer's look, the decisions made on them in
 * the desk, and the before / after of Save and re-run. Pure; the component (StructureReview.tsx) fetches, draws and
 * sends.
 * - North Dakota profile: the desk server reads Habitable_Structures.gpkg and writes the decisions through DamSafety
 *   Hazard's own review code into outputs/Structure_Review_Decisions.csv, the file QGIS's Review tab uses
 *   (structure_review.py).
 * - DamIT profile (US): damit_hazard_receptors.gpkg, and DamIT Hazard's habitable_review.sign_off writes
 *   habitable_review.json in the dam folder (structure_review_us.py): habitable yes / no with an occupancy, no type or
 *   persons.
 */
import { create } from "zustand";
import type { HazardResult } from "./types.ts";

/** unsure: the engineer looked and could not tell (ND: saved as Hazard's category "Unverified"). */
export type Habitable = "yes" | "no" | "unsure" | "";
/** house = house on foundation, mobile = mobile home, other = not a dwelling (people work or gather there). */
export type Kind = "house" | "mobile" | "other" | "";

export type Profile = "nd" | "us";

/** DamIT Hazard's occupancies (habitable_review.OCCUPANCY_LIVED, then OCCUPANCY_NOT: those make a structure not habitable). */
export const OCCUPANCY_LIVED = ["overnight", "regular", "daytime", "regular_daytime"] as const;
export const OCCUPANCY_NOT = ["occasional", "unoccupied", "vacant"] as const;
export const OCCUPANCIES: readonly string[] = [...OCCUPANCY_LIVED, ...OCCUPANCY_NOT];

export type SavedDecision = {
  habitable: Habitable;
  kind: Kind;
  persons: number | null;
  note: string;
  reviewer: string;
  date: string;
  /** ND: when the desk saved it ("YYYY-MM-DD HH:MM", its Saved_At column); "" or absent when saved in QGIS. */
  time?: string;
  /** US: DamIT Hazard's occupancy ("" = not recorded). */
  occupancy: string;
  /** ND: where it was saved: "desk" (the desk's Saved_By column) or "qgis" (QGIS's Review tab); null when unknown (US). */
  savedBy: "desk" | "qgis" | null;
};

/** A saved decision no structure of the latest classify result is at. expected: a not-habitable one, which Hazard leaves
 * out of its structures layer (ND). */
export type Orphan = { key: string; at: [number, number] | null; structId: string; decision: SavedDecision; expected: boolean; sources: string[] };

export type ReviewRow = {
  /** ND: Hazard's Struct_ID; US: DamIT Hazard's struct_key (else the receptor id). */
  id: number | string;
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
  /** Hazard's own reasons to look (codes; ReviewList.reasonText has the words). */
  reasons: string[];
  at: [number, number] | null;
  bbox: [number, number, number, number] | null;
  /** The footprint (or the point's buffer circle) as [lon, lat] points, for the review map; [] when not known. */
  shape: [number, number][];
  /** The 911 address point's date (ND GIS Hub DateUpdate, YYYY-MM-DD); "" for a structure without one. */
  date911: string;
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
  /** Hazard's other layers (ND): overtopped road stretches (all, ND High, ND Medium), inundated rail stretches (all,
   * High), flooded bridges / culverts / crossings and flooded dams in series. */
  roads: number;
  roadsHigh: number;
  roadsMedium: number;
  rail: number;
  railHigh: number;
  crossings: number;
  damsInSeries: number;
};

/** rule: the habitability rule the run applied ("legacy" or "reviewed", from Hazard's summary), null when unknown. */
export type RunSummary = { nd: string | null; tm11: string | null; lij: number | null; time: string | null; counts: RunCounts; rule: string | null };

export type ReviewList = {
  profile: Profile;
  reasonText: Record<string, string>;
  groupText: Record<string, string>;
  orphans: Orphan[];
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
  /** Rail / bridge / dam-in-series decisions written (judgment_review.py). */
  judgmentWritten: number;
  /** The habitability rule this re-run used ("reviewed" / "legacy"), null when it was not set. */
  rule: string | null;
};

/** A decision being made in the desk (not saved yet). clear = remove the saved decision. occupancy: US only. */
export type Draft = { habitable: Habitable; kind: Kind; persons: number | null; note: string; occupancy?: string; clear?: boolean };

export const KIND_LABEL: Record<Exclude<Kind, "">, string> = { house: "House", mobile: "Mobile home", other: "Not a dwelling" };

/** The review reads Hazard's structures layer: ndhazard:classify's Habitable_Structures.gpkg or damit:classify's
 * damit_hazard_receptors.gpkg. */
export function reviewable(hr: HazardResult | null | undefined): boolean {
  const g = hr?.gpkg ?? "";
  return /[\\/](Habitable_Structures|damit_hazard_receptors)\.gpkg$/i.test(g);
}

/** The review's profile from the GeoPackage name. */
export const profileOf = (gpkg: string): Profile => (/damit_hazard_receptors\.gpkg$/i.test(gpkg) ? "us" : "nd");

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
    roads: n("roads"),
    roadsHigh: n("roadsHigh"),
    roadsMedium: n("roadsMedium"),
    rail: n("rail"),
    railHigh: n("railHigh"),
    crossings: n("crossings"),
    damsInSeries: n("damsInSeries"),
  };
}

export function parseSummary(v: unknown): RunSummary {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return { nd: str(o.nd) || null, tm11: str(o.tm11) || null, lij: num(o.lij), time: str(o.time) || null, counts: parseCounts(o.counts), rule: o.rule === "legacy" || o.rule === "reviewed" ? o.rule : null };
}

function parseSaved(v: unknown): SavedDecision | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const hab = str(o.habitable);
  const kind = str(o.kind);
  return {
    habitable: hab === "yes" || hab === "no" || hab === "unsure" ? hab : "",
    kind: kind === "house" || kind === "mobile" || kind === "other" ? kind : "",
    persons: num(o.persons),
    note: str(o.note),
    reviewer: str(o.reviewer),
    date: str(o.date),
    time: str(o.time),
    occupancy: OCCUPANCIES.includes(str(o.occupancy)) ? str(o.occupancy) : "",
    savedBy: o.savedBy === "desk" || o.savedBy === "qgis" ? o.savedBy : null,
  };
}

const strings = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).filter((s): s is string => typeof s === "string") : []);
const textMap = (v: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (v && typeof v === "object") for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (typeof x === "string") out[k] = x;
  return out;
};

function parseOrphans(v: unknown): Orphan[] {
  if (!Array.isArray(v)) return [];
  const out: Orphan[] = [];
  for (const r of v as unknown[]) {
    if (!r || typeof r !== "object") continue;
    const x = r as Record<string, unknown>;
    const decision = parseSaved(x.decision);
    if (!str(x.key) || !decision) continue;
    out.push({ key: str(x.key), at: pair(x.at), structId: str(x.structId), decision, expected: x.expected === true, sources: strings(x.sources) });
  }
  return out;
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
    const id = typeof x.id === "string" && x.id.trim() ? x.id : num(x.id);
    const g = num(x.group);
    if (id == null || (typeof id === "number" && !Number.isInteger(id)) || g == null || ![1, 2, 3, 4].includes(g)) continue;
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
      sources: strings(x.sources),
      is911: x.is911 === true,
      persons: num(x.persons),
      depthFt: num(x.depthFt),
      velFps: num(x.velFps),
      reviewed: str(x.reviewed),
      notes: str(x.notes),
      reasons: strings(x.reasons),
      at: pair(x.at),
      bbox: box(x.bbox),
      shape: Array.isArray(x.shape) ? (x.shape as unknown[]).map(pair).filter((p): p is [number, number] => p != null) : [],
      date911: /^\d{4}-\d{2}-\d{2}$/.test(str(x.date911)) ? str(x.date911) : "",
      decision: parseSaved(x.decision),
    });
  }
  return {
    profile: o.profile === "us" ? "us" : "nd",
    reasonText: textMap(o.reasonText),
    groupText: textMap(o.groupText),
    orphans: parseOrphans(o.orphans),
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
    judgmentWritten: num(o.judgmentWritten) ?? 0,
    rule: o.rule === "legacy" || o.rule === "reviewed" ? o.rule : null,
  };
}

/** A draft that says something to save: a yes with a type (ND; US has no type), a no, or a clear. */
export function draftComplete(d: Draft | undefined, profile: Profile = "nd"): boolean {
  if (!d) return false;
  if (d.clear) return true;
  if (d.habitable === "unsure") return profile === "nd";
  return d.habitable === "no" || (d.habitable === "yes" && (profile === "us" || d.kind !== ""));
}

/** The draft a row starts from: its saved decision, else blank. */
export function startDraft(row: ReviewRow): Draft {
  const s = row.decision;
  return s
    ? { habitable: s.habitable, kind: s.habitable === "yes" ? s.kind : "", persons: s.persons, note: s.note, occupancy: s.occupancy }
    : { habitable: "", kind: "", persons: null, note: "", occupancy: "" };
}

/** True when the draft differs from what is saved for the row (only these are sent). */
export function draftChanged(row: ReviewRow, d: Draft | undefined): boolean {
  if (!d) return false;
  if (d.clear) return row.decision != null;
  const s = startDraft(row);
  return (
    s.habitable !== d.habitable ||
    s.kind !== d.kind ||
    s.persons !== d.persons ||
    s.note.trim() !== d.note.trim() ||
    (s.occupancy ?? "") !== (d.occupancy ?? "")
  );
}

/** Apply one change to a draft: a yes keeps (or defaults) the type; a no drops type and persons. US: no type, and an
 * occupancy that disagrees with the new answer is dropped (DamIT Hazard refuses a vacant habitable structure). */
export function setHabitable(d: Draft, hab: Habitable, profile: Profile = "nd"): Draft {
  if (profile === "us") {
    const occ = d.occupancy ?? "";
    const agrees = !occ || (hab === "yes") === (OCCUPANCY_LIVED as readonly string[]).includes(occ);
    return { ...d, habitable: hab, kind: "", persons: null, occupancy: agrees ? occ : "", clear: false };
  }
  if (hab === "no" || hab === "unsure") return { ...d, habitable: hab, kind: "", persons: null, clear: false };
  return { ...d, habitable: hab, kind: hab === "yes" ? d.kind || "house" : d.kind, clear: false };
}

/** US: an occupancy decides the answer (overnight ... regular_daytime = habitable; occasional, unoccupied, vacant = not). */
export function setOccupancy(d: Draft, occ: string): Draft {
  if (!occ) return { ...d, occupancy: "", clear: false };
  if (!OCCUPANCIES.includes(occ)) return d;
  return { ...d, occupancy: occ, habitable: (OCCUPANCY_LIVED as readonly string[]).includes(occ) ? "yes" : "no", kind: "", persons: null, clear: false };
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

export type Drafts = Record<string, Draft>;

export type SentDecision = {
  id: number | string | null;
  at?: [number, number];
  habitable?: Habitable;
  kind?: Kind;
  persons?: number | null;
  note?: string;
  occupancy?: string;
  clear?: true;
  orphan?: true;
};

/** The body Save and re-run sends: the changed, complete drafts, and the orphan decisions marked for removal (ND by
 * place, US by key). */
export function decisionsToSend(rows: ReviewRow[], drafts: Drafts, profile: Profile = "nd", orphans: Orphan[] = [], clearOrphans: string[] = []) {
  const out: SentDecision[] = [];
  for (const r of rows) {
    const d = drafts[String(r.id)];
    if (!draftComplete(d, profile) || !draftChanged(r, d)) continue;
    if (profile === "nd" && !r.at) continue;
    const at = profile === "nd" ? { at: r.at! } : {};
    if (d!.clear) out.push({ id: r.id, ...at, clear: true });
    else if (profile === "us") out.push({ id: r.id, habitable: d!.habitable, occupancy: d!.occupancy ?? "", note: d!.note.trim() });
    else out.push({ id: r.id, ...at, habitable: d!.habitable, kind: d!.habitable === "yes" ? d!.kind : "", persons: d!.habitable === "yes" ? d!.persons : null, note: d!.note.trim() });
  }
  for (const o of orphans) {
    if (!clearOrphans.includes(o.key)) continue;
    if (profile === "us") out.push({ id: o.key, clear: true });
    else if (o.at) out.push({ id: null, at: o.at, clear: true, orphan: true });
  }
  return out;
}

/** The next row after `i` with no saved decision and no complete draft (wraps), or -1. */
export function nextOpen(rows: ReviewRow[], drafts: Drafts, i: number, profile: Profile = "nd"): number {
  for (let k = 1; k <= rows.length; k++) {
    const j = (i + k) % rows.length;
    if (!rows[j].decision && !draftComplete(drafts[String(rows[j].id)], profile)) return j;
  }
  return -1;
}

export type SortBy = "worst" | "deepest" | "reasons";

/** The rows shown: those with the reason (all when ""), in the chosen order (the server's order is worst first). */
export function viewRows(rows: ReviewRow[], reason: string, sort: SortBy): ReviewRow[] {
  const out = reason ? rows.filter((r) => r.reasons.includes(reason)) : [...rows];
  if (sort === "deepest") out.sort((a, b) => (b.depthFt ?? -1) - (a.depthFt ?? -1));
  else if (sort === "reasons") out.sort((a, b) => b.reasons.length - a.reasons.length || a.group - b.group);
  return out;
}

/** [code, label, rows with it] for the reason filter, most common first. */
export function reasonCounts(rows: ReviewRow[], text: Record<string, string>): [string, string, number][] {
  const n = new Map<string, number>();
  for (const r of rows) for (const c of r.reasons) n.set(c, (n.get(c) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([c, k]) => [c, text[c] ?? c, k]);
}

const cell = (v: unknown) => {
  const t = v == null ? "" : String(v);
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

/** The reviewed structures as CSV (the saved decisions with what Hazard found, and the last Save and re-run's class
 * before and after when there is one), for the report folder or a spreadsheet. */
export function reviewedCsv(list: ReviewList, outcome?: Pick<ReviewOutcome, "before" | "after" | "at"> | null): string {
  const head = [
    "structure", "name", "depth_ft", "vel_fps", "zone", "outcome", "sources", "hazard_habitable", "reasons", "decision",
    list.profile === "us" ? "occupancy" : "persons", "note", "reviewer", "date", "saved_in",
  ];
  const lines = [head.join(",")];
  for (const r of list.rows) {
    const d = r.decision;
    if (!d) continue;
    lines.push(
      [
        r.id, r.name, r.depthFt, r.velFps, r.zone, r.outcome, r.sources.join("; "), r.habitable,
        r.reasons.map((c) => list.reasonText[c] ?? c).join("; "), decisionText(d),
        list.profile === "us" ? d.occupancy : d.persons, d.note, d.reviewer, d.date,
        d.savedBy === "desk" ? "DamIT Desk" : d.savedBy === "qgis" ? "QGIS" : "",
      ].map(cell).join(","),
    );
  }
  for (const o of list.orphans)
    lines.push(
      [o.structId || o.key, "(no structure at this place in the latest classify)", "", "", "", "", o.sources.join("; "), "", "",
        decisionText(o.decision), list.profile === "us" ? o.decision.occupancy : o.decision.persons, o.decision.note,
        o.decision.reviewer, o.decision.date, o.decision.savedBy === "desk" ? "DamIT Desk" : o.decision.savedBy === "qgis" ? "QGIS" : ""].map(cell).join(","),
    );
  if (outcome) {
    lines.push("");
    lines.push(["before / after", "", "", "", "", "", "", "", "", "", "", "", "", outcome.at, ""].map(cell).join(","));
    for (const [label, b, a] of compareRows(outcome)) lines.push([label, b, a].map(cell).join(","));
  }
  return lines.join("\r\n") + "\r\n";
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

/** The keyboard shortcuts, for the help line (owner's request 2026-12-01: H, M, N, U, arrows and Enter, so twenty
 * structures take minutes). */
export const SHORTCUTS: [string, string][] = [
  ["H", "habitable – house on foundation"],
  ["M", "habitable – mobile home"],
  ["N", "not habitable"],
  ["U", "unsure (stays unverified)"],
  ["D", "habitable – not a dwelling (people work there)"],
  ["↓ / J", "next"],
  ["↑ / K", "previous"],
  ["Enter", "next not decided"],
  ["E", "note"],
  ["P", "persons"],
  ["Z", "undo my change"],
  ["X", "remove the saved decision"],
  ["Ctrl/⌘ S", "save and reclassify"],
  ["?", "show keys"],
];

/** The action for a key press on the review list (not in a text field), or null. */
export function keyAction(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }): KeyAction | null {
  const k = e.key;
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "s") return { kind: "save" };
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  switch (k.length === 1 ? k.toLowerCase() : k) {
    case "ArrowDown":
    case "j":
      return { kind: "move", by: 1 };
    case "ArrowUp":
    case "k":
      return { kind: "move", by: -1 };
    case "Enter":
      return { kind: "next-open" };
    case "y":
      return { kind: "habitable", value: "yes" };
    case "n":
      return { kind: "habitable", value: "no" };
    case "u":
      return { kind: "habitable", value: "unsure" };
    case "h":
      return { kind: "type", value: "house" };
    case "m":
      return { kind: "type", value: "mobile" };
    case "d":
      return { kind: "type", value: "other" };
    case "p":
      return { kind: "focus", field: "persons" };
    case "e":
      return { kind: "focus", field: "note" };
    case "z":
    case "Backspace":
      return { kind: "undo" };
    case "x":
      return { kind: "remove" };
    case "?":
      return { kind: "help" };
    default:
      return null;
  }
}

/** A saved or drafted decision in a few words, for the list. */
export function decisionText(d: (Pick<Draft, "habitable" | "kind" | "persons" | "clear"> & { occupancy?: string }) | null | undefined): string {
  if (!d) return "";
  if (d.clear) return "remove decision";
  const occ = d.occupancy ? `, ${d.occupancy.replace("_", " ")}` : "";
  if (d.habitable === "no") return `not habitable${occ}`;
  if (d.habitable === "unsure") return "unsure (unverified)";
  if (d.habitable === "yes") {
    if (!d.kind) return `habitable${occ}${d.persons != null ? `, ${d.persons} persons` : ""}`;
    return `habitable, ${KIND_LABEL[d.kind].toLowerCase()}${d.persons != null ? `, ${d.persons} persons` : ""}`;
  }
  return "";
}

/** Before / after rows for Save and reclassify: [label, before, after, changed]. ND adds the habitability rule and
 * Hazard's roads, rail, bridges and dams in series. */
export function compareRows(o: Pick<ReviewOutcome, "before" | "after">, us = false): [string, string, string, boolean][] {
  const b = o.before;
  const a = o.after;
  const t = (v: string | null) => v ?? "—";
  const f = (v: number | null) => (v == null ? "—" : v.toFixed(1));
  const c = (k: keyof RunCounts): [string, string] => [String(b.counts[k]), String(a.counts[k])];
  const ruleText = (r: string | null) => (r === "reviewed" ? "911 / reviewed" : r === "legacy" ? "existing rule" : "—");
  const rows: [string, string, string][] = [
    [us ? "Suggested class" : "ND class", t(b.nd), t(a.nd)],
    ["ACER TM 11 class", t(b.tm11), t(a.tm11)],
    ["Lives in jeopardy (LIJ)", f(b.lij), f(a.lij)],
    ["Habitability rule", ruleText(b.rule), ruleText(a.rule)],
    ["Wet structures", ...c("wet")],
    ["Habitable flooded", ...c("habitable")],
    ["Unverified", ...c("unverified")],
    ["Reviewed", ...c("reviewed")],
    ["Habitable in the high-danger zone", ...c("high")],
    ["Habitable in the judgment zone", ...c("judgment")],
    ["Persons in wet habitable structures", ...c("persons")],
    ["Roads overtopped", ...c("roads")],
    ["Roads overtopped, ND High", ...c("roadsHigh")],
    ["Rail stretches inundated", ...c("rail")],
    ["Rail stretches, ND High", ...c("railHigh")],
    ["Bridges / culverts in the flood", ...c("crossings")],
    ["Dams in series in the flood", ...c("damsInSeries")],
  ];
  // Figures neither run has (TM 11, LIJ, rule, zones, persons, roads and rail for DamIT Hazard) are left out.
  const nd = /rule|Roads|Rail|Bridges|Dams in series/;
  return rows
    .filter(([l, x, y]) => !(us && x === y && (x === "—" || (x === "0" && (/zone|Persons/.test(l) || nd.test(l))))))
    .filter(([l, x, y]) => !(us && nd.test(l) && x === y))
    .map(([l, x, y]) => [l, x, y, x !== y]);
}

/** The rows of compareRows that changed, in words, for a one-line summary ("ND class High → Medium; ..."). */
export function changedText(rows: [string, string, string, boolean][]): string {
  return rows
    .filter((r) => r[3])
    .map(([l, b, a]) => `${l} ${b} → ${a}`)
    .join("; ");
}

/** The reviewer's name: the one set in the desk (Settings, kept in this browser), else the computer's login name the
 * server read (structure_review.default_reviewer). */
export const REVIEWER_KEY = "damit-desk.reviewer";

export function reviewerName(saved: string | null | undefined, osUser: string): string {
  return (saved ?? "").trim() || osUser.trim();
}

/** Where the desk keeps a review's unsaved choices in this browser (one structures layer each). */
export const draftKey = (gpkg: string) => `damit-desk.review-drafts:${gpkg}`;

/** Forget the unsaved choices of a layer once they are saved. */
export function clearReviewDrafts(gpkg: string): void {
  try {
    globalThis.localStorage?.removeItem(draftKey(gpkg));
    globalThis.localStorage?.removeItem(`damit-desk.judgment-drafts:${gpkg}`);
  } catch {
    /* blocked storage: nothing was kept */
  }
}

/** The latest Save and re-run, kept with the dam and structures layer it was for. */
export const useReviewOutcome = create<{ outcome: (ReviewOutcome & { damId: string }) | null; set: (o: (ReviewOutcome & { damId: string }) | null) => void }>((set) => ({
  outcome: null,
  set: (outcome) => set({ outcome }),
}));

/**
 * A record filled with another dam (NdDamPicker / NidDamPicker, "Apply to this record"; refill.ts): the last Save
 * and re-run kept for it, and a review waiting to be sent for it, were the first dam's. The record keeps its id, so
 * the first dam's decisions and its class before and after were shown as the new dam's once it had a Classify
 * result, on Structure Review and in the paper report.
 */
export function dropReviewOf(damId: string): void {
  if (useReviewOutcome.getState().outcome?.damId === damId) useReviewOutcome.getState().set(null);
  if (pending?.damId === damId) pending = null;
}

/** What Save and re-run hands the plugin panel's job starter (the panel holds the work folder and rasters). */
let pending: {
  damId: string;
  gpkg: string;
  reviewer: string;
  decisions: SentDecision[];
  /** Rail / bridge / dam-in-series decisions (judgment-review.ts). */
  judgment?: unknown[];
  /** "reviewed": re-classify with habitable_rule = reviewed (ndhazard:classify HABITABLE_RULE). */
  habitableRule?: "reviewed" | "legacy";
} | null = null;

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

/** The review screen is open: the desk hides its side panels (wide mode) so the list, the map and the decision get the
 * whole width, and shows them again when the review closes. */
export const useReviewFocus = create<{ open: boolean; set: (open: boolean) => void }>((set) => ({
  open: false,
  set: (open) => set({ open }),
}));

/** Where the desk keeps a result's unsaved judgment choices in this browser. */
export const judgmentDraftKey = (gpkg: string) => `damit-desk.judgment-drafts:${gpkg}`;
