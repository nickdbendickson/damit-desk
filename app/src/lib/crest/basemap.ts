/** Basemap tile sources for the desk map. All are key-free; they are the only part of the desk that needs the network.
 *
 * Default: USGS National Map Topo (US public domain; contours, streams and roads, which suit dam work).
 * The sharp aerial depends on the desk profile (profile.ts): the US profile uses Esri World Imagery (NAIP, cached to
 * zoom 19); the North Dakota profile uses the state's own orthoimagery from the ND GIS Hub, which is sharper and more
 * reliable in ND (USGS imagery stops at zoom 16 in rural ND, and Esri's keyless tiles are rate-limited).
 * Override at build time with VITE_CREST_TILE_URL (an XYZ template with {z}/{x}/{y}) and VITE_CREST_TILE_ATTRIBUTION,
 * e.g. for a local tile server. The override becomes the first (default) layer; the built-in ones stay selectable.
 */
import type { DeskProfile } from "./profile.ts";

export type Basemap = { id: string; name: string; url: string; attribution: string; maxZoom: number; maxNativeZoom?: number };

const USGS = '<a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">USGS The National Map</a>';
const ESRI = '<a href="https://www.esri.com/">Esri</a>';
const NDHUB = '<a href="https://ndgishub.nd.gov/">North Dakota GIS Hub</a>';

const USGS_TOPO: Basemap = {
  id: "usgs-topo",
  name: "USGS Topo",
  url: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}",
  attribution: `Basemap: ${USGS}`,
  maxZoom: 16,
};
const USGS_IMAGERY_TOPO: Basemap = {
  id: "usgs-imagery-topo",
  name: "USGS Imagery + Topo",
  url: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryTopo/MapServer/tile/{z}/{y}/{x}",
  attribution: `Basemap: ${USGS}`,
  maxZoom: 16,
};
const USGS_IMAGERY: Basemap = {
  // Aerial imagery alone from USGS (public domain). Its tiles stop at zoom 16 in rural North Dakota; closer zooms
  // enlarge them. Kept as a key-free, public-domain alternate to the profile's sharp aerial.
  id: "usgs-imagery",
  name: "USGS Imagery",
  url: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}",
  attribution: `Imagery: ${USGS}`,
  maxZoom: 19,
  maxNativeZoom: 16,
};
const OSM: Basemap = {
  id: "osm",
  name: "OpenStreetMap",
  url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  maxZoom: 19,
};

/** The US-profile sharp aerial: Esri World Imagery (NAIP/USDA, cached to zoom 19). */
const ESRI_AERIAL: Basemap = {
  id: "esri-imagery",
  name: "Aerial (high-res)",
  url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  attribution: `Imagery: ${ESRI}, Maxar, Earthstar Geographics, USDA FSA, USGS`,
  maxZoom: 19,
};
/** The North Dakota sharp aerial: the state's own orthoimagery (ND GIS Hub Basemap_Imagery), cached to zoom 19 and
 *  sharper than the NAIP backdrop. ND-only coverage, so the US profile keeps the Esri aerial. */
const ND_AERIAL: Basemap = {
  id: "nd-imagery",
  name: "Aerial (ND, high-res)",
  url: "https://ndgishub.nd.gov/arcgis/rest/services/Basemap_Imagery/MapServer/tile/{z}/{y}/{x}",
  attribution: `Imagery: ${NDHUB}`,
  maxZoom: 20,
  maxNativeZoom: 19,
};

/** US profile basemaps (the default): the sharp aerial is Esri World Imagery. */
export const BASEMAPS: Basemap[] = [USGS_TOPO, USGS_IMAGERY_TOPO, ESRI_AERIAL, USGS_IMAGERY, OSM];
/** North Dakota profile basemaps: the state's own aerial in the sharp-aerial slot. */
const BASEMAPS_ND: Basemap[] = [USGS_TOPO, USGS_IMAGERY_TOPO, ND_AERIAL, USGS_IMAGERY, OSM];

/** The id of the sharp aerial basemap for a profile — what the Structure Review opens on. */
export function aerialId(profile: DeskProfile): string {
  return profile === "nd" ? "nd-imagery" : "esri-imagery";
}

type Env = { readonly [key: string]: unknown };

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** The layers to offer, default first. `env` is import.meta.env in the app; `profile` picks the sharp aerial. */
export function basemaps(env: Env | undefined, profile: DeskProfile = "us"): Basemap[] {
  const list = profile === "nd" ? BASEMAPS_ND : BASEMAPS;
  const url = str(env?.VITE_CREST_TILE_URL);
  if (!url || !/\{z\}/.test(url) || !/\{x\}/.test(url) || !/\{y\}/.test(url)) return list;
  const custom: Basemap = {
    id: "custom",
    name: "Configured basemap",
    url,
    attribution: str(env?.VITE_CREST_TILE_ATTRIBUTION) || "Basemap: configured tile server",
    maxZoom: 19,
  };
  return [custom, ...list];
}

/**
 * Transparent reference overlays that sit on top of whatever basemap is chosen: roads and railroads with labels, for
 * the aerial (which shows pavement and rail beds but no names or line type). One per profile, shown in the map's
 * layers control. Key-free, like the basemaps.
 *  - "xyz": a transparent tile template with {z}/{y}/{x} (the US profile: Esri World Transportation).
 *  - "arcgis-export": an ArcGIS dynamic MapServer base URL (…/MapServer) drawn as transparent PNG tiles through its
 *    /export endpoint, for a service that is not pre-cached (the ND profile: ND GIS Hub All_Transportation, which
 *    carries the state's railroads, BNSF lines, and the road network).
 */
export type ReferenceOverlay = {
  id: string;
  name: string;
  attribution: string;
  maxZoom: number;
  maxNativeZoom?: number;
  kind: "xyz" | "arcgis-export";
  url: string;
};

const ESRI_ROADS_RAIL: ReferenceOverlay = {
  id: "roads-rail",
  name: "Roads & railroads",
  kind: "xyz",
  url: "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}",
  attribution: `Roads &amp; rail: ${ESRI}, HERE, Garmin`,
  maxZoom: 19,
};
const ND_ROADS_RAIL: ReferenceOverlay = {
  id: "nd-roads-rail",
  name: "Roads & railroads",
  kind: "arcgis-export",
  url: "https://ndgishub.nd.gov/arcgis/rest/services/All_Transportation/MapServer",
  attribution: `Roads &amp; rail: ${NDHUB}`,
  maxZoom: 20,
};

/** The US-profile overlays (the default); referenceOverlays() returns the ND set for the North Dakota profile. */
export const REFERENCE_OVERLAYS: ReferenceOverlay[] = [ESRI_ROADS_RAIL];

/** The reference overlays to offer for a profile. */
export function referenceOverlays(_env: Env | undefined, profile: DeskProfile = "us"): ReferenceOverlay[] {
  return profile === "nd" ? [ND_ROADS_RAIL] : [ESRI_ROADS_RAIL];
}
