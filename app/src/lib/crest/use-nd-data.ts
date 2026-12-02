/**
 * The North Dakota bundles for the Record step's panels (NdDamPicker.tsx): the NID + DWR dam list, the DWR structure
 * list, and an NID dam's own DWR record. Kept out of the component file so it exports only components (React Fast
 * Refresh), as use-nid-data.ts does for the NID.
 */
import { useEffect, useState } from "react";
import type { Structure } from "@/lib/crest/batch";
import { dwrJoined } from "@/lib/crest/dam-search";
import { loadNdData, type NdData } from "@/lib/crest/nd-dams";
import { loadNdStructures } from "@/lib/crest/nd-structures";

/** The bundles, loaded on first use. */
export function useNdData(enabled = true): { data: NdData | null; error: string | null } {
  const [data, setData] = useState<NdData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    loadNdData().then(
      (d) => live && setData(d),
      (e: unknown) => live && setError(`Could not load the ND dam list: ${(e as Error).message}`),
    );
    return () => {
      live = false;
    };
  }, [enabled]);
  return { data, error };
}

/** The DWR structure list (every other DWR dam, dugout and unknown structure), loaded on first use; null until then. */
export function useNdStructures(enabled = true): Structure[] | null {
  const [list, setList] = useState<Structure[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    loadNdStructures().then(
      (d) => live && setList(d.structures),
      () => live && setList([]),
    );
    return () => {
      live = false;
    };
  }, [enabled]);
  return list;
}

/** The DWR record joined on this NID ID (with its DWR number), once the ND bundles are in; null otherwise. */
export function useDwrJoined(nid: string | undefined): ReturnType<typeof dwrJoined> {
  const { data } = useNdData(Boolean(nid));
  return nid && data ? dwrJoined(data, nid) : null;
}
