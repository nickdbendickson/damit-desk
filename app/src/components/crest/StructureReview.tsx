/**
 * Structure Review (North Dakota profile, 2026-11-30): after Classify, the wet structures that need an engineer's look,
 * worst first, each zoomed on aerial imagery, with a habitable yes / no, type, persons and note decision, and Save and
 * re-run, which writes the decisions through DamSafety Hazard's review code into the dam's
 * outputs/Structure_Review_Decisions.csv (the same file QGIS's Review tab uses), runs Classify again and shows the
 * class, LIJ and counts before and after. Road and rail review, moving points and merging reviews stay in QGIS.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ClientOnly } from "./ClientOnly";
import type { DashPoint } from "./DashboardMap";
import { crestApiHeaders, hasDesktopServer } from "@/lib/crest/desktop-server";
import { JOB_LABEL, requestJob, useJobStatus } from "@/lib/crest/job-status";
import { useReceptorFocus } from "@/lib/crest/receptor-focus";
import {
  compareRows,
  draftKey,
  decisionsToSend,
  decisionText,
  draftChanged,
  draftComplete,
  keyAction,
  KIND_LABEL,
  nextOpen,
  parsePersons,
  parseReviewList,
  reviewable,
  setHabitable,
  setKind,
  setPendingReview,
  SHORTCUTS,
  startDraft,
  useReviewOutcome,
  type Draft,
  type Kind,
  type ReviewList,
  type ReviewRow,
} from "@/lib/crest/structure-review";
import type { Analysis, DamRecord } from "@/lib/crest/types";

const DashboardMap = lazy(() => import("./DashboardMap").then((m) => ({ default: m.DashboardMap })));

const GROUP_COLOR: Record<ReviewRow["group"], string> = { 1: "#B91C1C", 2: "#B45309", 3: "#6B7280", 4: "#15803D" };
const n = (v: number | null, d = 1) => (v == null ? "—" : v.toLocaleString("en-US", { maximumFractionDigits: d }));
const REVIEWER_KEY = "damit-desk.reviewer";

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

type Load = { key: string; state: "loading" | "ready" | "error"; list?: ReviewList; error?: string };

function useReviewList(gpkg: string, stamp: string): Load | null {
  const key = gpkg ? `${gpkg}|${stamp}` : "";
  const [load, setLoad] = useState<Load>({ key: "", state: "loading" });
  useEffect(() => {
    if (!key || !hasDesktopServer()) return;
    let live = true;
    fetch(`/api/review/structures?gpkg=${encodeURIComponent(gpkg)}`, { headers: crestApiHeaders() })
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (!r.ok) throw new Error((body && typeof body.error === "string" && body.error) || `HTTP ${r.status}`);
        const list = parseReviewList(body);
        if (!list) throw new Error("the desk server sent no structure list");
        if (live) setLoad({ key, state: "ready", list });
      })
      .catch((e: Error) => live && setLoad({ key, state: "error", error: e.message }));
    return () => {
      live = false;
    };
  }, [key, gpkg]);
  if (!key) return null;
  return load.key === key ? load : { key, state: "loading" };
}

export function StructureReview({ dam, result }: { dam: DamRecord; result: Pick<Analysis, "flood"> }) {
  void result;
  const hr = dam.hazardResult;
  const gpkg = hr?.gpkg ?? "";
  const show = reviewable(hr) && !!gpkg;
  const [open, setOpen] = useState(false);
  const savedAt = useReviewOutcome((s) => (s.outcome?.damId === dam.id ? s.outcome.at : ""));
  // A save re-reads the list (the decisions file changed even when Classify did not finish).
  const load = useReviewList(show && open ? gpkg : "", `${hr?.classifiedAt ?? ""}|${savedAt}`);
  const outcome = useReviewOutcome((s) => s.outcome);
  const last = useJobStatus((s) => s.last);
  const failed = last && last.label === JOB_LABEL["/api/review"] && !last.ok && !last.cancelled ? last : null;
  if (!hr) return null;
  if (!show) {
    return (
      <p className="rounded-md border border-line bg-card p-3 text-xs text-muted" data-testid="structure-review-us">
        Structure Review works on DamSafety Hazard results (the North Dakota profile). DamIT Hazard keeps its habitability
        reviews in habitable_review.json: use damit:reviewhabitable in QGIS for those.
      </p>
    );
  }
  return (
    <section className="rounded-md border border-line bg-card p-4" data-testid="structure-review" aria-labelledby="structure-review-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs tracking-widest text-muted uppercase">After Classify</p>
          <h3 id="structure-review-title" className="text-lg">
            Structure Review
          </h3>
          <p className="max-w-2xl text-sm text-muted">
            Look at each wet structure Hazard could not settle on aerial imagery and say whether people live or work there.
            Decisions go into the dam&apos;s Structure_Review_Decisions.csv, the file QGIS&apos;s Review tab uses, and every
            Classify run applies them. Roads, rail, moving points and merging reviews stay in QGIS.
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
          {open ? "Close review" : "Review structures"}
        </button>
      </div>
      {failed && (!outcome || outcome.damId !== dam.id) ? (
        <p className="mt-3 rounded-sm border border-amber bg-sand p-2 text-sm text-amber" role="status" data-testid="structure-review-failed">
          The last save did not finish: see the log under Run the DamIT plugins below. Your choices are kept here.
        </p>
      ) : null}
      {outcome && outcome.damId === dam.id ? <Outcome outcome={outcome} onClose={() => useReviewOutcome.getState().set(null)} /> : null}
      {open && load?.state === "loading" ? <p className="mt-3 text-sm text-muted">Reading the structures Hazard found…</p> : null}
      {open && load?.state === "error" ? (
        <p className="mt-3 text-sm text-amber" role="status" data-testid="structure-review-error">
          Could not read the structures: {load.error}
        </p>
      ) : null}
      {open && load?.list ? <Review key={load.key} dam={dam} list={load.list} /> : null}
    </section>
  );
}

function Outcome({ outcome, onClose }: { outcome: NonNullable<ReturnType<typeof useReviewOutcome.getState>["outcome"]>; onClose: () => void }) {
  const rows = compareRows(outcome);
  return (
    <div className="mt-3 rounded-sm border-2 border-water bg-paper p-3 text-sm" role="status" data-testid="structure-review-outcome">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">
          Saved {outcome.written} decision{outcome.written === 1 ? "" : "s"}
          {outcome.cleared ? `, removed ${outcome.cleared}` : ""}
          {outcome.reclassified ? " and classified again" : ". Classify did not finish: the figures after are the earlier run's"}
          {outcome.at ? ` (${outcome.at})` : ""}.
        </p>
        <button type="button" className="classify-chip" onClick={onClose}>
          Dismiss
        </button>
      </div>
      {outcome.skipped.length ? (
        <p className="mt-1 text-amber">
          Not saved: structure {outcome.skipped.join(", ")} was not at the same place in the latest classify result. Open the
          review again and decide it there.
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
          {rows.map(([label, b, a, changed]) => (
            <tr key={label} className={"border-b border-line " + (changed ? "font-semibold" : "")}>
              <th scope="row" className="py-1 font-normal">
                {label}
              </th>
              <td className="py-1 text-right tabular-nums">{b}</td>
              <td className={"py-1 text-right tabular-nums " + (changed ? "text-water" : "")}>{a}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-muted [overflow-wrap:anywhere]">Decisions file: {outcome.file}</p>
    </div>
  );
}

function Review({ dam, list }: { dam: DamRecord; list: ReviewList }) {
  const rows = list.rows;
  const [sel, setSel] = useState(0);
  const [drafts, setDrafts] = useState<Record<number, Draft>>(() => {
    const raw = readLocal(draftKey(list.gpkg));
    try {
      const parsed = raw ? (JSON.parse(raw) as Record<number, Draft>) : {};
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  });
  const [reviewer, setReviewer] = useState(() => readLocal(REVIEWER_KEY) || list.reviewer);
  const [help, setHelp] = useState(false);
  const [personsText, setPersonsText] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const personsRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLInputElement>(null);
  const zoomTo = useReceptorFocus((s) => s.zoomTo);
  const busy = useJobStatus((s) => s.busy);
  const row = rows[sel] as ReviewRow | undefined;
  const draft = row ? (drafts[row.id] ?? startDraft(row)) : undefined;

  useEffect(() => writeLocal(draftKey(list.gpkg), Object.keys(drafts).length ? JSON.stringify(drafts) : null), [drafts, list.gpkg]);
  useEffect(() => writeLocal(REVIEWER_KEY, reviewer.trim() || null), [reviewer]);
  useEffect(() => setPersonsText(draft?.persons != null ? String(draft.persons) : ""), [row?.id, draft?.persons]);

  // Selecting a structure zooms the map to it (receptor-focus.ts, which DashboardMap follows).
  useEffect(() => {
    if (!row || (!row.bbox && !row.at)) return;
    const [w, s, e, nn] = row.bbox ?? [row.at![0], row.at![1], row.at![0], row.at![1]];
    zoomTo({ rid: `structure:${row.id}`, name: row.name, bounds: { west: w, south: s, east: e, north: nn }, at: row.at });
    listRef.current?.querySelector(`[data-sid="${row.id}"]`)?.scrollIntoView({ block: "nearest" });
  }, [row, zoomTo]);

  const change = useCallback(
    (f: (d: Draft) => Draft) => {
      if (!row) return;
      setDrafts((all) => ({ ...all, [row.id]: f(all[row.id] ?? startDraft(row)) }));
    },
    [row],
  );
  const undo = useCallback(() => {
    if (!row) return;
    setDrafts((all) => {
      const { [row.id]: _gone, ...rest } = all;
      return rest;
    });
  }, [row]);

  const toSend = useMemo(() => decisionsToSend(rows, drafts), [rows, drafts]);
  const save = useCallback(() => {
    if (!toSend.length || !reviewer.trim() || busy) return;
    // The drafts stay until the decisions are saved (the desk clears them when the job says so: a failed save keeps them).
    setPendingReview({ damId: dam.id, gpkg: list.gpkg, reviewer: reviewer.trim(), decisions: toSend });
    requestJob("/api/review");
    document.getElementById("handoff-panel")?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [toSend, reviewer, busy, dam.id, list.gpkg]);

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
    e.preventDefault();
    if (a.kind === "move") setSel((i) => Math.min(rows.length - 1, Math.max(0, i + a.by)));
    else if (a.kind === "next-open") {
      const j = nextOpen(rows, drafts, sel);
      if (j >= 0) setSel(j);
    } else if (a.kind === "habitable") change((d) => setHabitable(d, a.value));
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
          color: draftComplete(drafts[r.id]) || r.decision ? "#15803D" : GROUP_COLOR[r.group],
          label: `${r.name} · ${n(r.depthFt)} ft · ${r.zone || "—"}`,
        })),
    [rows, drafts],
  );
  const fit = useMemo(() => {
    const pts = rows.filter((r) => r.at).map((r) => r.at!);
    if (!pts.length) return null;
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return { west: Math.min(...xs), south: Math.min(...ys), east: Math.max(...xs), north: Math.max(...ys) };
  }, [rows]);

  const decided = rows.filter((r) => draftComplete(drafts[r.id]) || r.decision).length;
  const groups = [1, 2, 3, 4].map((g) => rows.filter((r) => r.group === g).length);

  if (!rows.length) {
    return (
      <p className="mt-3 text-sm text-muted" data-testid="structure-review-empty">
        Nothing to review: of the {list.wet} wet structures, none is unverified or habitable only by the existing rule.
      </p>
    );
  }

  const btn = "inline-flex h-8 items-center rounded-sm border px-2 text-xs";
  const on = "border-water bg-water text-card";
  const off = "border-line bg-paper";
  return (
    <div className="@container mt-3" onKeyDown={onKey} data-testid="structure-review-body">
      <div className="flex flex-wrap items-end justify-between gap-3 text-xs">
        <p className="text-muted" data-testid="structure-review-counts">
          {list.wet} wet structures, {list.unverified} unverified. To review: {groups[0]} unverified in a high-danger or judgment zone,{" "}
          {groups[1]} habitable by the existing rule only, {groups[2]} other unverified
          {groups[3] ? `; ${groups[3]} already reviewed` : ""}. Decided: {decided} of {rows.length}.
        </p>
        <label className="flex items-center gap-2">
          <span>Reviewer</span>
          <input
            className="h-8 w-44 rounded-sm border border-line bg-paper px-2"
            value={reviewer}
            onChange={(e) => setReviewer(e.target.value)}
            data-testid="structure-review-reviewer"
          />
          <span className="text-muted">· date {new Date().toISOString().slice(0, 10)}</span>
        </label>
      </div>
      {list.decisionsProblem ? <p className="mt-1 text-xs text-amber">The decisions file could not be read ({list.decisionsProblem}); Hazard will not overwrite it.</p> : null}
      <div className="mt-2 grid gap-3 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @4xl:[grid-template-areas:'list_map'_'form_map']">
        <div className="min-w-0 @4xl:[grid-area:list]">
          <div
            ref={listRef}
            tabIndex={0}
            role="listbox"
            aria-label="Structures to review"
            aria-activedescendant={row ? `sr-${row.id}` : undefined}
            className="max-h-[20rem] overflow-auto rounded-sm border border-line focus:outline-2 focus:outline-water"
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
                    Zone
                  </th>
                  <th scope="col" className="px-2 py-1 font-medium">
                    Source
                  </th>
                  <th scope="col" className="px-2 py-1 font-medium">
                    Decision
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const d = drafts[r.id];
                  const pending = draftChanged(r, d) && draftComplete(d);
                  return (
                    <tr
                      key={r.id}
                      id={`sr-${r.id}`}
                      role="option"
                      aria-selected={i === sel}
                      data-sid={r.id}
                      className={"cursor-pointer border-t border-line align-top " + (i === sel ? "bg-sand" : "")}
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
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums">{n(r.depthFt)}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{n(r.velFps)}</td>
                      <td className="px-2 py-1">{r.zone || "—"}</td>
                      <td className="px-2 py-1">{r.sources.join(", ") || "—"}</td>
                      <td className="px-2 py-1">
                        {pending ? <span className="text-water">{decisionText(d)} (to save)</span> : r.decision ? decisionText(r.decision) : <span className="text-muted">—</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        <div className="sr-map relative h-[22rem] min-w-0 @4xl:h-auto @4xl:min-h-[30rem] @4xl:[grid-area:map] overflow-hidden rounded-sm border border-line" data-testid="structure-review-map">
          <ClientOnly fallback={<p className="p-4 text-sm text-muted">Loading the map…</p>}>
            <Suspense fallback={<p className="p-4 text-sm text-muted">Loading the map…</p>}>
              <DashboardMap depth={null} points={points} arrival={[]} hillshade={false} overlays={[]} fit={fit} base="usgs-imagery" focusZoom={17} />
            </Suspense>
          </ClientOnly>
        </div>
        <div className="min-w-0 @4xl:[grid-area:form]">
          {row && draft ? (
            <div className="mt-2 rounded-sm border border-line p-3 text-sm" data-testid="structure-review-form">
              <p className="font-medium">
                {row.name} <span className="text-muted">(structure {row.id})</span>
              </p>
              <p className="text-xs text-muted">
                {row.groupText}. {row.outcome || "—"}
                {row.dangerZone ? ` · ${row.dangerZone}` : ""} · depth {n(row.depthFt)} ft, velocity {n(row.velFps)} ft/s · Hazard: {row.habitable || "—"},{" "}
                {row.acerType || "—"}
                {row.persons != null ? `, ${row.persons} persons` : ""} · sources {row.sources.join(", ") || "—"}
              </p>
              {row.decision ? (
                <p className="text-xs text-muted">
                  Saved: {decisionText(row.decision)}
                  {row.decision.note ? ` (“${row.decision.note}”)` : ""} by {row.decision.reviewer || "—"} on {row.decision.date || "—"}.
                </p>
              ) : null}
              {row.notes ? <p className="text-xs text-muted">Notes: {row.notes}</p> : null}
              {draft.clear ? (
                <p className="mt-2 text-xs text-amber">The saved decision will be removed (U to undo).</p>
              ) : (
                <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label="Decision">
                  <span className="text-xs text-muted">Habitable</span>
                  <button type="button" className={`${btn} ${draft.habitable === "yes" ? on : off}`} aria-pressed={draft.habitable === "yes"} onClick={() => change((d) => setHabitable(d, "yes"))}>
                    Yes (Y)
                  </button>
                  <button type="button" className={`${btn} ${draft.habitable === "no" ? on : off}`} aria-pressed={draft.habitable === "no"} onClick={() => change((d) => setHabitable(d, "no"))}>
                    No (N)
                  </button>
                  <span className="ml-2 text-xs text-muted">Type</span>
                  {(Object.keys(KIND_LABEL) as Exclude<Kind, "">[]).map((k) => (
                    <button
                      key={k}
                      type="button"
                      className={`${btn} ${draft.kind === k ? on : off}`}
                      aria-pressed={draft.kind === k}
                      disabled={draft.habitable === "no"}
                      onClick={() => change((d) => setKind(d, k))}
                    >
                      {KIND_LABEL[k]} ({k === "house" ? "H" : k === "mobile" ? "M" : "D"})
                    </button>
                  ))}
                </div>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                <label className="flex items-center gap-1">
                  Persons (P)
                  <input
                    ref={personsRef}
                    className="h-8 w-20 rounded-sm border border-line bg-paper px-2"
                    inputMode="numeric"
                    placeholder="by rule"
                    disabled={draft.habitable !== "yes" || !!draft.clear}
                    value={personsText}
                    onChange={(e) => {
                      setPersonsText(e.target.value);
                      const v = parsePersons(e.target.value);
                      if (v !== undefined) change((d) => ({ ...d, persons: v }));
                    }}
                    data-testid="structure-review-persons"
                  />
                </label>
                <label className="flex min-w-[14rem] flex-1 items-center gap-1">
                  Note (E)
                  <input
                    ref={noteRef}
                    className="h-8 flex-1 rounded-sm border border-line bg-paper px-2"
                    placeholder="e.g. machine shed on 2024 aerial"
                    maxLength={240}
                    disabled={!!draft.clear}
                    value={draft.note}
                    onChange={(e) => change((d) => ({ ...d, note: e.target.value }))}
                    data-testid="structure-review-note"
                  />
                </label>
              </div>
            </div>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="inline-flex h-10 items-center rounded-sm border border-water bg-water px-4 text-sm font-semibold text-card disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!toSend.length || !reviewer.trim() || busy}
              onClick={save}
              title={!reviewer.trim() ? "Type the reviewer's name" : !toSend.length ? "Decide at least one structure" : undefined}
              data-testid="structure-review-save"
            >
              {busy ? "Running…" : `Save ${toSend.length || ""} and re-run Classify`.replace("  ", " ")}
            </button>
            <button type="button" className="classify-chip" onClick={() => setHelp((h) => !h)} aria-expanded={help}>
              Keyboard shortcuts
            </button>
            <span className="text-xs text-muted">Click the list, then use the keys. Unsaved choices are kept in this browser.</span>
          </div>
          {help ? (
            <ul className="mt-1 grid grid-cols-2 gap-x-4 text-xs text-muted sm:grid-cols-3" data-testid="structure-review-keys">
              {SHORTCUTS.map(([k, what]) => (
                <li key={k}>
                  <kbd className="font-mono text-ink">{k}</kbd> {what}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </div>
  );
}
