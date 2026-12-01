// The Structure Review map's depth layer (review-depth.ts): the window around a structure and the colour bins.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DEPTH_CELLS, depthImage, depthPixels, depthWindow } from "./review-depth.ts";

describe("review depth layer", () => {
  it("puts a window of about 600 m around the structure", () => {
    const w = depthWindow([-97.35, 46.95]);
    assert.equal(w.w, DEPTH_CELLS);
    const [west, south, east, north] = w.bbox;
    assert.ok(west < -97.35 && east > -97.35 && south < 46.95 && north > 46.95);
    const hM = (north - south) * 111_320;
    const wM = (east - west) * 111_320 * Math.cos((46.95 * Math.PI) / 180);
    assert.ok(Math.abs(hM - 600) < 2 && Math.abs(wM - 600) < 2);
  });

  it("colours wet cells in bins and leaves dry and NoData clear", () => {
    const px = depthPixels(new Float32Array([0, -9999, 0.5, 2, 12, NaN]), -9999);
    const alpha = [3, 7, 11, 15, 19, 23].map((i) => px[i]);
    assert.deepEqual(alpha, [0, 0, 255, 255, 255, 0]);
    assert.deepEqual([px[8], px[9], px[10]], [0xbf, 0xdb, 0xfe]);
    assert.deepEqual([px[16], px[17], px[18]], [0x7c, 0x3a, 0xed]);
  });

  it("reads the server's reply and refuses a short one", () => {
    const cells = new Float32Array([0, 0, 0, 0]);
    const b64 = Buffer.from(cells.buffer).toString("base64");
    const ok = depthImage({ width: 2, height: 2, bbox: [0, 0, 1, 1], cells: b64, file: "/x/Depth (Max).tif" });
    assert.ok(ok);
    assert.equal(ok.wet, 0);
    assert.equal(ok.url, "");
    assert.match(ok.unit, /Depth \(Max\)\.tif/);
    assert.equal(depthImage({ width: 3, height: 2, bbox: [0, 0, 1, 1], cells: b64 }), null);
    assert.equal(depthImage(null), null);
  });
});
