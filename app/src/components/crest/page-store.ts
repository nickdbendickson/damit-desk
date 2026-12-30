/**
 * Which part of the Report step is on screen, and the view last used on each page (lib/crest/pages.ts), for each dam:
 * a record keeps its own step (store.ts stepByDam), so its part is kept by dam too, or a dam left on the Report would
 * come back on whichever part another dam was using. Desk state for this window only: nothing here is saved.
 */
import { create } from "zustand";

import { openView, pageFor, type PageId, type PageView, type ReportPart } from "@/lib/crest/pages";
import { useDesk } from "@/lib/crest/store";
import type { DamRecord } from "@/lib/crest/types";

type DamViews = { part: ReportPart; last: Partial<Record<PageId, string>> };

const FRESH: DamViews = { part: "run", last: {} };

export const usePageStore = create<{ byDam: Record<string, DamViews> }>(() => ({ byDam: {} }));

const active = () => useDesk.getState().activeId;
const viewsOf = (id: string): DamViews => usePageStore.getState().byDam[id] ?? FRESH;
const put = (id: string, next: DamViews) => usePageStore.setState((s) => ({ byDam: { ...s.byDam, [id]: next } }));

/** The part of the Report step the open dam is on. */
export function useReportPart(): ReportPart {
  const id = useDesk((s) => s.activeId);
  return usePageStore((s) => s.byDam[id]?.part ?? FRESH.part);
}

/** Note the view on screen as the one last used on its page, for the open dam. */
export function rememberView(page: PageId, key: string): void {
  const id = active();
  const v = viewsOf(id);
  if (v.last[page] !== key) put(id, { ...v, last: { ...v.last, [page]: key } });
}

/** Show one view: its step, and on the Report step its part. */
export function showView(v: PageView): void {
  const id = active();
  const now = viewsOf(id);
  const part = v.part ?? now.part;
  put(id, { part, last: { ...now.last, [pageFor(v.step, part)]: v.key } });
  useDesk.getState().setStep(v.step);
}

/** Open a page on the view the open dam last used there. */
export function showPage(id: PageId, dam: DamRecord): void {
  showView(openView(id, dam, viewsOf(active()).last[id]));
}

/** The Report step on one of its parts (Run, the class and its receptors, the report). */
export function showReportPart(part: ReportPart): void {
  const id = active();
  put(id, { ...viewsOf(id), part });
  useDesk.getState().setStep("report");
}
