/**
 * Judgment items (North Dakota profile, beside Structure Review): rail stretches, dams in series, bridges / culverts and
 * lone 911 points from the ndhazard:classify run, one at a time on the aerial, with a choice per kind, a note and the
 * keys (judgment-review.ts). Saved with Save and reclassify (StructureReview.tsx): rail and bridges into Hazard's
 * Facility_Review_Decisions.csv, dams in series into the desk's reviews/judgment_reviews.json, lone 911 points as
 * structure decisions.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { DashPoint, DashShape } from "./DashboardMap";
import { ReviewMap } from "./ReviewMap";
import { useDepthOverlay } from "./use-review-depth";
import type { FloodStrip } from "@/lib/crest/floodstrip";
import { useReceptorFocus } from "@/lib/crest/receptor-focus";
import {
  CHOICES,
  draftOf,
  judgmentChanged,
  judgmentComplete,
  judgmentKey,
  judgmentText,
  KIND_PLURAL,
  KIND_TEXT,
  kindCounts,
  nextOpenJudgment,
  parseTrains,
  startJudgment,
  type JudgmentDecisionCode,
  type JudgmentDraft,
  type JudgmentDrafts,
  type JudgmentItem,
  type JudgmentKind,
  type JudgmentList,
} from "@/lib/crest/judgment-review";

const n = (v: number | null, d = 1) => (v == null ? "—" : v.toLocaleString("en-US", { maximumFractionDigits: d }));
const KIND_COLOR: Record<JudgmentKind, string> = { rail: "#B91C1C", dam: "#7C3AED", crossing: "#B45309", lone911: "#0369A1" };

/** One line of what Hazard found about an item. */
function facts(it: JudgmentItem): string {
  switch (it.kind) {
    case "rail":
      return `${it.ndClass || "—"} · ${it.trains != null ? `${n(it.trains, 0)} trains/day` : "trains/day unknown"}${it.passenger ? " · passenger" : ""} · depth ${n(it.depthFt)} ft${it.freeboardFt != null ? ` (crown ${it.freeboardFt < 0 ? `${n(-it.freeboardFt)} ft under water` : `${n(it.freeboardFt)} ft above`})` : ""}`;
    case "crossing":
      return `${it.category || "—"}${it.crosses ? ` over ${it.crosses}` : ""} · ADT ${n(it.adt, 0)} · depth ${n(it.depthFt)} ft${it.channelFt != null ? `, ${n(it.channelFt)} ft in the channel` : ""}`;
    case "dam":
      return `${it.nid || "no NID id"} · ${it.hazard || "—"} hazard · depth at the dam ${n(it.depthFt)} ft`;
    case "lone911":
      return `${it.habitable || "—"} by Hazard · depth ${n(it.depthFt)} ft · 911 record ${it.date911 || "date unknown"}`;
  }
}

export function JudgmentReview({
  list,
  drafts,
  setDrafts,
  lone911Of,
  setLone911,
  depthGpkg,
  depthPath,
  outline,
  onSave,
}: {
  list: JudgmentList;
  drafts: JudgmentDrafts;
  setDrafts: (f: (d: JudgmentDrafts) => JudgmentDrafts) => void;
  /** A lone 911 point's choice when its structure is on the structure list (the decision lives there), else undefined. */
  lone911Of: (it: JudgmentItem) => "built" | "notbuilt" | "" | undefined;
  setLone911: (it: JudgmentItem, code: "built" | "notbuilt" | "") => boolean;
  depthGpkg: string;
  depthPath: string;
  outline: FloodStrip | null;
  onSave: () => void;
}) {
  const [kind, setKind] = useState<JudgmentKind | "">("");
  const items = useMemo(() => (kind ? list.items.filter((i) => i.kind === kind) : list.items), [list.items, kind]);
  const [sel, setSel] = useState(0);
  const [depthOn, setDepthOn] = useState(false);
  const [trainsText, setTrainsText] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLInputElement>(null);
  const trainsRef = useRef<HTMLInputElement>(null);
  const zoomTo = useReceptorFocus((s) => s.zoomTo);
  const item = items[Math.min(sel, items.length - 1)] as JudgmentItem | undefined;

  /** The effective draft, with a lone 911 point read from its structure decision. */
  const effective = (it: JudgmentItem): JudgmentDraft => {
    if (it.kind === "lone911") {
      const v = lone911Of(it);
      if (v !== undefined) return { ...draftOf(it, drafts), decision: v };
    }
    return draftOf(it, drafts);
  };
  const draft = item ? effective(item) : undefined;
  const depth = useDepthOverlay(depthOn ? depthGpkg : "", depthPath, item?.at ?? null);

  useEffect(() => setSel(0), [kind]);
  useEffect(() => setTrainsText(draft?.decision === "trains" && draft.value != null ? String(draft.value) : item?.trains != null ? String(item.trains) : ""), [item?.key, draft?.decision, draft?.value, item?.trains]);
  useEffect(() => {
    if (!item?.at) return;
    const pts = item.line.length ? item.line : [item.at];
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    zoomTo({ rid: `judgment:${item.key}`, name: item.name, bounds: { west: Math.min(...xs), south: Math.min(...ys), east: Math.max(...xs), north: Math.max(...ys) }, at: item.at });
    listRef.current?.querySelector(`[data-jid="${CSS.escape(item.key)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [item, zoomTo]);

  const choose = (it: JudgmentItem, code: JudgmentDecisionCode | "", value: number | null = null) => {
    if (it.kind === "lone911" && setLone911(it, code === "built" || code === "notbuilt" ? code : "")) return;
    setDrafts((all) => ({ ...all, [it.key]: { ...(all[it.key] ?? startJudgment(it)), decision: code, value } }));
  };
  const setNote = (it: JudgmentItem, note: string) => setDrafts((all) => ({ ...all, [it.key]: { ...(all[it.key] ?? startJudgment(it)), note } }));
  const undo = (it: JudgmentItem) => {
    if (it.kind === "lone911") setLone911(it, "");
    setDrafts((all) => {
      const { [it.key]: _gone, ...rest } = all;
      return rest;
    });
  };

  const onKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT") {
      if (e.key === "Escape" || e.key === "Enter") {
        e.preventDefault();
        listRef.current?.focus();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        onSave();
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      return onSave();
    }
    const a = judgmentKey(item, e);
    if (!a || !items.length) return;
    e.preventDefault();
    if (a.kind === "move") setSel((i) => Math.min(items.length - 1, Math.max(0, i + a.by)));
    else if (a.kind === "next-open") {
      const j = nextOpenJudgment(items, drafts, sel);
      if (j >= 0) setSel(j);
    } else if (a.kind === "note") noteRef.current?.focus();
    else if (a.kind === "trains") trainsRef.current?.focus();
    else if (a.kind === "undo" && item) undo(item);
    else if (a.kind === "choose" && item) choose(item, a.code);
  };

  const points = useMemo<DashPoint[]>(
    () =>
      items
        .filter((i) => i.at)
        .map((i) => ({
          id: i.key,
          name: i.name,
          lon: i.at![0],
          lat: i.at![1],
          color: judgmentComplete(i, effective(i)) ? "#15803D" : KIND_COLOR[i.kind],
          label: `${KIND_TEXT[i.kind]}: ${i.name}`,
        })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- effective reads drafts and lone911Of
    [items, drafts, lone911Of],
  );
  const shapes = useMemo<DashShape[]>(
    () => (item && item.line.length ? [{ id: item.key, points: item.line, closed: item.kind === "lone911", color: "#FACC15", weight: item.kind === "rail" ? 6 : 3 }] : []),
    [item],
  );
  const fit = useMemo(() => {
    const pts = list.items.flatMap((i) => (i.at ? [i.at] : []));
    if (!pts.length) return null;
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return { west: Math.min(...xs), south: Math.min(...ys), east: Math.max(...xs), north: Math.max(...ys) };
  }, [list.items]);
  const counts = kindCounts(list.items, drafts);

  if (!list.items.length) {
    return (
      <p className="mt-3 text-sm text-muted" data-testid="judgment-review-empty">
        No rail stretches, dams in series, bridges or lone 911 points in this classify result&apos;s flood.
      </p>
    );
  }
  const btn = "inline-flex h-8 items-center rounded-sm border px-2 text-xs";
  const on = "border-water bg-water text-card";
  const off = "border-line bg-paper";
  return (
    <div className="mt-2" onKeyDown={onKey} data-testid="judgment-review">
      {list.problems.length ? <p className="text-xs text-amber">Could not read: {list.problems.join("; ")}. Hazard&apos;s file is left as it is.</p> : null}
      <div className="flex flex-wrap items-center gap-1 text-xs" role="group" aria-label="Show judgment items by kind">
        <button type="button" className={`${btn} ${kind === "" ? on : off}`} aria-pressed={kind === ""} onClick={() => setKind("")}>
          All {list.items.length}
        </button>
        {counts.map(([k, total, done]) => (
          <button key={k} type="button" className={`${btn} ${kind === k ? on : off}`} aria-pressed={kind === k} onClick={() => setKind((x) => (x === k ? "" : k))} data-kind={k}>
            {KIND_PLURAL[k]} {done}/{total}
          </button>
        ))}
      </div>
      <div className="mt-2 grid gap-3 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @4xl:[grid-template-areas:'list_map'_'form_map']">
        <div className="min-w-0 @4xl:[grid-area:list]">
          <div
            ref={listRef}
            tabIndex={0}
            role="listbox"
            aria-label="Judgment items"
            aria-activedescendant={item ? `jr-${item.key}` : undefined}
            className="max-h-[22rem] overflow-auto rounded-sm border border-line focus:outline-2 focus:outline-water"
            data-testid="judgment-review-list"
          >
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-[1] bg-sand">
                <tr>
                  <th scope="col" className="px-2 py-1 font-medium">
                    Item
                  </th>
                  <th scope="col" className="px-2 py-1 text-right font-medium">
                    Depth ft
                  </th>
                  <th scope="col" className="px-2 py-1 font-medium">
                    Hazard found
                  </th>
                  <th scope="col" className="px-2 py-1 font-medium">
                    Decision
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((it, i) => {
                  const d = effective(it);
                  const pending = judgmentComplete(it, d) && judgmentChanged(it, d);
                  return (
                    <tr
                      key={it.key}
                      id={`jr-${it.key}`}
                      role="option"
                      aria-selected={it === item}
                      data-jid={it.key}
                      className={"cursor-pointer border-t border-line align-top " + (it === item ? "bg-sand" : "")}
                      onClick={() => {
                        setSel(i);
                        listRef.current?.focus();
                      }}
                    >
                      <td className="px-2 py-1">
                        <span aria-hidden="true" className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: KIND_COLOR[it.kind] }} />
                        {it.name}
                        <span className="block text-[11px] text-muted">{KIND_TEXT[it.kind]}</span>
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums">{n(it.depthFt)}</td>
                      <td className="px-2 py-1">{facts(it)}</td>
                      <td className="px-2 py-1">
                        {pending ? (
                          <span className="text-water">
                            {judgmentText(it, d)} {it.auto && !drafts[it.key] && !it.decision ? "(suggested)" : "(to save)"}
                          </span>
                        ) : it.decision?.decision ? (
                          <>
                            {judgmentText(it, it.decision)}
                            <span className="ml-1 rounded-sm border border-line px-1 text-[10px] text-muted">{it.decision.savedBy === "qgis" ? "QGIS" : "Desk"}</span>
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
          </div>
        </div>
        <ReviewMap points={points} shapes={shapes} fit={fit} outline={outline} depthOn={depthOn} setDepthOn={setDepthOn} depth={depth} profile="nd" testid="judgment-review-map" />
        <div className="min-w-0 @4xl:[grid-area:form]">
          {item && draft ? (
            <div className="rounded-sm border border-line p-3 text-sm" data-testid="judgment-review-form">
              <p className="font-medium">
                {item.name} <span className="text-muted">({KIND_TEXT[item.kind].toLowerCase()})</span>
              </p>
              <p className="text-xs text-muted">{facts(item)}</p>
              {item.kind === "rail" && item.trainsSource ? <p className="text-xs text-muted">Trains/day from {item.trainsSource}. {item.basis}</p> : null}
              {item.auto && !item.decision ? <p className="mt-1 text-xs text-water">Suggested: {item.auto.note}</p> : null}
              {item.notes ? <p className="text-xs text-muted [overflow-wrap:anywhere]">Notes: {item.notes}</p> : null}
              {item.decision?.decision ? (
                <p className="text-xs text-muted">
                  Saved{item.decision.savedBy === "qgis" ? " in QGIS" : " in the desk"}: {judgmentText(item, item.decision)}
                  {item.decision.note ? ` (“${item.decision.note}”)` : ""} by {item.decision.reviewer || "—"} on {item.decision.time || item.decision.date || "—"}.
                </p>
              ) : null}
              <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label="Decision">
                {CHOICES[item.kind]
                  .filter((c) => c.code !== "trains")
                  .map((c) => (
                    <button key={c.code} type="button" className={`${btn} ${draft.decision === c.code ? on : off}`} aria-pressed={draft.decision === c.code} onClick={() => choose(item, c.code)}>
                      {c.label} ({c.key})
                    </button>
                  ))}
                {item.kind === "rail" ? (
                  <label className="flex items-center gap-1 text-xs">
                    Trains/day (T)
                    <input
                      ref={trainsRef}
                      className={"h-8 w-20 rounded-sm border bg-paper px-2 " + (draft.decision === "trains" ? "border-water" : "border-line")}
                      inputMode="decimal"
                      value={trainsText}
                      onChange={(e) => {
                        setTrainsText(e.target.value);
                        const v = parseTrains(e.target.value);
                        if (v === undefined) return;
                        if (v == null || v === item.trains) choose(item, "confirm");
                        else choose(item, "trains", v);
                      }}
                      data-testid="judgment-review-trains"
                    />
                  </label>
                ) : null}
              </div>
              <label className="mt-2 flex items-center gap-1 text-xs">
                Note (E)
                <input
                  ref={noteRef}
                  className="h-8 flex-1 rounded-sm border border-line bg-paper px-2"
                  maxLength={240}
                  placeholder={item.kind === "crossing" ? "e.g. deck 4 ft above the WSE on the plans" : item.kind === "rail" ? "e.g. BNSF timetable 2026" : ""}
                  value={draft.note}
                  onChange={(e) => setNote(item, e.target.value)}
                  data-testid="judgment-review-note"
                />
              </label>
            </div>
          ) : null}
          <p className="mt-2 text-xs text-muted">
            Keys: ↑/↓ move, Enter next not decided, the letter on each button chooses, E note, Z undo. Rail and bridges are saved in Hazard&apos;s{" "}
            {list.facilityFile.split(/[\\/]/).pop()}; dams in series in the desk&apos;s {list.deskFile.split(/[\\/]/).slice(-2).join("/")} (Hazard does not read it yet); lone 911 points
            as structure decisions.
          </p>
        </div>
      </div>
    </div>
  );
}
