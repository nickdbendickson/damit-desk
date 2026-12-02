/** Structure Review: the list of structures to review for a classify result (GET /api/review/structures). */
import { useEffect, useState } from "react";
import { crestApiHeaders, hasDesktopServer } from "@/lib/crest/desktop-server";
import { parseReviewList, type ReviewList } from "@/lib/crest/structure-review";
import { parseJudgmentList, type JudgmentList } from "@/lib/crest/judgment-review";

export type Load = { key: string; state: "loading" | "ready" | "error"; list?: ReviewList; error?: string };

/** The review list of one structures layer, fetched again when the stamp changes (a new classify run or a save). */
export function useReviewList(gpkg: string, stamp: string): Load | null {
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

export type JudgmentLoad = { key: string; state: "loading" | "ready" | "error"; list?: JudgmentList; error?: string };

/** The judgment items of one ND classify result (GET /api/review/judgment), fetched again when the stamp changes. nid:
 * the dam being classified, so the server can mark it when Hazard lists it as a dam in series. */
export function useJudgmentList(gpkg: string, stamp: string, nid: string): JudgmentLoad | null {
  const key = gpkg ? `${gpkg}|${stamp}|${nid}` : "";
  const [load, setLoad] = useState<JudgmentLoad>({ key: "", state: "loading" });
  useEffect(() => {
    if (!key || !hasDesktopServer()) return;
    let live = true;
    fetch(`/api/review/judgment?gpkg=${encodeURIComponent(gpkg)}&nid=${encodeURIComponent(nid)}`, { headers: crestApiHeaders() })
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (!r.ok) throw new Error((body && typeof body.error === "string" && body.error) || `HTTP ${r.status}`);
        const list = parseJudgmentList(body);
        if (!list) throw new Error("the desk server sent no judgment items");
        if (live) setLoad({ key, state: "ready", list });
      })
      .catch((e: Error) => live && setLoad({ key, state: "error", error: e.message }));
    return () => {
      live = false;
    };
  }, [key, gpkg, nid]);
  if (!key) return null;
  return load.key === key ? load : { key, state: "loading" };
}
