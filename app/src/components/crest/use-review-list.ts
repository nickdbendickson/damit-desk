/** Structure Review: the list of structures to review for a classify result (GET /api/review/structures). */
import { useEffect, useState } from "react";
import { crestApiHeaders, hasDesktopServer } from "@/lib/crest/desktop-server";
import { parseReviewList, type ReviewList } from "@/lib/crest/structure-review";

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
