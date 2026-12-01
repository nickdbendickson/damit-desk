import assert from "node:assert/strict";
import { test } from "node:test";

import { albers5070, demDownloadValue, demEstimate, demEstimateLine, lonLatBox } from "./dem-download.ts";

test("the page value: drawn area is sizeMi null, unknown values fall back", () => {
  assert.deepEqual(demDownloadValue("aoi", "10"), { sizeMi: null, cellM: 10 });
  assert.deepEqual(demDownloadValue("10", "1"), { sizeMi: 10, cellM: 1 });
  assert.deepEqual(demDownloadValue("7", "4"), { sizeMi: null, cellM: 10 });
});

test("estimates match the server's grid (layers.dem_grid): 10 mi at 1 m is 289 requests, about 4.1 GB", () => {
  const e = demEstimate({ size: "10", cell: "1" });
  assert.equal(e.cols, 32187);
  assert.equal(e.requests, 289);
  assert.ok(Math.abs(e.gb - 4.14) < 0.01);
  assert.equal(e.tooBig, false);
  assert.equal(demEstimate({ size: "20", cell: "1" }).tooBig, true);
  assert.equal(demEstimate({ size: "20", cell: "3" }).tooBig, false);
});

test("no drawn area: 3 mi around the dam at 10 m is one request", () => {
  const e = demEstimate({ size: "aoi", cell: "10" });
  assert.equal(e.requests, 1);
  assert.match(demEstimateLine(e, "10"), /3 mi to each side of the dam at 10 m.*1 request to USGS 3DEP\.$/);
});

test("a drawn area is measured from its longitude/latitude box", () => {
  const box = lonLatBox([[[-97.5, 46.9], [-97.3, 46.9], [-97.3, 47.0], [-97.5, 47.0], [-97.5, 46.9]]]);
  assert.deepEqual(box, [-97.5, 46.9, -97.3, 47.0]);
  const e = demEstimate({ size: "aoi", cell: "10", aoi: box });
  assert.equal(e.what, "the drawn area");
  assert.equal(e.cols, 1547); // layers.dem_grid gives 1547 x 1130 for this box
  assert.equal(e.rows, 1130);
  assert.match(demEstimateLine(demEstimate({ size: "20", cell: "1" }), "1"), /will not start/);
});

test("the page's Albers matches the server's (pyproj EPSG:5070 for the Absaraka dam, to the millimetre)", () => {
  const [x, y] = albers5070(-97.3911300572748, 46.9833699864478);
  assert.ok(Math.abs(x - -106315.8688) < 0.001);
  assert.ok(Math.abs(y - 2666628.5647) < 0.001);
});

test("a drawn area far from 96 W is sized like the server's turned box, so the 10 GB refusal shows", () => {
  // layers.dem_grid: 47,434 x 57,680 cells at 1 m, 696 tiles, 10.94 GB (the lon/lat span alone said 7.0 GB)
  const e = demEstimate({ size: "aoi", cell: "1", aoi: [-122.0, 45.0, -121.55, 45.45] });
  assert.deepEqual([e.cols, e.rows, e.requests], [47434, 57680, 696]);
  assert.equal(e.tooBig, true);
  const f = demEstimate({ size: "aoi", cell: "3", aoi: [-122, 45, -120.5, 46.5] });
  assert.deepEqual([f.cols, f.rows, f.requests], [52149, 63806, 864]);
});

test("no drawn area and no dam location: the line says there is nothing to download", () => {
  const e = demEstimate({ size: "aoi", cell: "10", located: false });
  assert.equal(e.none, true);
  assert.match(demEstimateLine(e, "10"), /nothing to download/);
  assert.equal(demEstimate({ size: "aoi", cell: "10", aoi: [-97.5, 46.9, -97.3, 47.0], located: false }).none, undefined);
});
