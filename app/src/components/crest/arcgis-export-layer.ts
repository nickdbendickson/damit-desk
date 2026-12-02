import L from "leaflet";
import { createTileLayerComponent, updateGridLayer } from "@react-leaflet/core";

/** Options for the export layer: the MapServer base URL plus the usual TileLayer options. */
type ExportTileOptions = L.TileLayerOptions & { baseUrl: string };

/**
 * A Leaflet TileLayer for an ArcGIS dynamic MapServer that is NOT pre-cached (so its /tile/{z}/{y}/{x} path is
 * unavailable): each 256-px tile is fetched from the service's /export endpoint as a transparent PNG for that tile's
 * own Web Mercator bbox. Used for the ND GIS Hub All_Transportation overlay (roads + railroads). A cached service
 * would use a plain <TileLayer> with the /tile template instead.
 */
const ArcgisExportTileLayer = L.TileLayer.extend({
  getTileUrl(coords: L.Coords): string {
    const self = this as unknown as L.TileLayer & { options: ExportTileOptions; _map: L.Map | undefined };
    const size = self.getTileSize();
    const nw = coords.scaleBy(size);
    const se = nw.add(size);
    const crs = self._map?.options.crs ?? L.CRS.EPSG3857;
    const a = crs.project(crs.pointToLatLng(nw, coords.z));
    const b = crs.project(crs.pointToLatLng(se, coords.z));
    const bbox = [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)].join(",");
    const base = self.options.baseUrl.replace(/\/+$/, "");
    const px = Math.round(size.x);
    return `${base}/export?bbox=${bbox}&bboxSR=3857&imageSR=3857&size=${px},${px}&format=png32&transparent=true&dpi=96&f=image`;
  },
}) as unknown as { new (url: string, options: ExportTileOptions): L.TileLayer };

export type ArcgisExportLayerProps = {
  baseUrl: string;
  attribution?: string;
  opacity?: number;
  zIndex?: number;
  maxZoom?: number;
  maxNativeZoom?: number;
  minZoom?: number;
};

/** A react-leaflet component for the export layer, so it slots into <LayersControl.Overlay> like a <TileLayer>. */
export const ArcgisExportLayer = createTileLayerComponent<L.TileLayer, ArcgisExportLayerProps>(
  function createArcgisExportLayer({ baseUrl, ...options }, context) {
    const instance = new ArcgisExportTileLayer("", { ...options, baseUrl });
    return { instance, context };
  },
  updateGridLayer,
);
