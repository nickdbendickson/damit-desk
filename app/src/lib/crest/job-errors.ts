/**
 * Errors that say what to do (field test 2026-12-01): a failed job's log (and its result text) mapped to a short
 * plain cause and the button that fixes it, for the run panel's result banner. "Stopped after 4 min" told nobody
 * anything; the cause was always somewhere in the log.
 *
 * Pure: log text in, {cause, fixId, firstError, detail, rerunStep} out. The banner maps fixId to its button
 * (desk.tsx failureFix).
 */

export type FailureFixId =
  | "install_lisflood"
  | "install_anuga"
  | "units"
  | "pick_on_map"
  | "retry_dem"
  | "terrain"
  | "pick_nid"
  | "internet"
  | "none";

export type Failure = {
  /** One short plain sentence: what went wrong. */
  cause: string;
  fixId: FailureFixId;
  /** The log's first ERROR line (or the chain's "did not finish" line), as printed, trimmed. */
  firstError: string;
  /** More detail when the log has it: step 7's sim_status / sim_notes. */
  detail: string;
  /** The screening step to re-run from, when the failed step left outputs the chain would count as done. */
  rerunStep: string | null;
};

/** An error line: "ERROR …" / "… ERROR: …" (not FAIL_ON_ERROR), "Error: …", a Processing exception, "did not finish". */
const ERROR_LINE = /\bERROR\b|^Error:|QgsProcessingException|\bdid not finish\b|^Traceback/;

/** The first line that reads as an error (an "ERROR: …" line, a "did not finish", a traceback), or "". */
export function firstErrorLine(log: string): string {
  for (const raw of log.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (ERROR_LINE.test(line)) return line.slice(0, 400);
  }
  return "";
}

/** Step 7's sim_status / sim_notes lines in the log, joined (the screener prints them for a failed simulation). */
function simNotes(log: string): string {
  const out: string[] = [];
  for (const raw of log.split(/\r?\n/)) {
    const line = raw.trim();
    if (/\bsim_(status|notes)\b\s*[:=]/i.test(line) && !/^See sim_status/i.test(line)) out.push(line.slice(0, 300));
    if (out.length >= 4) break;
  }
  return out.join(" · ");
}

/** The step a chain's "Step N (Title) did not finish" names, or null. */
function failedStep(log: string): string | null {
  const m = /\bStep (\d+b?) \([^)]*\) (?:did not finish|finished but its output is not)/i.exec(log);
  return m ? m[1] : null;
}

type Rule = { test: RegExp; cause: string | ((log: string) => string); fixId: FailureFixId; rerun?: string | ((log: string) => string | null) };

const RULES: Rule[] = [
  { test: /LISFLOOD-FP (?:is )?not found|lisflood(?:\.exe)? (?:was )?not found|no LISFLOOD-FP/i, cause: "LISFLOOD-FP is not installed on this computer.", fixId: "install_lisflood" },
  { test: /ANUGA (?:is )?not found|ANUGA(?:'s)? Python (?:was )?not found|ANUGA is not installed|no module named ['"]?anuga/i, cause: "ANUGA is not installed on this computer.", fixId: "install_anuga" },
  { test: /DEM elevation units/i, cause: "The terrain's elevation units are not known: choose them (metres or feet).", fixId: "units" },
  { test: /Give the dam point/i, cause: "The dam has no point: pick it on the map.", fixId: "pick_on_map" },
  {
    // "timed out" only near a 3DEP / USGS fetch: qgis_process help also times out on a busy computer.
    test: /3DEP request failed: HTTP Error 5\d\d|Bad Gateway|HTTP Error 50[234]|(?:3DEP|USGS|exportImage|urlopen)[^\n]{0,200}timed out|timed out[^\n]{0,200}(?:3DEP|USGS)/i,
    cause: (log) => {
      const code = /HTTP Error (5\d\d)/.exec(log)?.[1] ?? (/Bad Gateway/i.test(log) ? "502" : "");
      return `USGS 3DEP is not answering${code ? ` (${code})` : ""}; Retry, or Download DEM… / choose a local DEM.`;
    },
    fixId: "retry_dem",
  },
  {
    test: /Stage-storage curve folder \(from tool 3\) is empty|water mask does not overlap valid DEM cells/i,
    cause: "No terrain at the dam (step 2/3 failed): check the DEM (Terrain row).",
    fixId: "terrain",
    rerun: "2",
  },
  { test: /is not an NID ID/i, cause: "The dam's id is not an NID ID: pick the dam from the NID.", fixId: "pick_nid" },
  // e2e 2026-12-01 (Windows PC): the screening's preflight refused Boann and stopped on missing data layers, with no
  // ERROR line, so the banner said only "stopped after 12 s".
  {
    test: /FAIL\s+Flood engine: Boann[^\n]*no CPU build/i,
    cause: "Boann cannot run on this computer (no Metal GPU, no CPU build in the plugins, no C++ compiler): choose the built-in screening engine under Model.",
    fixId: "none",
  },
  {
    test: /FAIL\s+[^\n]*(?:no layer chosen|are not in the suite folder)[^\n]*offline pack/i,
    cause: (log) => {
      const names = [...new Set([...log.matchAll(/FAIL\s+([^:\n]+):[^\n]*offline pack/gi)].map((m) => m[1].trim()))];
      return `The screening's data layers are not on this computer (${names.join(", ")}): build the DamSafety offline pack (the suite's build-offline-pack) or pick the layers in DamSafety Setup, then run again.`;
    },
    fixId: "none",
  },
  { test: /nodename nor servname|getaddrinfo failed|Name or service not known|Temporary failure in name resolution/i, cause: "No internet connection to the data service.", fixId: "internet" },
  {
    test: /chain did not finish[\s\S]{0,400}?step 7|Step 7 \([^)]*\) did not finish|See sim_status \/ sim_notes/i,
    cause: "The screening flood (step 7) did not finish.",
    fixId: "none",
    rerun: "7",
  },
  {
    test: /\bStep \d+b? \([^)]*\) (?:did not finish|finished but its output is not)/i,
    cause: (log) => `Screening step ${failedStep(log)} did not finish.`,
    fixId: "none",
    rerun: failedStep,
  },
];

/**
 * The failed job's log (and the result's own text, if any) → what went wrong in plain words, the fix, the first ERROR
 * line and, for a screening step that left outputs, the step to re-run from. Null when nothing in the text is known
 * and it has no ERROR line either.
 */
export function explainFailure(log: string, extra = ""): Failure | null {
  const text = `${log ?? ""}\n${extra ?? ""}`;
  const firstError = firstErrorLine(text);
  for (const r of RULES) {
    if (!r.test.test(text)) continue;
    const rerunStep = typeof r.rerun === "function" ? r.rerun(text) : (r.rerun ?? null);
    const detail = rerunStep === "7" || /sim_status/i.test(text) ? simNotes(text) : "";
    return { cause: typeof r.cause === "function" ? r.cause(text) : r.cause, fixId: r.fixId, firstError, detail, rerunStep };
  }
  if (!firstError) return null;
  return { cause: "", fixId: "none", firstError, detail: "", rerunStep: null };
}
