import { useEffect, useRef } from "react";
import { LayersControl, MapContainer, TileLayer, useMap } from "react-leaflet";
import L from "leaflet";
import { extentLine, openEdgeLine } from "./extent-layer";
import { layerKey, mountFloodLayer } from "./flood-layer";
import "leaflet/dist/leaflet.css";
import { WheelAfterClick } from "./map-wheel";
import { basemaps, referenceOverlays } from "@/lib/crest/basemap";
import { useProfile, type DeskProfile } from "@/lib/crest/profile";
import { ArcgisExportLayer } from "./arcgis-export-layer";
import { HILLSHADE_URL } from "@/lib/crest/dashboard";
import type { FloodStrip } from "@/lib/crest/floodstrip";
import { ND_CENTER } from "@/lib/crest/mapview";
import type { Bounds, Overlay } from "./ResultsMap";
import { escHtml } from "@/lib/crest/esc-html";
import { useReceptorFocus } from "@/lib/crest/receptor-focus";

const PANE = "crest-dash";
const ND_ZOOM = 6;

export type DashPoint = {
  id: string;
  name: string;
  lon: number;
  lat: number;
  color: string;
  label?: string;
  ring?: boolean;
  /** One of the receptors the class rests on (class-drivers.ts): drawn larger with a heavy outline. */
  driver?: boolean;
};

/** A footprint or a line drawn over the points (the Structure Review map: the selected structure's outline, a rail
 * stretch). points are [lon, lat]; closed = a polygon. */
export type DashShape = { id: string; points: [number, number][]; closed: boolean; color: string; weight?: number };

type Props = {
  depth: FloodStrip | null;
  points: DashPoint[];
  /** The receptors damit:classify judged (small dots by class), under the desk's own points. */
  classify?: DashPoint[];
  arrival: { id: string; lon: number; lat: number; text: string }[];
  hillshade: boolean;
  overlays: Overlay[];
  /**
   * An inundation outline to draw as a line only (the flood extent around the depth bands), no fill, so it reads over
   * the aerial. The Structure Review map passes the dam's terrain outline; the Dashboard uses `depth` instead, which
   * draws the filled bands with the same line.
   */
  outline?: FloodStrip | null;
  fit: Bounds | null;
  /** Click a receptor dot: open it in the receptor inspector (ReceptorInspector.tsx). */
  onPick?: (id: string, source: "desk" | "classify") => void;
  /** The basemap shown first (basemap.ts id); the first one when absent. The Structure Review map opens on imagery. */
  base?: string;
  /** The desk profile, which picks the sharp aerial and the roads/rail overlay. Defaults to the desk's own profile. */
  profile?: DeskProfile;
  /** The map's focus zoom (receptor-focus.ts) goes this close; 17 by default. */
  focusZoom?: number;
  /**
   * The guided setup's map: the dam it is for. With nothing to fit, this map goes back to North Dakota when the dam
   * changes or its location is cleared, and it does not follow the receptor focus, which may be another dam's.
   */
  home?: string;
  /** Outlines and lines drawn above the depth (DashShape). */
  shapes?: DashShape[];
};

const NO_SHAPES: DashShape[] = [];

const ll = (b: Bounds) => L.latLngBounds([b.south, b.west], [b.north, b.east]);

function Fit({ fit, home }: { fit: Bounds | null; home?: string }) {
  const map = useMap();
  const key = fit
    ? `${fit.west.toFixed(4)},${fit.south.toFixed(4)},${fit.east.toFixed(4)},${fit.north.toFixed(4)}`
    : "";
  useEffect(() => {
    if (fit) map.fitBounds(ll(fit), { padding: [16, 16], maxZoom: 15 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key]);
  useEffect(() => {
    if (home && !key) map.setView(ND_CENTER, ND_ZOOM);
  }, [map, home, key]);
  return null;
}

/** Click-to-zoom from the classify receptor tables (receptor-focus.ts): zoom to the receptor and mark it. */
function FocusReceptor({ maxZoom = 17 }: { maxZoom?: number }) {
  const map = useMap();
  const focus = useReceptorFocus((s) => s.focus);
  useEffect(() => {
    if (!focus) return;
    const b = focus.bounds;
    map.fitBounds(ll(b), { padding: [24, 24], maxZoom });
    const at: [number, number] = focus.at ? [focus.at[1], focus.at[0]] : [(b.south + b.north) / 2, (b.west + b.east) / 2];
    const ring = L.circleMarker(at, { radius: 12, color: "#B91C1C", weight: 3, fill: false, interactive: false })
      .bindTooltip(escHtml(focus.name), { permanent: true, direction: "top", offset: [0, -10] })
      .addTo(map);
    return () => {
      ring.remove();
    };
  }, [map, focus, maxZoom]);
  return null;
}

/** Redraw the tiles when the map's box changes size (Hide side panels, a panel opening beside it). */
function KeepSized() {
  const map = useMap();
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, [map]);
  return null;
}

function ensurePane(map: L.Map) {
  if (!map.getPane(PANE)) {
    const pane = map.createPane(PANE);
    pane.style.zIndex = "350";
    pane.style.pointerEvents = "none";
  }
}

/** Each toggle is its own Leaflet group, so turning one off never redraws another (acceptance B1). */
function Group({ build, deps }: { build: (pane: string) => L.Layer | null; deps: unknown[] }) {
  const map = useMap();
  useEffect(() => {
    ensurePane(map);
    const layer = build(PANE);
    layer?.addTo(map);
    return () => {
      layer?.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, ...deps]);
  return null;
}

/**
 * The depth layer: the bands on the shared canvas, simplified to the zoom (flood-layer.ts), plus the extent line.
 * Keyed on the layer's content, so the same layer re-derived as a new object is not redrawn.
 */
function DepthLayer({ depth }: { depth: FloodStrip | null }) {
  const map = useMap();
  const key = depth ? layerKey(depth) : "";
  const ref = useRef(depth);
  ref.current = depth;
  useEffect(() => {
    ensurePane(map);
    const fc = ref.current;
    if (!fc) return;
    const mounted = mountFloodLayer(map, fc, {
      pane: PANE,
      style: (f) => ({
        stroke: false,
        fill: true,
        fillColor: (f?.properties as { color?: string } | undefined)?.color ?? "#2a7fbf",
        fillOpacity: 0.6,
      }),
    });
    const edge = extentLine(fc, PANE)?.addTo(map) ?? null;
    const open = openEdgeLine(fc, PANE)?.addTo(map) ?? null;
    return () => {
      mounted.remove();
      edge?.remove();
      open?.remove();
    };
  }, [map, key]);
  return null;
}

export function DashboardMap({ depth, points, classify = [], arrival, hillshade, overlays, outline, fit, base, profile: profileProp, focusZoom, home, onPick, shapes = NO_SHAPES }: Props) {
  const storeProfile = useProfile((s) => s.profile);
  const profile = profileProp ?? storeProfile;
  const LAYERS = basemaps(import.meta.env, profile);
  const OVERLAYS = referenceOverlays(import.meta.env, profile);
  const first = base && LAYERS.some((b) => b.id === base) ? base : LAYERS[0].id;
  // The groups below are rebuilt only when their points change, so the click handler is read through a ref.
  const pick = useRef(onPick);
  pick.current = onPick;
  return (
    <MapContainer center={ND_CENTER} zoom={ND_ZOOM} className="dash-leaflet" scrollWheelZoom={false} preferCanvas>
      <WheelAfterClick />
      <LayersControl position="topright">
        {LAYERS.map((b) => (
          <LayersControl.BaseLayer key={b.id} name={b.name} checked={b.id === first}>
            <TileLayer url={b.url} attribution={b.attribution} maxZoom={b.maxZoom} maxNativeZoom={b.maxNativeZoom} />
          </LayersControl.BaseLayer>
        ))}
        {OVERLAYS.map((o) => (
          <LayersControl.Overlay key={o.id} name={o.name} checked>
            {o.kind === "arcgis-export" ? (
              <ArcgisExportLayer baseUrl={o.url} attribution={o.attribution} maxZoom={o.maxZoom} maxNativeZoom={o.maxNativeZoom} zIndex={250} />
            ) : (
              <TileLayer url={o.url} attribution={o.attribution} maxZoom={o.maxZoom} maxNativeZoom={o.maxNativeZoom} zIndex={250} />
            )}
          </LayersControl.Overlay>
        ))}
      </LayersControl>
      {hillshade ? (
        <TileLayer
          url={HILLSHADE_URL}
          opacity={0.45}
          zIndex={300}
          attribution="Hillshade: USGS The National Map"
        />
      ) : null}
      <Group
        deps={[overlays]}
        build={(pane) => {
          if (!overlays.length) return null;
          const g = L.featureGroup();
          for (const o of overlays)
            g.addLayer(
              L.imageOverlay(o.url, ll(o.bounds), {
                pane,
                opacity: o.opacity ?? 0.6,
                interactive: false,
              }),
            );
          return g;
        }}
      />
      <DepthLayer depth={depth} />
      <Group
        deps={[outline]}
        build={(pane) => {
          if (!outline) return null;
          const g = L.featureGroup();
          const edge = extentLine(outline, pane);
          if (edge) g.addLayer(edge);
          const open = openEdgeLine(outline, pane);
          if (open) g.addLayer(open);
          return g.getLayers().length ? g : null;
        }}
      />
      <Group
        deps={[classify]}
        build={() => {
          if (!classify.length) return null;
          const g = L.featureGroup();
          for (const p of classify) {
            const m = L.circleMarker([p.lat, p.lon], {
              radius: p.driver ? 6 : 4,
              color: "#111",
              weight: p.driver ? 3 : 1,
              fillColor: p.color,
              fillOpacity: 0.9,
            });
            m.bindTooltip(escHtml(p.label ?? p.name), { direction: "top" });
            m.on("click", () => pick.current?.(p.id, "classify"));
            g.addLayer(m);
          }
          return g;
        }}
      />
      <Group
        deps={[points]}
        build={() => {
          if (!points.length) return null;
          const g = L.featureGroup();
          for (const p of points) {
            const m = L.circleMarker([p.lat, p.lon], {
              radius: p.driver ? 8 : 6,
              color: p.ring ? p.color : "#111",
              weight: p.driver ? 3.5 : 2,
              fillColor: p.color,
              fillOpacity: p.ring ? 0.15 : 0.95,
            });
            m.bindTooltip(escHtml(p.label ?? p.name), { direction: "top" });
            m.on("click", () => pick.current?.(p.id, "desk"));
            g.addLayer(m);
          }
          return g;
        }}
      />
      <Group
        deps={[shapes]}
        build={() => {
          if (!shapes.length) return null;
          const g = L.featureGroup();
          for (const sh of shapes) {
            if (sh.points.length < (sh.closed ? 3 : 2)) continue;
            const ll2 = sh.points.map(([lon, lat]) => [lat, lon] as [number, number]);
            const style = { color: sh.color, weight: sh.weight ?? 3, interactive: false, fill: sh.closed, fillOpacity: 0.08 };
            g.addLayer(sh.closed ? L.polygon(ll2, style) : L.polyline(ll2, style));
          }
          return g.getLayers().length ? g : null;
        }}
      />
      <Group
        deps={[arrival]}
        build={() => {
          if (!arrival.length) return null;
          const g = L.featureGroup();
          for (const a of arrival)
            g.addLayer(
              L.marker([a.lat, a.lon], {
                interactive: false,
                icon: L.divIcon({
                  className: "dash-arrival",
                  html: escHtml(a.text),
                  iconSize: undefined as unknown as L.PointExpression,
                  iconAnchor: [-8, 22],
                }),
              }),
            );
          return g;
        }}
      />
      <Fit fit={fit} home={home} />
      {home ? null : <FocusReceptor maxZoom={focusZoom} />}
      <KeepSized />
    </MapContainer>
  );
}
