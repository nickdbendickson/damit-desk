/**
 * Structure Review (2026-11-30; review screen 2026-12-01): after Classify, the wet structures that need an engineer's
 * look, worst first (unverified in the high-danger or judgment zone, then habitable only by Hazard's existing rule, then
 * the rest), each zoomed on aerial imagery with its footprint and, if wanted, the flood depth; a decision per structure
 * with the keys (H house, M mobile home, N not habitable, U unsure, ↑/↓, Enter next); and, for the North Dakota
 * profile, the judgment items beside it (JudgmentReview.tsx: rail, dams in series, bridges, lone 911 points).
 * Save and reclassify writes the decisions where DamSafety Hazard keeps them, runs Classify again (with
 * habitable_rule = reviewed when ticked) and shows what changed.
 * - North Dakota profile: Structure_Review_Decisions.csv through Hazard's own review code (rows the desk wrote are
 *   marked, with the time); rail and bridges into Facility_Review_Decisions.csv; dams in series into the desk's
 *   reviews/judgment_reviews.json.
 * - DamIT profile (US): habitable yes / no, occupancy, note into habitable_review.json (damit:reviewhabitable's file).
 * Opening the review used to hide the desk's side panels (useReviewFocus); the page has none now, so it always has the width. Closing shows them again.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DashPoint, DashShape } from "./DashboardMap";
import { JudgmentReview } from "./JudgmentReview";
import { ReviewMap } from "./ReviewMap";
import { useDepthOverlay } from "./use-review-depth";
import { hasDesktopServer } from "@/lib/crest/desktop-server";
import { useJudgmentList, useReviewList } from "./use-review-list";
import { JOB_LABEL, requestJob, useJobStatus } from "@/lib/crest/job-status";
import { useReceptorFocus } from "@/lib/crest/receptor-focus";
import {
  changedText,
  compareRows,
  draftKey,
  decisionsToSend,
  decisionText,
  draftChanged,
  draftComplete,
  judgmentDraftKey,
  keyAction,
  nextOpen,
  OCCUPANCY_LIVED,
  OCCUPANCY_NOT,
  parsePersons,
  profileOf,
  reasonCounts,
  reviewable,
  reviewedCsv,
  REVIEWER_KEY,
  reviewerName,
  setHabitable,
  setKind,
  setOccupancy,
  setPendingReview,
  SHORTCUTS,
  startDraft,
  useReviewFocus,
  useReviewOutcome,
  viewRows,
  type Draft,
  type Drafts,
  type Orphan,
  type ReviewList,
  type ReviewRow,
  type SortBy,
} from "@/lib/crest/structure-review";
import { judgmentToSend, type JudgmentDrafts, type JudgmentItem, type JudgmentList } from "@/lib/crest/judgment-review";
import type { Analysis, DamRecord } from "@/lib/crest/types";

const GROUP_COLOR: Record<ReviewRow["group"], string> = { 1: "#B91C1C", 2: "#B45309", 3: "#6B7280", 4: "#15803D" };
const n = (v: number | null, d = 1) => (v == null ? "—" : v.toLocaleString("en-US", { maximumFractionDigits: d }));
const DEPTH_KEY = "damit-desk.review-depth";

function readLocal(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string | null): void {
  try {
    if (value == null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* private window or blocked storage: the drafts live only until the page closes */
  }
}

function readJson<T extends object>(key: string): T {
  try {
    const raw = readLocal(key);
    const parsed = raw ? (JSON.parse(raw) as T) : ({} as T);
    return parsed && typeof parsed === "object" ? parsed : ({} as T);
  } catch {
    return {} as T;
  }
}

export function StructureReview({ dam, result }: { dam: DamRecord; result: Pick<Analysis, "flood"> }) {
  void result;
  const hr = dam.hazardResult;
  const gpkg = hr?.gpkg ?? "";
  const show = reviewable(hr) && !!gpkg;
  const [open, setOpenState] = useState(false);
  const setFocus = useReviewFocus((s) => s.set);
  const setOpen = useCallback(
    (f: (o: boolean) => boolean) =>
      setOpenState((o) => {
        const next = f(o);
        setFocus(next);
        return next;
      }),
    [setFocus],
  );
  // Leaving the screen (another tab, another dam) gives the desk its side panels back.
  useEffect(() => () => setFocus(false), [setFocus]);
  useEffect(() => {
    setOpenState(false);
    setFocus(false);
  }, [dam.id, setFocus]);
  const savedAt = useReviewOutcome((s) => (s.outcome?.damId === dam.id ? s.outcome.at : ""));
  // A save re-reads the lists (the decisions files changed even when Classify did not finish).
  const stamp = `${hr?.classifiedAt ?? ""}|${savedAt}`;
  const load = useReviewList(show && open ? gpkg : "", stamp);
  const nd = profileOf(gpkg) === "nd";
  const judgment = useJudgmentList(show && open && nd ? gpkg : "", stamp, dam.nidId || dam.nid || "");
  const outcome = useReviewOutcome((s) => s.outcome);
  const last = useJobStatus((s) => s.last);
  const failed = last && last.label === JOB_LABEL["/api/review"] && !last.ok && !last.cancelled ? last : null;
  if (!hr) return null;
  if (!show) {
    return (
      <p className="rounded-md border border-line bg-card p-3 text-xs text-muted" data-testid="structure-review-none">
        Structure Review reads the structures layer Classify writes (Habitable_Structures.gpkg or
        damit_hazard_receptors.gpkg). This result has none: run Classify again.
      </p>
    );
  }
  const us = !nd;
  return (
    <section id="structure-review" className="rounded-md border border-line bg-card p-4" data-testid="structure-review" aria-labelledby="structure-review-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs tracking-widest text-muted uppercase">After Classify</p>
          <h3 id="structure-review-title" className="text-lg">
            {us ? "Structure Review" : "Review: structures and judgment items"}
          </h3>
          <p className="max-w-3xl text-sm text-muted">
            Look at each wet structure Hazard could not settle on the aerial and say whether people live there
            {us ? "." : ", then the rail stretches, dams in series, bridges and lone 911 points it leaves to the engineer."}
            {us
              ? " Decisions go into the dam folder's habitable_review.json through DamIT Hazard's own review code (the file damit:reviewhabitable writes), and every Classify run applies them."
              : " Structure decisions go into the dam's Structure_Review_Decisions.csv and rail and bridge decisions into Facility_Review_Decisions.csv, the files QGIS's Review tabs use; every Classify run applies them."}
          </p>
        </div>
        <button
          type="button"
          className="inline-flex h-10 items-center rounded-sm border border-water bg-water px-4 text-sm font-semibold text-card disabled:opacity-50"
          onClick={() => setOpen((o) => !o)}
          disabled={!hasDesktopServer()}
          title={hasDesktopServer() ? undefined : "Open DamIT Desk from its icon to review structures"}
          aria-expanded={open}
          data-testid="structure-review-toggle"
        >
          {open ? "Close review" : "Open the review"}
        </button>
      </div>
      {failed && (!outcome || outcome.damId !== dam.id) ? (
        <p className="mt-3 rounded-sm border border-amber bg-sand p-2 text-sm text-amber" role="status" data-testid="structure-review-failed">
          The last save did not finish: see the log under Run the DamIT plugins above. Your choices are kept here.
        </p>
      ) : null}
      {outcome && outcome.damId === dam.id ? <Outcome outcome={outcome} us={us} onClose={() => useReviewOutcome.getState().set(null)} /> : null}
      {open && load?.state === "loading" ? <p className="mt-3 text-sm text-muted">Reading the structures Hazard found…</p> : null}
      {open && load?.state === "error" ? (
        <p className="mt-3 text-sm text-amber" role="status" data-testid="structure-review-error">
          Could not read the structures: {load.error}
        </p>
      ) : null}
      {open && judgment?.state === "error" ? (
        <p className="mt-3 text-sm text-amber" role="status">
          Could not read the judgment items: {judgment.error}
        </p>
      ) : null}
      {open && load?.list ? <Review key={load.key} dam={dam} list={load.list} judgment={judgment?.list ?? null} /> : null}
    </section>
  );
}

function Outcome({ outcome, us, onClose }: { outcome: NonNullable<ReturnType<typeof useReviewOutcome.getState>["outcome"]>; us: boolean; onClose: () => void }) {
  const rows = compareRows(outcome, us);
  const changed = changedText(rows);
  return (
    <div className="mt-3 rounded-sm border-2 border-water bg-paper p-3 text-sm" role="status" data-testid="structure-review-outcome">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">
          Saved {outcome.written} structure decision{outcome.written === 1 ? "" : "s"}
          {outcome.cleared ? `, removed ${outcome.cleared}` : ""}
          {outcome.judgmentWritten ? `, ${outcome.judgmentWritten} judgment item${outcome.judgmentWritten === 1 ? "" : "s"}` : ""}
          {outcome.rule === "reviewed" ? "; habitable_rule = reviewed" : ""}
          {outcome.reclassified ? " and classified again" : ". Classify did not finish: the figures after are the earlier run's"}
          {outcome.at ? ` (${outcome.at})` : ""}.
        </p>
        <button type="button" className="classify-chip" onClick={onClose}>
          Dismiss
        </button>
      </div>
      <p className={"mt-1 " + (changed ? "font-medium text-water" : "text-muted")} data-testid="structure-review-changed">
        {changed ? `What changed: ${changed}.` : "Nothing in the class or the counts changed."}
      </p>
      {outcome.skipped.length ? (
        <p className="mt-1 text-amber">
          Not saved: {outcome.skipped.join(", ")}
          {us ? " (see the log)" : " was not at the same place in the latest classify result"}. Open the review again and decide it there.
        </p>
      ) : null}
      <table className="mt-2 w-full max-w-xl border-collapse text-left text-xs" data-testid="structure-review-compare">
        <thead>
          <tr className="border-b border-line">
            <th scope="col" className="py-1 font-medium">
              &nbsp;
            </th>
            <th scope="col" className="py-1 text-right font-medium">
              Before
            </th>
            <th scope="col" className="py-1 text-right font-medium">
              After
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, b, a, changedRow]) => (
            <tr key={label} className={"border-b border-line " + (changedRow ? "bg-sand font-semibold" : "")} data-changed={changedRow ? "1" : undefined}>
              <th scope="row" className="py-1 pl-1 font-normal">
                {changedRow ? <span aria-hidden="true">▶ </span> : null}
                {label}
              </th>
              <td className="py-1 text-right tabular-nums">{b}</td>
              <td className={"py-1 pr-1 text-right tabular-nums " + (changedRow ? "text-water" : "")}>{a}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-muted [overflow-wrap:anywhere]">Decisions file: {outcome.file}</p>
    </div>
  );
}

type Tab = "structures" | "judgment";

function Review({ dam, list, judgment }: { dam: DamRecord; list: ReviewList; judgment: JudgmentList | null }) {
  const profile = list.profile;
  const us = profile === "us";
  const [tab, setTab] = useState<Tab>("structures");
  const [reason, setReason] = useState("");
  const [sort, setSort] = useState<SortBy>("worst");
  const rows = useMemo(() => viewRows(list.rows, reason, sort), [list.rows, reason, sort]);
  const [sel, setSel] = useState(0);
  const [drafts, setDrafts] = useState<Drafts>(() => readJson<Drafts>(draftKey(list.gpkg)));
  const [jDrafts, setJDrafts] = useState<JudgmentDrafts>(() => readJson<JudgmentDrafts>(judgmentDraftKey(list.gpkg)));
  const [clearOrphans, setClearOrphans] = useState<string[]>([]);
  // The reviewer: the name set in the desk (Settings, or typed here; one place in this browser), else the login name.
  const [reviewer, setReviewer] = useState(() => reviewerName(readLocal(REVIEWER_KEY), list.reviewer));
  const [rule, setRule] = useState<boolean>(() => dam.habitableRule === "reviewed");
  const [help, setHelp] = useState(false);
  const [depthOn, setDepthOn] = useState(() => readLocal(DEPTH_KEY) === "1");
  const [personsText, setPersonsText] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const personsRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLInputElement>(null);
  const zoomTo = useReceptorFocus((s) => s.zoomTo);
  const busy = useJobStatus((s) => s.busy);
  const outcome = useReviewOutcome((s) => (s.outcome?.damId === dam.id ? s.outcome : null));
  const row = rows[Math.min(sel, rows.length - 1)] as ReviewRow | undefined;
  const rid = row ? String(row.id) : "";
  const draft = row ? (drafts[rid] ?? startDraft(row)) : undefined;
  const depth = useDepthOverlay(depthOn && tab === "structures" ? list.gpkg : "", dam.hazardResult?.depthRaster ?? "", row?.at ?? null);

  useEffect(() => writeLocal(draftKey(list.gpkg), Object.keys(drafts).length ? JSON.stringify(drafts) : null), [drafts, list.gpkg]);
  useEffect(() => writeLocal(judgmentDraftKey(list.gpkg), Object.keys(jDrafts).length ? JSON.stringify(jDrafts) : null), [jDrafts, list.gpkg]);
  useEffect(() => writeLocal(REVIEWER_KEY, reviewer.trim() && reviewer.trim() !== list.reviewer ? reviewer.trim() : null), [reviewer, list.reviewer]);
  useEffect(() => writeLocal(DEPTH_KEY, depthOn ? "1" : null), [depthOn]);
  useEffect(() => setPersonsText(draft?.persons != null ? String(draft.persons) : ""), [rid, draft?.persons]);
  useEffect(() => setSel(0), [reason, sort]);

  // Selecting a structure zooms the map to it (receptor-focus.ts, which DashboardMap follows).
  useEffect(() => {
    if (tab !== "structures" || !row || (!row.bbox && !row.at)) return;
    const [w, s, e, nn] = row.bbox ?? [row.at![0], row.at![1], row.at![0], row.at![1]];
    zoomTo({ rid: `structure:${row.id}`, name: row.name, bounds: { west: w, south: s, east: e, north: nn }, at: row.at });
    listRef.current?.querySelector(`[data-sid="${CSS.escape(String(row.id))}"]`)?.scrollIntoView({ block: "nearest" });
  }, [row, zoomTo, tab]);

  const change = useCallback(
    (f: (d: Draft) => Draft) => {
      if (!row) return;
      setDrafts((all) => ({ ...all, [String(row.id)]: f(all[String(row.id)] ?? startDraft(row)) }));
    },
    [row],
  );
  const undo = useCallback(() => {
    if (!row) return;
    setDrafts((all) => {
      const { [String(row.id)]: _gone, ...rest } = all;
      return rest;
    });
  }, [row]);

  // Lone 911 points are structures: their built / not built is the structure's decision when it is on this list.
  const byId = useMemo(() => new Map(list.rows.map((r) => [String(r.id), r])), [list.rows]);
  const lone911Of = useCallback(
    (it: JudgmentItem): "built" | "notbuilt" | "" | undefined => {
      const r = it.structId != null ? byId.get(String(it.structId)) : undefined;
      if (!r) return undefined;
      const d = drafts[String(r.id)] ?? startDraft(r);
      return d.clear ? "" : d.habitable === "yes" ? "built" : d.habitable === "no" ? "notbuilt" : "";
    },
    [byId, drafts],
  );
  const setLone911 = useCallback(
    (it: JudgmentItem, code: "built" | "notbuilt" | ""): boolean => {
      const r = it.structId != null ? byId.get(String(it.structId)) : undefined;
      if (!r) return false;
      setDrafts((all) => {
        if (!code) {
          const { [String(r.id)]: _gone, ...rest } = all;
          return rest;
        }
        const base = all[String(r.id)] ?? startDraft(r);
        return { ...all, [String(r.id)]: code === "built" ? setKind(base, "house") : setHabitable(base, "no") };
      });
      return true;
    },
    [byId],
  );

  const toSend = useMemo(() => {
    const structures = decisionsToSend(list.rows, drafts, profile, list.orphans, clearOrphans);
    const j = judgment && !us ? judgmentToSend(judgment.items, jDrafts) : { judgment: [], structures: [] };
    const have = new Set(structures.map((d) => String(d.id)));
    return { structures: [...structures, ...j.structures.filter((d) => !have.has(String(d.id)))], judgment: j.judgment };
  }, [list.rows, drafts, profile, list.orphans, clearOrphans, judgment, jDrafts, us]);
  const ruleChanged = !us && rule !== (dam.habitableRule === "reviewed");
  const count = toSend.structures.length + toSend.judgment.length;
  const canSave = (count > 0 || ruleChanged || (!us && rule)) && (!count || !!reviewer.trim()) && !busy;
  const save = useCallback(() => {
    if (!canSave) return;
    // The drafts stay until the decisions are saved (the desk clears them when the job says so: a failed save keeps them).
    setPendingReview({
      damId: dam.id,
      gpkg: list.gpkg,
      reviewer: reviewer.trim(),
      decisions: toSend.structures,
      judgment: toSend.judgment,
      habitableRule: us ? undefined : rule ? "reviewed" : "legacy",
    });
    // The review stays on screen while the job runs: the status bar says it is running, and its outcome lands here.
    requestJob("/api/review");
  }, [canSave, toSend, reviewer, dam.id, list.gpkg, rule, us]);

  const download = () => {
    const blob = new Blob([reviewedCsv(list, outcome)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(dam.nid || dam.name || "dam").replace(/[^\w.-]+/g, "_")}_reviewed_structures.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const onKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    const typing = t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT";
    if (typing) {
      if (e.key === "Escape" || e.key === "Enter") {
        e.preventDefault();
        listRef.current?.focus();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        save();
      }
      return;
    }
    const a = keyAction(e);
    if (!a || !rows.length) return;
    if (us && (a.kind === "type" || (a.kind === "focus" && a.field === "persons") || (a.kind === "habitable" && a.value === "unsure"))) return;
    e.preventDefault();
    if (a.kind === "move") setSel((i) => Math.min(rows.length - 1, Math.max(0, i + a.by)));
    else if (a.kind === "next-open") {
      const j = nextOpen(rows, drafts, sel, profile);
      if (j >= 0) setSel(j);
    } else if (a.kind === "habitable") change((d) => setHabitable(d, a.value, profile));
    else if (a.kind === "type") change((d) => setKind(d, a.value));
    else if (a.kind === "focus") (a.field === "persons" ? personsRef : noteRef).current?.focus();
    else if (a.kind === "undo") undo();
    else if (a.kind === "remove") {
      if (row?.decision) change(() => ({ ...startDraft(row), clear: true }));
    } else if (a.kind === "save") save();
    else if (a.kind === "help") setHelp((h) => !h);
  };

  const points = useMemo<DashPoint[]>(
    () =>
      rows
        .filter((r) => r.at)
        .map((r) => ({
          id: String(r.id),
          name: r.name,
          lon: r.at![0],
          lat: r.at![1],
          color: draftComplete(drafts[String(r.id)], profile) || r.decision ? "#15803D" : GROUP_COLOR[r.group],
          label: `${r.name} · ${n(r.depthFt)} ft · ${r.zone || r.outcome || "—"}`,
        })),
    [rows, drafts, profile],
  );
  const shapes = useMemo<DashShape[]>(() => (row && row.shape.length >= 3 ? [{ id: String(row.id), points: row.shape, closed: true, color: "#FACC15", weight: 3 }] : []), [row]);
  const fit = useMemo(() => {
    const pts = list.rows.filter((r) => r.at).map((r) => r.at!);
    if (!pts.length) return null;
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return { west: Math.min(...xs), south: Math.min(...ys), east: Math.max(...xs), north: Math.max(...ys) };
  }, [list.rows]);

  const all = list.rows;
  const decided = all.filter((r) => draftComplete(drafts[String(r.id)], profile) || r.decision).length;
  const groups = [1, 2, 3, 4].map((g) => all.filter((r) => r.group === g).length);
  const reasons = useMemo(() => reasonCounts(all, list.reasonText), [all, list.reasonText]);
  const gt = (g: number) => {
    const t = list.groupText[String(g)] ?? "";
    return t.charAt(0).toLowerCase() + t.slice(1);
  };
  const inQgis = all.filter((r) => r.decision?.savedBy === "qgis").length;
  const inDesk = all.filter((r) => r.decision?.savedBy === "desk").length;
  const savedRows = all.filter((r) => r.decision).length + list.orphans.length;
  const btn = "inline-flex h-8 items-center rounded-sm border px-2 text-xs";
  const on = "border-water bg-water text-card";
  const off = "border-line bg-paper";
  const nJudgment = judgment?.items.length ?? 0;

  return (
    <div className="@container mt-3" data-testid="structure-review-body">
      <div className="flex flex-wrap items-end justify-between gap-3 text-xs">
        {us ? (
          <span />
        ) : (
          <div className="flex gap-1" role="tablist" aria-label="What to review">
            <button type="button" role="tab" aria-selected={tab === "structures"} className={`${btn} ${tab === "structures" ? on : off}`} onClick={() => setTab("structures")} data-testid="review-tab-structures">
              Structures {all.length}
            </button>
            <button type="button" role="tab" aria-selected={tab === "judgment"} className={`${btn} ${tab === "judgment" ? on : off}`} onClick={() => setTab("judgment")} disabled={!judgment} data-testid="review-tab-judgment">
              Rail, dams, bridges, 911 points {judgment ? nJudgment : "…"}
            </button>
          </div>
        )}
        <label className="flex items-center gap-2">
          <span>Reviewer</span>
          <input className="h-8 w-44 rounded-sm border border-line bg-paper px-2" value={reviewer} onChange={(e) => setReviewer(e.target.value)} data-testid="structure-review-reviewer" />
          <span className="text-muted">· saved with the date and time</span>
        </label>
      </div>
      {tab === "judgment" && judgment ? (
        <JudgmentReview
          list={judgment}
          drafts={jDrafts}
          setDrafts={setJDrafts}
          lone911Of={lone911Of}
          setLone911={setLone911}
          depthGpkg={list.gpkg}
          depthPath={dam.hazardResult?.depthRaster ?? ""}
          outline={dam.outline?.outline ?? null}
          onSave={save}
        />
      ) : (
        structuresPane()
      )}
      {saveBar()}
    </div>
  );

  // Plain render helpers (called, not mounted as components), so a text field keeps its focus while typing.
  function structuresPane() {
    if (!all.length && !list.orphans.length) {
      return (
        <p className="mt-3 text-sm text-muted" data-testid="structure-review-empty">
          Nothing to review: of the {list.wet} wet structures, none is unverified{us ? " or flagged by DamIT Hazard" : ", habitable only by the existing rule or flagged by Hazard"}.
        </p>
      );
    }
    return (
      <div onKeyDown={onKey}>
        <p className="mt-2 text-xs text-muted" data-testid="structure-review-counts">
          {list.wet} wet structures, {list.unverified} unverified. To review: {groups[0]} {gt(1)}, {groups[1]} {gt(2)}, {groups[2]} {gt(3)}
          {groups[3] ? `; ${groups[3]} already reviewed` : ""}. Decided: {decided} of {all.length}.
          {!us && (inQgis || inDesk) ? ` Saved in QGIS: ${inQgis}, in the desk: ${inDesk}.` : ""}
        </p>
        {list.decisionsProblem ? <p className="mt-1 text-xs text-amber">The decisions file could not be read ({list.decisionsProblem}); Hazard will not overwrite it.</p> : null}
        {list.orphans.length ? <Orphans list={list} clear={clearOrphans} setClear={setClearOrphans} /> : null}
        {reasons.length ? (
          <div className="mt-2 flex flex-wrap items-center gap-1 text-xs" role="group" aria-label="Show structures by Hazard's reason" data-testid="structure-review-reasons">
            <span className="mr-1 text-muted">Hazard&apos;s reason</span>
            <button type="button" className={`${btn} ${reason === "" ? on : off}`} aria-pressed={reason === ""} onClick={() => setReason("")}>
              All {all.length}
            </button>
            {reasons.map(([code, label, k]) => (
              <button
                key={code}
                type="button"
                className={`${btn} ${reason === code ? on : off}`}
                aria-pressed={reason === code}
                onClick={() => setReason((r) => (r === code ? "" : code))}
                data-reason={code}
              >
                {label} {k}
              </button>
            ))}
            <label className="ml-auto flex items-center gap-1">
              <span className="text-muted">Order</span>
              <select className="h-8 rounded-sm border border-line bg-paper px-1" value={sort} onChange={(e) => setSort(e.target.value as SortBy)} data-testid="structure-review-sort">
                <option value="worst">Worst first</option>
                <option value="deepest">Deepest first</option>
                <option value="reasons">Most reasons first</option>
              </select>
            </label>
          </div>
        ) : null}
        <div className="mt-2 grid gap-3 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @4xl:[grid-template-areas:'list_map'_'form_map']">
          <div className="min-w-0 @4xl:[grid-area:list]">
            <div
              ref={listRef}
              tabIndex={0}
              role="listbox"
              aria-label="Structures to review"
              aria-activedescendant={row ? `sr-${rid}` : undefined}
              className="max-h-[22rem] overflow-auto rounded-sm border border-line focus:outline-2 focus:outline-water"
              data-testid="structure-review-list"
            >
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 z-[1] bg-sand">
                  <tr>
                    <th scope="col" className="px-2 py-1 font-medium">
                      Structure
                    </th>
                    <th scope="col" className="px-2 py-1 text-right font-medium">
                      Depth ft
                    </th>
                    <th scope="col" className="px-2 py-1 text-right font-medium">
                      Vel ft/s
                    </th>
                    <th scope="col" className="px-2 py-1 font-medium">
                      {us ? "Class" : "ACER zone"}
                    </th>
                    <th scope="col" className="px-2 py-1 font-medium">
                      Source
                    </th>
                    {us ? null : (
                      <th scope="col" className="px-2 py-1 font-medium">
                        911 date
                      </th>
                    )}
                    <th scope="col" className="px-2 py-1 font-medium">
                      Decision
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => {
                    const d = drafts[String(r.id)];
                    const pending = draftChanged(r, d) && draftComplete(d, profile);
                    return (
                      <tr
                        key={String(r.id)}
                        id={`sr-${r.id}`}
                        role="option"
                        aria-selected={r === row}
                        data-sid={String(r.id)}
                        className={"cursor-pointer border-t border-line align-top " + (r === row ? "bg-sand" : "")}
                        onClick={() => {
                          setSel(i);
                          listRef.current?.focus();
                        }}
                      >
                        <td className="px-2 py-1">
                          <span aria-hidden="true" className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: GROUP_COLOR[r.group] }} />
                          {r.name}
                          <span className="block text-[11px] text-muted">
                            {r.id} · {r.habitable || "—"}
                            {r.occupancy ? ` · ${r.occupancy}` : ""}
                          </span>
                          {r.reasons.length ? (
                            <span className="block text-[11px] text-amber" data-testid="structure-review-row-reasons">
                              {r.reasons
                                .slice(0, 2)
                                .map((c) => list.reasonText[c] ?? c)
                                .join(" · ")}
                              {r.reasons.length > 2 ? ` · +${r.reasons.length - 2}` : ""}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-2 py-1 text-right tabular-nums">{n(r.depthFt)}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{n(r.velFps)}</td>
                        <td className="px-2 py-1">{(us ? r.outcome : r.zone) || "—"}</td>
                        <td className="px-2 py-1">{r.sources.join(", ") || "—"}</td>
                        {us ? null : <td className="px-2 py-1 tabular-nums">{r.date911 || (r.is911 ? "?" : "—")}</td>}
                        <td className="px-2 py-1">
                          {pending ? (
                            <span className="text-water">{decisionText(d)} (to save)</span>
                          ) : r.decision ? (
                            <>
                              {decisionText(r.decision)}
                              {r.decision.savedBy ? (
                                <span className="ml-1 rounded-sm border border-line px-1 text-[10px] text-muted" title={r.decision.savedBy === "qgis" ? "Saved in QGIS's Review tab" : "Saved in the desk"}>
                                  {r.decision.savedBy === "qgis" ? "QGIS" : "Desk"}
                                </span>
                              ) : null}
                            </>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!rows.length ? <p className="p-2 text-xs text-muted">No structure with that reason.</p> : null}
            </div>
          </div>
          <ReviewMap points={points} shapes={shapes} fit={fit} outline={dam.outline?.outline ?? null} depthOn={depthOn} setDepthOn={setDepthOn} depth={depth} profile={profile} />
          <div className="min-w-0 @4xl:[grid-area:form]">{row && draft ? decisionForm(row, draft) : null}</div>
        </div>
      </div>
    );
  }

  function decisionForm(r: ReviewRow, d: Draft) {
    const choice = d.habitable === "yes" ? d.kind || "house" : d.habitable;
    const pick = (label: string, key: string, active: boolean, act: () => void, testid: string) => (
      <button type="button" className={`${btn} ${active ? on : off}`} aria-pressed={active} onClick={act} data-testid={testid}>
        {label} ({key})
      </button>
    );
    return (
      <div className="rounded-sm border border-line p-3 text-sm" data-testid="structure-review-form">
        <p className="font-medium">
          {r.name} <span className="text-muted">(structure {r.id})</span>
        </p>
        <p className="text-xs text-muted">
          {r.groupText}. {r.outcome || "—"}
          {r.dangerZone ? ` · ${r.dangerZone}` : ""} · depth {n(r.depthFt)} ft, velocity {n(r.velFps)} ft/s · Hazard: {r.habitable || "—"}, {r.acerType || "—"}
          {r.persons != null ? `, ${r.persons} persons` : ""} · sources {r.sources.join(", ") || "—"}
          {r.date911 ? ` · 911 record ${r.date911}` : ""}
        </p>
        {r.reasons.length ? (
          <ul className="mt-1 flex flex-wrap gap-1 text-[11px]" aria-label="Hazard's reasons to look" data-testid="structure-review-form-reasons">
            {r.reasons.map((c) => (
              <li key={c} className="rounded-sm border border-amber px-1 text-amber">
                {list.reasonText[c] ?? c}
              </li>
            ))}
          </ul>
        ) : null}
        {r.decision ? (
          <p className="text-xs text-muted">
            Saved{r.decision.savedBy === "qgis" ? " in QGIS" : r.decision.savedBy === "desk" ? " in the desk" : ""}: {decisionText(r.decision)}
            {r.decision.note ? ` (“${r.decision.note}”)` : ""} by {r.decision.reviewer || "—"} on {r.decision.time || r.decision.date || "—"}.
          </p>
        ) : null}
        {r.notes ? <p className="text-xs text-muted">{us ? "Basis" : "Notes"}: {r.notes}</p> : null}
        {d.clear ? (
          <p className="mt-2 text-xs text-amber">The saved decision will be removed (Z to undo).</p>
        ) : us ? (
          <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label="Decision">
            {pick("Habitable", "Y", d.habitable === "yes", () => change((x) => setHabitable(x, "yes", profile)), "structure-review-yes")}
            {pick("Not habitable", "N", d.habitable === "no", () => change((x) => setHabitable(x, "no", profile)), "structure-review-no")}
            <label className="ml-2 flex items-center gap-1 text-xs">
              <span className="text-muted">Occupancy</span>
              <select className="h-8 rounded-sm border border-line bg-paper px-1" value={d.occupancy ?? ""} onChange={(e) => change((x) => setOccupancy(x, e.target.value))} data-testid="structure-review-occupancy">
                <option value="">(not recorded)</option>
                <optgroup label="Lived or worked in">
                  {OCCUPANCY_LIVED.map((o) => (
                    <option key={o} value={o}>
                      {o.replace("_", " ")}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Not habitable">
                  {OCCUPANCY_NOT.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
          </div>
        ) : (
          <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label="Decision">
            {pick("Habitable – house on foundation", "H", choice === "house", () => change((x) => setKind(x, "house")), "structure-review-house")}
            {pick("Habitable – mobile home", "M", choice === "mobile", () => change((x) => setKind(x, "mobile")), "structure-review-mobile")}
            {pick("Not habitable", "N", choice === "no", () => change((x) => setHabitable(x, "no", profile)), "structure-review-no")}
            {pick("Unsure", "U", choice === "unsure", () => change((x) => setHabitable(x, "unsure", profile)), "structure-review-unsure")}
            {pick("People work there, not a dwelling", "D", choice === "other", () => change((x) => setKind(x, "other")), "structure-review-other")}
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
          {us ? null : (
            <label className="flex items-center gap-1">
              Persons (P)
              <input
                ref={personsRef}
                className="h-8 w-20 rounded-sm border border-line bg-paper px-2"
                inputMode="numeric"
                placeholder="by rule"
                disabled={d.habitable !== "yes" || !!d.clear}
                value={personsText}
                onChange={(e) => {
                  setPersonsText(e.target.value);
                  const v = parsePersons(e.target.value);
                  if (v !== undefined) change((x) => ({ ...x, persons: v }));
                }}
                data-testid="structure-review-persons"
              />
            </label>
          )}
          <label className="flex min-w-[14rem] flex-1 items-center gap-1">
            Note (E)
            <input
              ref={noteRef}
              className="h-8 flex-1 rounded-sm border border-line bg-paper px-2"
              placeholder="e.g. machine shed on 2024 aerial"
              maxLength={240}
              disabled={!!d.clear}
              value={d.note}
              onChange={(e) => change((x) => ({ ...x, note: e.target.value }))}
              data-testid="structure-review-note"
            />
          </label>
        </div>
      </div>
    );
  }

  function saveBar() {
    return (
      <div className="mt-3 rounded-sm border border-line bg-paper p-2" data-testid="structure-review-savebar">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="inline-flex h-10 items-center rounded-sm border border-water bg-water px-4 text-sm font-semibold text-card disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!canSave}
            onClick={save}
            title={count && !reviewer.trim() ? "Type the reviewer's name" : !canSave && !busy ? "Decide at least one item" : undefined}
            data-testid="structure-review-save"
          >
            {busy ? "Running…" : count ? `Save ${count} and reclassify` : "Reclassify"}
          </button>
          {us ? null : (
            <label className="flex items-center gap-1 text-xs" title="ndhazard:classify HABITABLE_RULE: only ND 911 address points and structures an engineer reviewed habitable count in the class">
              <input type="checkbox" checked={rule} onChange={(e) => setRule(e.target.checked)} data-testid="structure-review-rule" />
              Count only 911 points and reviewed structures (habitable_rule = reviewed)
            </label>
          )}
          <button type="button" className="classify-chip" onClick={() => setHelp((h) => !h)} aria-expanded={help}>
            Keyboard shortcuts
          </button>
          <button type="button" className="classify-chip" onClick={download} disabled={!savedRows} data-testid="structure-review-csv" title={savedRows ? undefined : "No saved decision yet"}>
            Download reviewed list (CSV)
          </button>
          <span className="text-xs text-muted">Click a list, then use the keys. Unsaved choices are kept in this browser.</span>
        </div>
        {!us && rule && dam.habitableRule !== "reviewed" ? (
          <p className="mt-1 text-xs text-amber">
            The class will count only ND 911 address points and the structures reviewed habitable here or in QGIS; the rest of the wet NSI and outline
            structures stop counting. The diff after the run shows what that changes.
          </p>
        ) : null}
        {help ? (
          <ul className="mt-1 grid grid-cols-2 gap-x-4 text-xs text-muted sm:grid-cols-3" data-testid="structure-review-keys">
            {SHORTCUTS.filter(([k]) => !us || !["H", "M", "D", "P", "U"].includes(k)).map(([k, what]) => (
              <li key={k}>
                <kbd className="font-mono text-ink">{k}</kbd> {what}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  }
}

/** Saved decisions no structure of the latest classify result is at, with a way to remove them at the next save. */
function Orphans({ list, clear, setClear }: { list: ReviewList; clear: string[]; setClear: (f: (c: string[]) => string[]) => void }) {
  const [open, setOpen] = useState(false);
  const unexpected = list.orphans.filter((o) => !o.expected);
  const toggle = (o: Orphan) => setClear((c) => (c.includes(o.key) ? c.filter((k) => k !== o.key) : [...c, o.key]));
  return (
    <div className={"mt-2 rounded-sm border p-2 text-xs " + (unexpected.length ? "border-amber bg-sand" : "border-line")} data-testid="structure-review-orphans">
      <p>
        {unexpected.length ? (
          <b className="text-amber">
            {unexpected.length} saved decision{unexpected.length === 1 ? "" : "s"} match{unexpected.length === 1 ? "es" : ""} no structure in the latest
            classify result
          </b>
        ) : null}
        {unexpected.length && list.orphans.length > unexpected.length ? "; " : ""}
        {list.orphans.length > unexpected.length
          ? `${list.orphans.length - unexpected.length} not-habitable decision${list.orphans.length - unexpected.length === 1 ? "" : "s"} (Hazard leaves those structures out of its layer)`
          : ""}
        .{" "}
        {unexpected.length ? "Classify applies them to nothing: the structure may be dry now, moved or gone. " : ""}
        <button type="button" className="underline" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? "Hide" : "Show"}
        </button>
      </p>
      {open ? (
        <ul className="mt-1 max-h-40 space-y-0.5 overflow-auto">
          {list.orphans.map((o) => (
            <li key={o.key} className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={clear.includes(o.key)} onChange={() => toggle(o)} disabled={list.profile === "nd" && !o.at} />
                Remove at save
              </label>
              <span>
                {o.structId ? `structure ${o.structId}` : "structure"}
                {o.at ? ` at ${o.at[1].toFixed(5)}, ${o.at[0].toFixed(5)}` : ""}: {decisionText(o.decision)}
                {o.decision.note ? ` (“${o.decision.note}”)` : ""} by {o.decision.reviewer || "—"} on {o.decision.date || "—"}
                {o.decision.savedBy === "qgis" ? " · QGIS" : o.decision.savedBy === "desk" ? " · desk" : ""}
                {o.expected ? " · not habitable" : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
