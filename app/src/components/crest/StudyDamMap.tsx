/**
 * New study, "Which dam?": click the dam on the map. The inventory dams in view show as dots; a click picks the
 * nearest one within 1.5 km (study.ts nearestDam), else the clicked point becomes a new dam's location. Client-only
 * (Leaflet), loaded lazily by NewStudy.tsx.
 */
import { useEffect, useMemo, useState } from "react";
import { CircleMarker, LayersControl, MapContainer, Marker, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import iconRetinaUrl from "leaflet/dist/images/marker-icon-2x.png";
import iconUrl from "leaflet/dist/images/marker-icon.png";
import shadowUrl from "leaflet/dist/images/marker-shadow.png";
import { WheelAfterClick } from "./map-wheel";
import { basemaps } from "@/lib/crest/basemap";
import { ND_CENTER } from "@/lib/crest/mapview";
import { damsInView } from "@/lib/crest/study";

const LAYERS = basemaps(import.meta.env);
delete (L.Icon.Default.prototype as unknown as { _getIconUrl?: unknown })._getIconUrl;
L.Icon.Default.mergeOptions({ iconRetinaUrl, iconUrl, shadowUrl });

export type MapDam = { nid: string; name: string | null; lat: number | null; lon: number | null };

const r5 = (v: number) => Math.round(v * 1e5) / 1e5;

/** Dots appear from this zoom on (a whole state of dots is unreadable and slow). */
const DOTS_ZOOM = 10;

function Watch({ onClick, onView }: { onClick: (lat: number, lon: number) => void; onView: (box: [number, number, number, number], zoom: number) => void }) {
  const map = useMapEvents({
    click: (e) => onClick(r5(e.latlng.lat), r5(e.latlng.lng)),
    moveend: () => report(),
    zoomend: () => report(),
  });
  const report = () => {
    const b = map.getBounds();
    onView([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], map.getZoom());
  };
  useEffect(report, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function Follow({ at }: { at: [number, number] | null }) {
  const map = useMap();
  useEffect(() => {
    if (at && !map.getBounds().contains(at)) map.setView(at, Math.max(map.getZoom(), 14));
  }, [map, at]);
  return null;
}

export function StudyDamMap({
  dams,
  at,
  pickedNid,
  onClick,
  onDam,
}: {
  dams: readonly MapDam[];
  at: [number, number] | null;
  pickedNid: string | null;
  onClick: (lat: number, lon: number) => void;
  onDam: (nid: string) => void;
}) {
  const [start] = useState(() => ({ center: at ?? ND_CENTER, zoom: at ? 14 : 7 }));
  const [view, setView] = useState<{ box: [number, number, number, number]; zoom: number } | null>(null);
  const shown = useMemo(() => (view && view.zoom >= DOTS_ZOOM ? damsInView(dams, view.box) : []), [dams, view]);
  return (
    <div style={{ height: 360, width: "100%", borderRadius: 8, overflow: "hidden", border: "1px solid var(--border)", cursor: "crosshair" }} data-testid="study-dam-map">
      <MapContainer center={start.center} zoom={start.zoom} style={{ height: "100%", width: "100%" }}>
        <LayersControl position="topright">
          {LAYERS.map((b, i) => (
            <LayersControl.BaseLayer key={b.id} name={b.name} checked={i === 0}>
              <TileLayer url={b.url} attribution={b.attribution} maxZoom={19} maxNativeZoom={b.maxZoom} />
            </LayersControl.BaseLayer>
          ))}
        </LayersControl>
        <WheelAfterClick />
        <Watch onClick={onClick} onView={(box, zoom) => setView({ box, zoom })} />
        <Follow at={at} />
        {shown.map((d) => (
          <CircleMarker
            key={d.nid}
            center={[d.lat!, d.lon!]}
            radius={d.nid === pickedNid ? 9 : 6}
            pathOptions={{ color: d.nid === pickedNid ? "#B91C1C" : "#1D4ED8", weight: 2, fillOpacity: 0.6 }}
            eventHandlers={{
              click: (e) => {
                L.DomEvent.stopPropagation(e);
                onDam(d.nid);
              },
            }}
          >
            <Tooltip>{d.name && !d.name.includes(d.nid) ? `${d.name} (${d.nid})` : (d.name ?? d.nid)}</Tooltip>
          </CircleMarker>
        ))}
        {at ? <Marker position={at} /> : null}
      </MapContainer>
    </div>
  );
}
