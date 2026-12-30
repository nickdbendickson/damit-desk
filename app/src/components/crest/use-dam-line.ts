/**
 * The dam line's hooks (DamLineTools.tsx): this dam's DWR line, and putting a line on the record with the breach and
 * reservoir points the terrain gives. Kept out of the component file so it exports only components (React Fast Refresh).
 */
import { useEffect, useMemo, useState } from "react";

import { autoBreachPoint } from "@/lib/crest/breach-point";
import { type DwrLine, dwrLineOf, loadNdDamLines, type NdDamLines, withDwrLine } from "@/lib/crest/nd-dam-lines";
import { useProfile } from "@/lib/crest/profile";
import { siteOf } from "@/lib/crest/refill";
import { useDesk } from "@/lib/crest/store";
import type { DamRecord } from "@/lib/crest/types";
import { useNdData } from "@/lib/crest/use-nd-data";

/** This dam's DWR line, or why there is none; null outside the North Dakota profile and while the lists load. */
export function useDwrLine(dam: DamRecord): DwrLine | null {
  const nd = useProfile((s) => s.profile) === "nd";
  const { data } = useNdData(nd);
  const [lines, setLines] = useState<NdDamLines | null>(null);
  useEffect(() => {
    if (!nd) return;
    let live = true;
    loadNdDamLines().then(
      (d) => live && setLines(d),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [nd]);
  const { nid, nidId, lat, lon } = dam;
  return useMemo(() => (nd && data && lines ? dwrLineOf({ nid, nidId, lat, lon }, data, lines) : null), [nd, data, lines, nid, nidId, lat, lon]);
}

export type LinePlacing = { busy: boolean; note: string | null; error: string | null };

/**
 * Put a dam line on the record, then the breach point and any missing reservoir point from the terrain (the line alone
 * has two sides, so it does not give the downstream direction). With the DWR line the line is kept even when the
 * terrain does not answer. Nothing is saved when the record was filled with another dam, or moved, meanwhile.
 */
export function usePlaceLine(dam: DamRecord, onPlaced?: () => void) {
  const updateDam = useDesk((s) => s.updateDam);
  const [state, setState] = useState<LinePlacing>({ busy: false, note: null, error: null });
  const place = async (dwr: Extract<DwrLine, { ok: true }> | null) => {
    const id = dam.id;
    const site = siteOf(dam);
    let from = dam;
    if (dwr) {
      from = { ...dam, geometry: withDwrLine(dam.geometry, dwr) };
      updateDam(id, { geometry: from.geometry });
      onPlaced?.();
    }
    const line = JSON.stringify(from.geometry ?? null);
    setState({ busy: true, note: null, error: null });
    const r = await autoBreachPoint(from);
    const now = useDesk.getState().dams.find((d) => d.id === id);
    if (siteOf(now) !== site || JSON.stringify(now?.geometry ?? null) !== line)
      return setState({ busy: false, note: null, error: "The dam, its location or its drawing changed while the terrain was read, so no breach point was set. Pick it again." });
    const head = dwr ? `The DWR dam line of DWR-${dwr.id} is on the record. ` : "";
    if (r.ok) {
      updateDam(id, { geometry: r.geometry });
      onPlaced?.();
      setState({ busy: false, note: head + r.note, error: null });
    } else setState({ busy: false, note: head || null, error: `${r.reason}${dwr ? " Place the breach and reservoir points on the Flood step's map." : ""}` });
  };
  return { ...state, place };
}
