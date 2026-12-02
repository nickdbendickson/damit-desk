/** Structure Review map: the flood depth around the selected item (GET /api/review/depth), as an image overlay. */
import { useEffect, useState } from "react";
import type { Overlay } from "./ResultsMap";
import { crestApiHeaders, hasDesktopServer } from "@/lib/crest/desktop-server";
import { depthImage, depthWindow } from "@/lib/crest/review-depth";

export type DepthLoad = { state: "off" | "loading" | "ready" | "error"; overlays: Overlay[]; error?: string; unit: string };

/** The flood depth around the selected structure, from the raster classify read (GET /api/review/depth). */
export function useDepthOverlay(gpkg: string, depthPath: string, at: [number, number] | null): DepthLoad {
  const [load, setLoad] = useState<DepthLoad & { key: string }>({ key: "", state: "off", overlays: [], unit: "" });
  const win = at ? depthWindow(at) : null;
  const key = gpkg && win ? `${gpkg}|${win.bbox.join(",")}` : "";
  useEffect(() => {
    if (!key || !win || !hasDesktopServer()) return;
    let live = true;
    const q = new URLSearchParams({ gpkg, bbox: win.bbox.join(","), w: String(win.w), h: String(win.h), cell: "1" });
    if (depthPath) q.set("depth", depthPath);
    fetch(`/api/review/depth?${q}`, { headers: crestApiHeaders() })
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (!r.ok) throw new Error((body && typeof body.error === "string" && body.error) || `HTTP ${r.status}`);
        const img = depthImage(body);
        if (!img) throw new Error("the desk server sent no depth");
        if (live) setLoad({ key, state: "ready", overlays: img.url ? [{ url: img.url, bounds: img.bounds, opacity: 0.5 }] : [], unit: img.unit });
      })
      .catch((e: Error) => live && setLoad({ key, state: "error", overlays: [], error: e.message, unit: "" }));
    return () => {
      live = false;
    };
    // win is derived from key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, depthPath]);
  if (!key) return { state: "off", overlays: [], unit: "" };
  return load.key === key ? load : { state: "loading", overlays: [], unit: "" };
}
