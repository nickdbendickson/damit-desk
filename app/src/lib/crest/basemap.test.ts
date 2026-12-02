import assert from "node:assert/strict";
import { test } from "node:test";
import { BASEMAPS, REFERENCE_OVERLAYS, aerialId, basemaps, referenceOverlays } from "./basemap.ts";

test("default basemap is key-free USGS Topo, with OSM as an alternate", () => {
  const [first] = basemaps(undefined);
  assert.equal(first.id, "usgs-topo");
  assert.match(first.url, /^https:\/\/basemap\.nationalmap\.gov\/.+\{z\}\/\{y\}\/\{x\}$/);
  assert.ok(BASEMAPS.some((b) => b.url.startsWith("https://tile.openstreetmap.org/")));
  for (const b of BASEMAPS) {
    assert.ok(b.attribution.length > 0, b.id);
    assert.doesNotMatch(b.url, /cartocdn|api[_-]?key|token/i, b.id);
  }
});

test("a high-res aerial (Esri World Imagery, native z19) is offered for the Structure Review", () => {
  const aerial = BASEMAPS.find((b) => b.id === "esri-imagery");
  assert.ok(aerial, "esri-imagery basemap present");
  assert.match(aerial.url, /^https:\/\/server\.arcgisonline\.com\/.+World_Imagery\/.+\{z\}\/\{y\}\/\{x\}$/);
  // No maxNativeZoom cap: the tiles are cached to the basemap's max zoom, unlike USGS imagery (native 16 rural ND).
  assert.equal(aerial.maxNativeZoom, undefined);
  assert.ok(aerial.maxZoom >= 19, "aerial reaches at least zoom 19");
  assert.doesNotMatch(aerial.url, /api[_-]?key|token/i);
});

test("a transparent roads + railroads reference overlay is offered, key-free", () => {
  assert.deepEqual(referenceOverlays(undefined), REFERENCE_OVERLAYS);
  const roads = REFERENCE_OVERLAYS.find((o) => o.id === "roads-rail");
  assert.ok(roads, "roads-rail overlay present");
  assert.equal(roads.kind, "xyz");
  assert.match(roads.url, /^https:\/\/server\.arcgisonline\.com\/.+World_Transportation\/.+\{z\}\/\{y\}\/\{x\}$/);
  assert.match(roads.name, /rail/i);
  for (const o of REFERENCE_OVERLAYS) {
    assert.ok(o.attribution.length > 0, o.id);
    assert.doesNotMatch(o.url, /cartocdn|api[_-]?key|token/i, o.id);
  }
});

test("North Dakota profile swaps in the state's own aerial; US keeps Esri", () => {
  assert.equal(aerialId("nd"), "nd-imagery");
  assert.equal(aerialId("us"), "esri-imagery");
  assert.deepEqual(basemaps(undefined, "us"), BASEMAPS);

  const nd = basemaps(undefined, "nd");
  assert.equal(nd[0].id, "usgs-topo", "USGS Topo stays the first/default basemap");
  const ndAerial = nd.find((b) => b.id === "nd-imagery");
  assert.ok(ndAerial, "nd-imagery present in the ND profile");
  assert.ok(!nd.some((b) => b.id === "esri-imagery"), "Esri aerial is not offered in the ND profile");
  assert.match(ndAerial.url, /^https:\/\/ndgishub\.nd\.gov\/.+Basemap_Imagery\/.+\{z\}\/\{y\}\/\{x\}$/);
  assert.ok(ndAerial.maxZoom >= 19);
  for (const b of nd) assert.doesNotMatch(b.url, /cartocdn|api[_-]?key|token/i, b.id);
});

test("North Dakota roads/rail overlay is the ND GIS Hub transportation service (ArcGIS export)", () => {
  const us = referenceOverlays(undefined, "us");
  assert.deepEqual(us, REFERENCE_OVERLAYS);

  const nd = referenceOverlays(undefined, "nd");
  assert.equal(nd.length, 1);
  const roads = nd[0];
  assert.equal(roads.id, "nd-roads-rail");
  assert.equal(roads.kind, "arcgis-export");
  assert.match(roads.name, /rail/i);
  // The base MapServer URL (no /tile and no /export): the export layer appends /export per tile.
  assert.match(roads.url, /^https:\/\/ndgishub\.nd\.gov\/.+All_Transportation\/MapServer$/);
  assert.doesNotMatch(roads.url, /api[_-]?key|token/i);
});

test("VITE_CREST_TILE_URL puts a configured layer first; a malformed one is ignored", () => {
  const list = basemaps({ VITE_CREST_TILE_URL: "http://tiles.local/{z}/{x}/{y}.png", VITE_CREST_TILE_ATTRIBUTION: "Local" });
  assert.equal(list[0].url, "http://tiles.local/{z}/{x}/{y}.png");
  assert.equal(list[0].attribution, "Local");
  assert.equal(list.length, BASEMAPS.length + 1);
  assert.deepEqual(basemaps({ VITE_CREST_TILE_URL: "http://tiles.local/{z}.png" }), BASEMAPS);
});
