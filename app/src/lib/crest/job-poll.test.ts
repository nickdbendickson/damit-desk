// Polling a running job (job-poll.ts): a failed poll is retried; only a run of them means the job is lost (audit #82).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { giveUpLine, JOB_POLL_LOST_AFTER, pollFailure } from "./job-poll.ts";

describe("job poll failures", () => {
  it("one failed poll keeps polling; the job is lost only after JOB_POLL_LOST_AFTER in a row", () => {
    assert.deepEqual(pollFailure(0), { failures: 1, lost: false });
    let n = 0;
    for (let i = 1; i < JOB_POLL_LOST_AFTER; i++) {
      const f = pollFailure(n);
      assert.equal(f.lost, false, `poll failure ${i} is not yet lost`);
      n = f.failures;
    }
    assert.deepEqual(pollFailure(n), { failures: JOB_POLL_LOST_AFTER, lost: true });
    assert.ok(JOB_POLL_LOST_AFTER >= 10, "a transient hiccup of a few seconds never loses the job");
  });
  it("takes a limit, and a count that was reset by a good poll starts over", () => {
    assert.deepEqual(pollFailure(1, 3), { failures: 2, lost: false });
    assert.deepEqual(pollFailure(2, 3), { failures: 3, lost: true });
    assert.deepEqual(pollFailure(0, 3), { failures: 1, lost: false });
  });
  it("the closing log line blames a lost contact only when no answer came", () => {
    const lost = giveUpLine("no-answer");
    assert.match(lost, /lost contact/);
    assert.match(lost, new RegExp(`no answer for ${JOB_POLL_LOST_AFTER} s`));
    assert.match(giveUpLine("no-answer", "", 12), /no answer for 12 s/);
    const bad = giveUpLine("bad-answer", "hazardFrom: no class");
    assert.doesNotMatch(bad, /lost contact|no answer/, "the server answered: the line never sends the user after a network problem");
    assert.match(bad, /could not take in the job's answer \(hazardFrom: no class\)/);
    assert.match(bad, /no result of it was saved/);
    assert.match(giveUpLine("bad-answer"), /could not take in the job's answer, so/, "no detail, no empty brackets");
    for (const line of [lost, bad]) assert.match(line, /Start the job again if it has stopped/);
  });
});
