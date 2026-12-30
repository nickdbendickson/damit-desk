/**
 * Which part of the Report step is on screen, and the view last used on each page (lib/crest/pages.ts). Desk state for
 * this window only: the record keeps its step, not this.
 */
import { create } from "zustand";

import { openView, pageFor, type PageId, type PageView, type ReportPart } from "@/lib/crest/pages";
import { useDesk } from "@/lib/crest/store";
import type { DamRecord } from "@/lib/crest/types";

export const usePageStore = create<{ part: ReportPart; last: Partial<Record<PageId, string>> }>(() => ({ part: "run", last: {} }));

/** Show one view: its step, and on the Report step its part. */
export function showView(v: PageView): void {
  const part = v.part ?? usePageStore.getState().part;
  usePageStore.setState((s) => ({ part, last: { ...s.last, [pageFor(v.step, part)]: v.key } }));
  useDesk.getState().setStep(v.step);
}

/** Open a page on the view last used there. */
export function showPage(id: PageId, dam: DamRecord): void {
  showView(openView(id, dam, usePageStore.getState().last[id]));
}

/** The Report step on one of its parts (Run, the class and its receptors, the report). */
export function showReportPart(part: ReportPart): void {
  usePageStore.setState({ part });
  useDesk.getState().setStep("report");
}
