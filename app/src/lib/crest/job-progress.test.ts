// The plugin job progress the Report step shows (job-progress.ts; desktop/damit_desktop/progress.py sends it).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  durationText,
  estimateText,
  parseJobEstimate,
  parseJobProgress,
  progressText,
  quietText,
  stepLeftText,
} from "./job-progress.ts";

describe("job progress", () => {
  it("reads the server's snapshot and clamps it", () => {
    const p = parseJobProgress({
      step: 6,
      steps: 8,
      title: "Run breach flood simulations",
      pct: 140,
      fraction: 1.7,
      lastOutput: 100,
    });
    assert.deepEqual(p, {
      step: 6,
      stepId: "",
      steps: 8,
      title: "Run breach flood simulations",
      pct: 100,
      fraction: 1,
      lastOutputMs: 100000,
      stepStartedMs: null,
      pctAtMs: null,
    });
  });

  it("is null for nothing or junk", () => {
    assert.equal(parseJobProgress(undefined), null);
    assert.equal(parseJobProgress("50%"), null);
    assert.equal(parseJobProgress([1, 2]), null);
    assert.deepEqual(parseJobProgress({ step: "3", pct: Number.NaN }), {
      step: null,
      stepId: "",
      steps: null,
      title: "",
      pct: null,
      fraction: null,
      lastOutputMs: null,
      stepStartedMs: null,
      pctAtMs: null,
    });
  });

  it("words the step and percent, and says nothing it was not told", () => {
    assert.equal(
      progressText(
        parseJobProgress({ step: 2, steps: 8, title: "Cache terrain per dam", pct: 40 }),
      ),
      "Step 2 of 8: Cache terrain per dam · 40% of this step",
    );
    assert.equal(
      progressText(
        parseJobProgress({ step: 6, stepId: "7", steps: 8, title: "Run breach flood simulations" }),
      ),
      "Step 7 (6 of 8): Run breach flood simulations",
    );
    assert.equal(progressText(parseJobProgress({ pct: 30 })), "30%");
    assert.equal(progressText(parseJobProgress({ lastOutput: 5 })), "");
    assert.equal(progressText(null), "");
  });

  it("says how long the plugin has been quiet only after 30 s", () => {
    const p = parseJobProgress({ lastOutput: 1000 });
    assert.equal(quietText(p, 1_020_000), "");
    assert.match(quietText(p, 1_125_000), /^last output 2 min 05 s ago/);
  });

  it("estimates from earlier runs here, and says when this one runs longer", () => {
    const est = parseJobEstimate({ secs: 720, basis: "this dam's last run here (2026-11-30)" });
    assert.equal(
      estimateText(est, 420),
      "usually about 12 min 00 s here (this dam's last run here (2026-11-30)); about 5 min 00 s left",
    );
    assert.match(estimateText(est, 800), /this run is taking longer$/);
    assert.equal(estimateText(null, 10), "");
    assert.equal(parseJobEstimate({ secs: 0 }), null);
    assert.equal(parseJobEstimate("12 min"), null);
  });

  it("gives the time left in a step only once its percent has moved for a while", () => {
    const at = (pct: number, started: number, seen: number) =>
      parseJobProgress({ pct, stepStarted: started, pctAt: seen });
    assert.equal(stepLeftText(at(40, 1000, 1060)), "about 1 min 30 s left in this step");
    assert.equal(stepLeftText(at(40, 1000, 1010)), "");
    assert.equal(stepLeftText(at(3, 1000, 1100)), "");
    assert.equal(stepLeftText(at(100, 1000, 1100)), "");
  });

  it("writes durations briefly", () => {
    assert.equal(durationText(45), "45 s");
    assert.equal(durationText(185), "3 min 05 s");
    assert.equal(durationText(4320), "1 h 12 min");
  });
});
