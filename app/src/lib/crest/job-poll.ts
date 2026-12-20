/**
 * Polling a running job (desk.tsx pollJob: GET /api/job once a second until the job ends). A poll can fail for a
 * moment without the job being lost: the desk server busy under a model run, the machine just back from sleep, a
 * local proxy hiccup. Audit #82: one failed poll ended the polling for good, so a job that went on to finish in
 * QGIS never had its screening / classify result written to the dam, and the Run chain stopped.
 */

/** How many polls in a row may fail (about this many seconds) before the desk gives the job up as lost. */
export const JOB_POLL_LOST_AFTER = 30;

/** After a failed poll: the failures in a row so far, and whether the desk now treats the job as lost. */
export function pollFailure(failuresBefore: number, limit = JOB_POLL_LOST_AFTER): { failures: number; lost: boolean } {
  const failures = Math.max(0, Math.floor(failuresBefore)) + 1;
  return { failures, lost: failures >= limit };
}

/** Why the desk gave a running job up: no answer from the desk server for JOB_POLL_LOST_AFTER polls, or an answer the
 * desk could not take in (a result it cannot read). */
export type GiveUp = "no-answer" | "bad-answer";

/**
 * The line closing the log of a job the desk gave up. "no-answer": the server did not answer JOB_POLL_LOST_AFTER polls
 * in a row. "bad-answer": the server answered every poll, but the desk could not take the answer in (`detail`: what
 * went wrong), so the job is stopped at once and the line never claims a lost contact (review of #82: counting such
 * an exception as a failed poll re-ran the result processing 30 times and then blamed a server that had answered).
 */
export function giveUpLine(why: GiveUp, detail = "", limit = JOB_POLL_LOST_AFTER): string {
  const tail = "The model may still be running in QGIS — check the terminal window. Start the job again if it has stopped.";
  if (why === "no-answer") return `The desk lost contact with the running job (no answer for ${limit} s), so its log stops here. ${tail}`;
  const what = detail.trim() ? ` (${detail.trim()})` : "";
  return `The desk could not take in the job's answer${what}, so its log stops here and no result of it was saved to the dam. ${tail}`;
}
