/**
 * The reasons a screen is held at Review whatever its receptors rank, for every reader that ranks the receptors again
 * or asks "can this Low be relied on": the source of record (results.ts analysisOfRecord) and the triage (triage.ts).
 *
 * analyze() applies the same holds to the desk screen after screenReceptors(), but keeps them inside engine.ts, which
 * is engine core (scripts/core-manifest.json, hash-pinned to damit) and is not edited here. The conditions and the
 * texts below follow it line for line, and screen-holds.test.ts runs both on each case and fails when they part. A
 * hold added to analyze() needs its twin here.
 *
 * The holds of engine 2026.12.25, and where each one is kept:
 *   elevations missing, crest not tied, downstream direction unknown, 911 points not looked up, 911 ground heights
 *   not looked up, pad estimated, crest does not match the DEM: reviewHolds() below. They rest on the record, so a
 *   run cannot clear them.
 *   no structures or roads listed (EMPTY_LIST_LABEL), receptors unresolved: screenReceptors() raises these itself, so
 *   they come back wherever the receptors are ranked again, on that source's own coverage.
 * The two 911 holds on the list are North Dakota's (receptorSource "nd911"), as in the engine. A picked dam elsewhere
 * (receptorSource "nsi") whose structures are not looked up is held by its empty list only.
 *
 * One hold is not analyze()'s: structures inside the flood that are not on the record (gapHold, from nd911.ts
 * nd911Gap). The desk finds it against the flood shown now, puts it on the desk screen with withHomesGap() and carries
 * it on the analysis (homesGap), so reviewHolds() gives it to the source of record and the triage as well. It holds for
 * both structure sources, ND 911 address points and NSI structures.
 *
 * Pure module.
 */
import { downstreamDirection } from "./aoi.ts";
import { DEM_STOP_FT, EMPTY_LIST_LABEL, damLocation, elevationsMissing } from "./engine.ts";
import { isGenericSeed } from "./seeds.ts";
import type { Analysis, DamRecord, HomesGap } from "./types.ts";

export type ScreenHold = {
  /** The label's words, as in "Review (911 points not looked up)". */
  tag: string;
  reason: string;
  /**
   * Only the receptors' pad heights are in doubt. They were screened at pad 0, the deepest case, so "nothing is wet"
   * still stands and the triage does not count this one.
   */
  padOnly?: boolean;
  /** Structures are missing from the list. More of them can only raise the class, so a High stands with the tag beside it. */
  onlyRaises?: boolean;
};

/**
 * The hold for structures inside the flood that are not on the record (nd911.ts nd911Gap). Not one of analyze()'s own.
 * The words name the dam's source: 911 address points, or NSI structures outside North Dakota.
 */
export function gapHold(gap: HomesGap): ScreenHold {
  const nsi = gap.source === "nsi";
  if (gap.homes == null) return { tag: `${nsi ? "NSI" : "911"} structures not all checked`, reason: gap.why ?? "", onlyRaises: true };
  const n = gap.homes;
  const one = n === 1;
  const count = `${n} structure${one ? "" : "s"}`;
  const reached = nsi ? (one ? "an NSI structure that is" : "NSI structures that are") : one ? "a 911 address point that is" : "911 address points that are";
  return {
    tag: `${count} not screened`,
    reason: `${count} inside the ${gap.against} ${one ? "is" : "are"} not screened: the flood reaches ${reached} not on this record. Open the Flood step to add ${one ? "it" : "them"}, or to leave ${one ? "it" : "them"} out.`,
    onlyRaises: true,
  };
}

/** Every hold analyze() puts on this record's screen, in the order the first one names the label, then the missing structures. */
export function reviewHolds(dam: DamRecord, result: Pick<Analysis, "datum" | "homesGap">): ScreenHold[] {
  const missing = elevationsMissing(dam);
  if (missing)
    return [
      {
        tag: "elevations missing",
        reason: `Elevations missing (${missing}). Enter the top-of-dam (crest) and breach-bottom elevations and their datum; nothing is computed until then.`,
      },
    ];
  const out: ScreenHold[] = [];
  const flags = result.datum.flags ?? [];
  const texts = result.datum.warnings;
  if (texts.some((t) => t.startsWith("No DEM tie")))
    out.push({ tag: "crest not tied", reason: "The crest could not be tied. Screening waits on a usable DEM crest." });
  const site = damLocation(dam);
  const dir = site ? downstreamDirection(dam.geometry, site) : null;
  // The desk adds what the seeds would screen on its straight valley; that is not said of a run.
  if (dir && !dir.u && dam.receptors.length > 0 && dam.receptors.every(isGenericSeed))
    out.push({
      tag: "downstream direction unknown",
      reason: `Not assessed. ${dir.note} With no flood strip the generic receptor seeds are not placed on this site's valley. Enter the real receptors too.`,
    });
  if (dam.receptorSource === "nd911" && !dam.nd911AutoAdded)
    out.push({
      tag: "911 points not looked up",
      reason:
        "Structures for this dam come from ND 911 address points inside the flood strip. Look them up on the Flood step before relying on the class.",
    });
  const n911 = dam.receptors.filter((r) => r.source === "nd911");
  const noPad = n911.filter((r) => r.padSource == null);
  if (dam.receptorSource === "nd911" && noPad.length > 0)
    out.push({
      tag: "911 ground heights not looked up",
      reason: `${noPad.length} structure${noPad.length === 1 ? "" : "s"} from 911 address points still sit on the channel bed (pad 0). Their ground height above the bed is read from 3DEP terrain on the Flood step.`,
      padOnly: true,
    });
  const estPad = n911.filter((r) => r.padSource === "estimated");
  if (estPad.length > 0) {
    // A failed terrain request means look the pads up again; no terrain at the point means enter the pad (nd911-pads.ts).
    const failed = estPad.filter((r) => /terrain request failed/.test(r.padNote ?? ""));
    const noData = estPad.filter((r) => !failed.includes(r));
    const why = failed.length
      ? `the terrain request failed for ${failed.map((r) => r.name).join(", ")} (${failed[0].padNote!.replace(/^pad estimated: terrain request failed \((.*?)\);.*$/, "$1")}), so look the pads up again${noData.length ? `; no terrain at the point for ${noData.map((r) => r.name).join(", ")}, so enter that pad height` : ""}`
      : "no terrain at the point, so enter the real pad height";
    out.push({
      tag: "pad estimated",
      reason: `Held at Review: Pad estimated for ${estPad.map((r) => r.name).join(", ")}, kept on the channel bed (pad 0): ${why}.`,
      padOnly: true,
    });
  }
  if (flags.some((w) => w.severity === "stop" && w.text.startsWith("DEM crest")))
    out.push({
      tag: "crest does not match the DEM",
      reason: `The crest is more than ${DEM_STOP_FT} ft from the DEM crest. Check the crest or the location, or confirm the value.`,
    });
  if (result.homesGap) out.push(gapHold(result.homesGap));
  return out;
}

/**
 * A reason line of the desk screen as the hold words it (ScreenHold.reason). They are the same sentences but for one:
 * with no downstream direction the desk adds what the generic seeds would screen on its straight valley, which is not
 * said of a run. For telling whether the desk screen already says a hold.
 */
export const holdSentence = (line: string): string => line.replace(/: they would screen .*?, which is not a screen of this site\./, ".");

/**
 * Put the holds on a screen that ranked the receptors itself. The level becomes Review, as analyze() makes it; a class
 * above Low that the receptors did reach stays in the label, so a held High is never hidden. A screen already at
 * Review keeps its own, more specific label and gains the reasons; only the empty-list label gives way to a hold, as
 * in analyze(). When all that is wrong is missing structures, a High stays High and the label says so, as the engine
 * does for unresolved receptors.
 */
export function applyHolds(screen: Analysis["screen"], holds: ScreenHold[], by: string): void {
  if (!holds.length) return;
  if (screen.level === "High" && holds.every((h) => h.onlyRaises)) {
    const tag = holds.map((h) => h.tag).join("; ");
    screen.label = screen.label.endsWith(")") ? `${screen.label.slice(0, -1)}; ${tag})` : `${screen.label} (${tag})`;
  } else if (screen.level !== "Review" || screen.label === EMPTY_LIST_LABEL) {
    const ranked = screen.level === "Low" || screen.level === "Review" ? "" : `; ${screen.label} ${by}`;
    screen.label = `Review (${holds[0].tag}${ranked})`;
    screen.level = "Review";
  }
  screen.reasons.unshift(...holds.map((h) => h.reason));
}

/**
 * The desk analysis with the structures it is missing: carried for the run of record and the triage, and held on its
 * screen. The analysis handed in is not changed.
 */
export function withHomesGap(result: Analysis, gap: HomesGap | null): Analysis {
  if (!gap) return result;
  const screen = { ...result.screen, reasons: [...result.screen.reasons] };
  applyHolds(screen, [gapHold(gap)], "on the desk screen");
  return { ...result, homesGap: gap, screen };
}
