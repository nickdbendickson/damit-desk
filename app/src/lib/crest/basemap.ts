/** Basemap tile sources for the desk map. All are key-free; they are the only part of the desk that needs the network.
 *
 * Default: USGS National Map Topo (US public domain; contours, streams and roads, which suit dam work).
 * Override at build time with VITE_CREST_TILE_URL (an XYZ template with {z}/{x}/{y}) and VITE_CREST_TILE_ATTRIBUTION,
 * e.g. for a local tile server. The override becomes the first (default) layer; the built-in ones stay selectable.
 */
export type Basemap = { id: string; name: string; url: string; attribution: string; maxZoom: number; maxNativeZoom?: number };

const USGS = '<a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">USGS The National Map</a>';
const ESRI = '<a href="https://www.esri.com/">Esri</a>';

export const BASEMAPS: Basemap[] = [
  {
    id: "usgs-topo",
    name: "USGS Topo",
    url: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}",
    attribution: `Basemap: ${USGS}`,
    maxZoom: 16,
  },
  {
    id: "usgs-imagery-topo",
    name: "USGS Imagery + Topo",
    url: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryTopo/MapServer/tile/{z}/{y}/{x}",
    attribution: `Basemap: ${USGS}`,
    maxZoom: 16,
  },
  {
    // The sharp aerial, the default for the Structure Review screen (is it a house, a trailer or a shed?). Esri's
    // World Imagery is the same NAIP/USDA imagery USGS serves, but cached to zoom 19, so it stays crisp when you zoom
    // right in on a rooftop — the USGS tiles below stop at 16 in rural North Dakota and only enlarge past that.
    id: "esri-imagery",
    name: "Aerial (high-res)",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: `Imagery: ${ESRI}, Maxar, Earthstar Geographics, USDA FSA, USGS`,
    maxZoom: 19,
  },
  {
    // Aerial imagery alone from USGS (public domain). Its tiles stop at zoom 16 in rural North Dakota; closer zooms
    // enlarge them. Kept as a key-free, public-domain alternate to the Esri aerial above.
    id: "usgs-imagery",
    name: "USGS Imagery",
    url: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}",
    attribution: `Imagery: ${USGS}`,
    maxZoom: 19,
    maxNativeZoom: 16,
  },
  {
    id: "osm",
    name: "OpenStreetMap",
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  },
];

/**
 * Transparent reference overlays that sit on top of whatever basemap is chosen: roads and railroads with labels, for
 * the aerial (which shows pavement and rail beds but no names or line type). Toggled in the map's layers control,
 * off by default. Key-free, like the basemaps.
 */
export type ReferenceOverlay = { id: string; name: string; url: string; attribution: string; maxZoom: number; maxNativeZoom?: number };

export const REFERENCE_OVERLAYS: ReferenceOverlay[] = [
  {
    id: "roads-rail",
    name: "Roads & railroads",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}",
    attribution: `Roads &amp; rail: ${ESRI}, HERE, Garmin`,
    maxZoom: 19,
  },
];

/** The reference overlays to offer. A function for symmetry with basemaps(); the env is unused for now. */
export function referenceOverlays(_env?: Env | undefined): ReferenceOverlay[] {
  return REFERENCE_OVERLAYS;
}

type Env = { readonly [key: string]: unknown };

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** The layers to offer, default first. `env` is import.meta.env in the app. */
export function basemaps(env: Env | undefined): Basemap[] {
  const url = str(env?.VITE_CREST_TILE_URL);
  if (!url || !/\{z\}/.test(url) || !/\{x\}/.test(url) || !/\{y\}/.test(url)) return BASEMAPS;
  const custom: Basemap = {
    id: "custom",
    name: "Configured basemap",
    url,
    attribution: str(env?.VITE_CREST_TILE_ATTRIBUTION) || "Basemap: configured tile server",
    maxZoom: 19,
  };
  return [custom, ...BASEMAPS];
}
