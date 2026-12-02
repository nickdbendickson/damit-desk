/**
 * North Dakota profile: a new record from a DWR dam, dugout or unknown structure (PierreD, 2026-11-05), the same way the
 * batch screen makes one (batch.ts): height, storage, area and length from DWR; the crest from the terrain at the point
 * (3DEP, or the local DEM when one is chosen) (streambed = crest - H) and the dam line, reservoir and breach point from
 * the terrain, when the terrain service answers; otherwise the DWR numbers only, elevations blank.
 *
 * The separate "Fill from DWR dams, dugouts, unknown structures" search is gone (field test 2026-12-01): the Record
 * step's one dam search (NdDamPicker, dam-search.ts) lists these structures beside the NID dams and calls this.
 */
import { applyDefaults } from "@/lib/crest/settings";
import { sharedNow } from "@/lib/crest/settings-store";
import { aimAlongChannel, deriveRecord, missingData, nearRequest, type Structure } from "@/lib/crest/batch";
import { ndInventory, ndStructureRecord } from "@/lib/crest/nd-structures";
import { autoBreachOn } from "@/lib/crest/breach-point";
import type { NdData } from "@/lib/crest/nd-dams";
import { demSourceLabel, fetchDem } from "@/lib/crest/outline";
import type { DamRecord } from "@/lib/crest/types";

/** The record for a DWR structure, read from the terrain where it answers, and the note to show with it. */
export async function newRecordFromStructure(s: Structure, nd: NdData | undefined): Promise<{ dam: DamRecord; msg: string }> {
  const id = `${s.id.toLowerCase()}-${Date.now().toString(36)}`;
  const shared = sharedNow().values;
  let made = applyDefaults(ndStructureRecord(s, nd, id), shared);
  let msg = "New record from DWR. Elevations are blank: enter the crest and breach bottom, or read them from the terrain.";
  if (!missingData(s)) {
    try {
      const g = await fetchDem(nearRequest(s.lon!, s.lat!, 0.6, 5));
      const r = deriveRecord(s, g, nd, demSourceLabel() === "3DEP" ? "3DEP" : "local DEM", nd ? ndInventory(nd) : undefined);
      if (r.ok) {
        made = applyDefaults({ ...r.dam, id }, shared);
        // Same two-pass aim as the batch: the synthesized line down the traced channel.
        made = (await aimAlongChannel(made, r.derived.u, (q) => fetchDem(q)).catch(() => ({ dam: made }))).dam;
        const b = autoBreachOn(made, g);
        if (b.ok) made = { ...made, geometry: b.geometry };
        msg = `New record from DWR. ${made.sampleNote ?? ""}`;
      }
    } catch (e) {
      msg = `New record from DWR numbers only (the terrain service did not answer: ${(e as Error).message}). Enter the crest and breach bottom.`;
    }
  } else msg = `New record from DWR. ${missingData(s)} Enter it before the screen can run.`;
  return { dam: made, msg };
}
