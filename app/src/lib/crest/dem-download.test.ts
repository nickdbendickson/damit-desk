import assert from "node:assert/strict";
import { test } from "node:test";

import { demDownloadValue, demEstimate, demEstimateLine, lonLatBox } from "./dem-download.ts";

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
  assert.ok(e.cols > 1500 && e.cols < 1530);
  assert.ok(e.rows > 1100 && e.rows < 1110);
  assert.match(demEstimateLine(demEstimate({ size: "20", cell: "1" }), "1"), /will not start/);
});
