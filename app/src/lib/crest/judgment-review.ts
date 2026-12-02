/**
 * Judgment items (North Dakota profile): what ndhazard:classify leaves to the engineer besides the houses, as the desk
 * server reads them from its layers (GET /api/review/judgment, desktop/damit_desktop/judgment_review.py), and the
 * decisions made on them. Pure; JudgmentReview.tsx fetches, draws and sends.
 *
 * - rail: confirm the trains per day and that the track is overtopped, set another count, or "not overtopped"
 *   (Hazard's Facility_Review_Decisions.csv: Confirmed / Set trains per day / Excluded);
 * - crossing (bridge, culvert, low-water crossing): overtopped / washed out / not overtopped (Overtopped: yes / no);
 * - dam (dam in series): confirm / dismiss (the desk's own store, reviews/judgment_reviews.json); one with this dam's
 *   own NID id comes dismissed already, with a note;
 * - lone911 (911 address point with no building): built / not built, saved as a structure decision (house on
 *   foundation / not habitable) in Structure_Review_Decisions.csv.
 */
import type { SentDecision } from "./structure-review.ts";

export type JudgmentKind = "rail" | "crossing" | "dam" | "lone911";
export type JudgmentDecisionCode = "confirm" | "trains" | "exclude" | "overtopped" | "washed" | "not" | "dismiss" | "built" | "notbuilt";

/** The choices per kind, in button order, with their key and words. */
export const CHOICES: Record<JudgmentKind, { code: JudgmentDecisionCode; key: string; label: string }[]> = {
  rail: [
    { code: "confirm", key: "C", label: "Confirm trains/day and overtopping" },
    { code: "trains", key: "T", label: "Set trains/day" },
    { code: "exclude", key: "N", label: "Not overtopped" },
  ],
  crossing: [
    { code: "overtopped", key: "O", label: "Overtopped" },
    { code: "washed", key: "W", label: "Washed out" },
    { code: "not", key: "N", label: "Not overtopped" },
  ],
  dam: [
    { code: "confirm", key: "C", label: "Confirm (counts as a dam in series)" },
    { code: "dismiss", key: "D", label: "Dismiss" },
  ],
  lone911: [
    { code: "built", key: "B", label: "Built (house on foundation)" },
    { code: "notbuilt", key: "N", label: "Not built" },
  ],
};

export const KIND_TEXT: Record<JudgmentKind, string> = {
  rail: "Rail stretch",
  crossing: "Bridge / culvert",
  dam: "Dam in series",
  lone911: "Lone 911 point",
};

export const KIND_PLURAL: Record<JudgmentKind, string> = {
  rail: "Rail stretches",
  crossing: "Bridges / culverts",
  dam: "Dams in series",
  lone911: "Lone 911 points",
};

export type SavedJudgment = {
  decision: JudgmentDecisionCode | "note" | "";
  value: number | null;
  note: string;
  reviewer: string;
  date: string;
  time: string;
  savedBy: "desk" | "qgis";
  auto: boolean;
};

export type JudgmentItem = {
  key: string;
  kind: JudgmentKind;
  name: string;
  at: [number, number] | null;
  /** Rail: the stretch as [lon, lat] points. Lone 911: the point's buffer circle. */
  line: [number, number][];
  depthFt: number | null;
  velFps: number | null;
  notes: string;
  /** rail */
  ndClass: string;
  basis: string;
  trains: number | null;
  trainsSource: string;
  passenger: boolean;
  freeboardFt: number | null;
  /** crossing */
  category: string;
  crosses: string;
  adt: number | null;
  channelFt: number | null;
  /** dam */
  nid: string;
  hazard: string;
  self: boolean;
  /** lone911 */
  structId: number | null;
  date911: string;
  habitable: string;
  decision: SavedJudgment | null;
  /** A decision the desk suggests without being asked (this dam itself listed as a dam in series). */
  auto: { decision: JudgmentDecisionCode; note: string } | null;
};

export type JudgmentList = { items: JudgmentItem[]; facilityFile: string; deskFile: string; problems: string[] };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const pair = (v: unknown) => (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === "number" && Number.isFinite(x)) ? (v as [number, number]) : null);
const KINDS: JudgmentKind[] = ["rail", "crossing", "dam", "lone911"];
const CODES = new Set<string>(["confirm", "trains", "exclude", "overtopped", "washed", "not", "dismiss", "built", "notbuilt", "note"]);

function parseSaved(v: unknown): SavedJudgment | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const d = str(o.decision);
  return {
    decision: CODES.has(d) ? (d as SavedJudgment["decision"]) : "",
    value: num(o.value),
    note: str(o.note),
    reviewer: str(o.reviewer),
    date: str(o.date),
    time: str(o.time),
    savedBy: o.savedBy === "qgis" ? "qgis" : "desk",
    auto: o.auto === true,
  };
}

/** The server's list, checked; malformed items are dropped. */
export function parseJudgmentList(raw: unknown): JudgmentList | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.items)) return null;
  const items: JudgmentItem[] = [];
  for (const r of o.items as unknown[]) {
    if (!r || typeof r !== "object") continue;
    const x = r as Record<string, unknown>;
    const kind = str(x.kind) as JudgmentKind;
    if (!KINDS.includes(kind) || !str(x.key)) continue;
    const autoRaw = x.auto && typeof x.auto === "object" ? (x.auto as Record<string, unknown>) : null;
    const lineSrc = Array.isArray(x.line) ? x.line : Array.isArray(x.shape) ? x.shape : [];
    items.push({
      key: str(x.key),
      kind,
      name: str(x.name) || KIND_TEXT[kind],
      at: pair(x.at),
      line: (lineSrc as unknown[]).map(pair).filter((p): p is [number, number] => p != null),
      depthFt: num(x.depthFt),
      velFps: num(x.velFps),
      notes: str(x.notes),
      ndClass: str(x.ndClass),
      basis: str(x.basis),
      trains: num(x.trains),
      trainsSource: str(x.trainsSource),
      passenger: x.passenger === true,
      freeboardFt: num(x.freeboardFt),
      category: str(x.category),
      crosses: str(x.crosses),
      adt: num(x.adt),
      channelFt: num(x.channelFt),
      nid: str(x.nid),
      hazard: str(x.hazard),
      self: x.self === true,
      structId: num(x.structId),
      date911: str(x.date911),
      habitable: str(x.habitable),
      decision: parseSaved(x.decision),
      auto: autoRaw && CODES.has(str(autoRaw.decision)) ? { decision: str(autoRaw.decision) as JudgmentDecisionCode, note: str(autoRaw.note) } : null,
    });
  }
  return {
    items,
    facilityFile: str(o.facilityFile),
    deskFile: str(o.deskFile),
    problems: Array.isArray(o.problems) ? (o.problems as unknown[]).filter((p): p is string => typeof p === "string") : [],
  };
}

/** A decision being made in the desk. value: rail trains per day (null = the automatic count). */
export type JudgmentDraft = { decision: JudgmentDecisionCode | ""; value: number | null; note: string };
export type JudgmentDrafts = Record<string, JudgmentDraft>;

/** The draft an item starts from: its saved decision, else the desk's suggestion (auto), else blank. */
export function startJudgment(item: JudgmentItem): JudgmentDraft {
  const s = item.decision;
  if (s && s.decision && s.decision !== "note") return { decision: s.decision, value: s.value, note: s.note };
  if (item.auto) return { decision: item.auto.decision, value: null, note: item.auto.note };
  return { decision: "", value: null, note: s?.note ?? "" };
}

/** Whether the draft says something to save: a choice of its kind (and, for "Set trains/day", a count). */
export function judgmentComplete(item: JudgmentItem, d: JudgmentDraft | undefined): boolean {
  if (!d || !d.decision) return false;
  if (!CHOICES[item.kind].some((c) => c.code === d.decision)) return false;
  return d.decision !== "trains" || (d.value != null && d.value >= 0 && d.value <= 500);
}

/** True when the draft differs from what is saved (an unsaved auto-dismissal counts as a change). */
export function judgmentChanged(item: JudgmentItem, d: JudgmentDraft | undefined): boolean {
  if (!d) return false;
  const s = item.decision;
  if (!s || !s.decision) return judgmentComplete(item, d);
  return s.decision !== d.decision || (d.decision === "trains" && s.value !== d.value) || s.note.trim() !== d.note.trim();
}

/** The effective draft of an item: the one made here, else its start (so an auto-dismissal is saved with the rest). */
export const draftOf = (item: JudgmentItem, drafts: JudgmentDrafts): JudgmentDraft => drafts[item.key] ?? startJudgment(item);

export type SentJudgment = { kind: Exclude<JudgmentKind, "lone911">; key: string; decision: JudgmentDecisionCode; value?: number; note: string; auto?: true };

/**
 * What Save and reclassify sends: rail / crossing / dam decisions for judgment_review.write_judgment, and the lone 911
 * points as structure decisions (built = habitable house on foundation; not built = not habitable).
 */
export function judgmentToSend(items: JudgmentItem[], drafts: JudgmentDrafts): { judgment: SentJudgment[]; structures: SentDecision[] } {
  const judgment: SentJudgment[] = [];
  const structures: SentDecision[] = [];
  for (const it of items) {
    const d = draftOf(it, drafts);
    if (!judgmentComplete(it, d) || !judgmentChanged(it, d)) continue;
    const note = d.note.trim();
    if (it.kind === "lone911") {
      if (it.structId == null || !it.at) continue;
      structures.push(
        d.decision === "built"
          ? { id: it.structId, at: it.at, habitable: "yes", kind: "house", persons: null, note: note || "911 point: built" }
          : { id: it.structId, at: it.at, habitable: "no", kind: "", persons: null, note: note || "911 point: not built" },
      );
      continue;
    }
    const auto = !drafts[it.key] && it.auto ? { auto: true as const } : {};
    judgment.push({
      kind: it.kind,
      key: it.key,
      decision: d.decision as JudgmentDecisionCode,
      ...(d.decision === "trains" && d.value != null ? { value: d.value } : {}),
      note,
      ...auto,
    });
  }
  return { judgment, structures };
}

/** The action of a key on the judgment list: a choice of the selected item's kind, or a move. */
export type JudgmentKey = { kind: "choose"; code: JudgmentDecisionCode } | { kind: "move"; by: 1 | -1 } | { kind: "next-open" } | { kind: "note" } | { kind: "trains" } | { kind: "undo" };

export function judgmentKey(item: JudgmentItem | undefined, e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }): JudgmentKey | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const k = e.key;
  if (k === "ArrowDown" || k === "j" || k === "J") return { kind: "move", by: 1 };
  if (k === "ArrowUp" || k === "k" || k === "K") return { kind: "move", by: -1 };
  if (k === "Enter") return { kind: "next-open" };
  if (k === "e" || k === "E") return { kind: "note" };
  if (k === "z" || k === "Z" || k === "Backspace") return { kind: "undo" };
  if (!item) return null;
  if (item.kind === "rail" && (k === "t" || k === "T")) return { kind: "trains" };
  const c = CHOICES[item.kind].find((x) => x.key === k.toUpperCase() && x.code !== "trains");
  return c ? { kind: "choose", code: c.code } : null;
}

/** The next item after `i` with no saved decision and no complete draft (wraps), or -1. */
export function nextOpenJudgment(items: JudgmentItem[], drafts: JudgmentDrafts, i: number): number {
  for (let k = 1; k <= items.length; k++) {
    const j = (i + k) % items.length;
    const it = items[j];
    const saved = it.decision && it.decision.decision && it.decision.decision !== "note";
    if (!saved && !judgmentComplete(it, drafts[it.key])) return j;
  }
  return -1;
}

/** A saved or drafted decision in a few words. */
export function judgmentText(item: JudgmentItem, d: { decision: JudgmentDraft["decision"] | "note"; value: number | null } | null | undefined): string {
  if (!d || !d.decision) return "";
  if (d.decision === "trains") return d.value != null ? `${d.value} trains/day` : "set trains/day";
  if (d.decision === "note") return "note";
  if (item.kind === "dam" && d.decision === "dismiss") return "dismissed";
  if (item.kind === "dam" && d.decision === "confirm") return "confirmed";
  if (item.kind === "rail" && d.decision === "confirm") return item.trains != null ? `confirmed, ${item.trains} trains/day` : "confirmed";
  return CHOICES[item.kind].find((c) => c.code === d.decision)?.label.toLowerCase() ?? d.decision;
}

/** Counts per kind for the tab strip: [kind, items, decided]. */
export function kindCounts(items: JudgmentItem[], drafts: JudgmentDrafts): [JudgmentKind, number, number][] {
  return KINDS.map((k) => {
    const of = items.filter((i) => i.kind === k);
    return [k, of.length, of.filter((i) => judgmentComplete(i, draftOf(i, drafts))).length] as [JudgmentKind, number, number];
  }).filter(([, n]) => n > 0);
}

/** Trains per day typed: a number 0-500 (decimals allowed), blank = the automatic count, else undefined. */
export function parseTrains(text: string): number | null | undefined {
  const t = text.trim();
  if (!t) return null;
  if (!/^\d{1,3}(\.\d+)?$/.test(t)) return undefined;
  const v = Number(t);
  return v <= 500 ? v : undefined;
}
