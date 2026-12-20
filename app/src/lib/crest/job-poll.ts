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
