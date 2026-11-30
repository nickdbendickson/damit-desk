import assert from "node:assert/strict";
import { test } from "node:test";
import { BASEMAPS, REFERENCE_OVERLAYS, basemaps, referenceOverlays } from "./basemap.ts";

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
  assert.match(roads.url, /^https:\/\/server\.arcgisonline\.com\/.+World_Transportation\/.+\{z\}\/\{y\}\/\{x\}$/);
  assert.match(roads.name, /rail/i);
  for (const o of REFERENCE_OVERLAYS) {
    assert.ok(o.attribution.length > 0, o.id);
    assert.doesNotMatch(o.url, /cartocdn|api[_-]?key|token/i, o.id);
  }
});

test("VITE_CREST_TILE_URL puts a configured layer first; a malformed one is ignored", () => {
  const list = basemaps({ VITE_CREST_TILE_URL: "http://tiles.local/{z}/{x}/{y}.png", VITE_CREST_TILE_ATTRIBUTION: "Local" });
  assert.equal(list[0].url, "http://tiles.local/{z}/{x}/{y}.png");
  assert.equal(list[0].attribution, "Local");
  assert.equal(list.length, BASEMAPS.length + 1);
  assert.deepEqual(basemaps({ VITE_CREST_TILE_URL: "http://tiles.local/{z}.png" }), BASEMAPS);
});
