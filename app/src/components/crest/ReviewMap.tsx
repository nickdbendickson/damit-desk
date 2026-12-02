/**
 * The review screen's map (structures and judgment items): aerial imagery first (the basemap list's "Aerial (high-res)";
 * USGS Imagery and the topo maps stay in the layers control), the items as dots, the selected footprint or rail stretch
 * as an outline, and the flood depth around the selected item as an overlay when it is switched on.
 */
import { lazy, Suspense } from "react";
import { ClientOnly } from "./ClientOnly";
import type { DashPoint, DashShape } from "./DashboardMap";
import type { DepthLoad } from "./use-review-depth";
import type { Bounds } from "./ResultsMap";
import type { FloodStrip } from "@/lib/crest/floodstrip";
import { DEPTH_LEGEND } from "@/lib/crest/review-depth";
import { aerialId } from "@/lib/crest/basemap";
import type { DeskProfile } from "@/lib/crest/profile";

const DashboardMap = lazy(() => import("./DashboardMap").then((m) => ({ default: m.DashboardMap })));

export function ReviewMap({
  points,
  shapes,
  fit,
  outline,
  depthOn,
  setDepthOn,
  depth,
  profile,
  testid = "structure-review-map",
}: {
  points: DashPoint[];
  shapes: DashShape[];
  fit: Bounds | null;
  outline: FloodStrip | null;
  depthOn: boolean;
  setDepthOn: (on: boolean) => void;
  depth: DepthLoad;
  /** The review's desk profile: picks the sharp aerial the map opens on (ND GIS Hub for "nd", Esri for "us"). */
  profile: DeskProfile;
  testid?: string;
}) {
  return (
    <div className="sr-map relative h-[22rem] min-w-0 overflow-hidden rounded-sm border border-line @4xl:h-auto @4xl:min-h-[34rem] @4xl:[grid-area:map]" data-testid={testid}>
      <ClientOnly fallback={<p className="p-4 text-sm text-muted">Loading the map…</p>}>
        <Suspense fallback={<p className="p-4 text-sm text-muted">Loading the map…</p>}>
          <DashboardMap
            depth={null}
            points={points}
            shapes={shapes}
            arrival={[]}
            hillshade={false}
            overlays={depth.overlays}
            outline={outline}
            fit={fit}
            base={aerialId(profile)}
            profile={profile}
            focusZoom={18}
          />
        </Suspense>
      </ClientOnly>
      <div className="absolute bottom-6 left-2 z-[500] max-w-[calc(100%-1rem)] rounded-sm border border-line bg-card/95 px-2 py-1 text-xs shadow-sm" data-testid="structure-review-depth">
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={depthOn} onChange={(e) => setDepthOn(e.target.checked)} data-testid="structure-review-depth-toggle" />
          Flood depth
        </label>
        {depthOn && depth.state === "error" ? <p className="max-w-[14rem] text-amber">{depth.error}</p> : null}
        {depthOn && depth.state === "loading" ? <p className="text-muted">Reading the depth…</p> : null}
        {depthOn && depth.state === "ready" ? (
          <div className="mt-1 flex flex-wrap items-center gap-1" aria-label="Depth legend">
            {DEPTH_LEGEND.map(([label, color]) => (
              <span key={label} className="flex items-center gap-0.5">
                <span className="inline-block h-2 w-3" style={{ background: color }} />
                {label}
              </span>
            ))}
            <span className="basis-full text-muted [overflow-wrap:anywhere]">{depth.unit}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
