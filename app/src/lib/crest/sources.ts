/**
 * One storage and one surface area, with every source side by side (field test 2026-12-01, ND00199: the NID said
 * 1,615.5 ac-ft, the Runner run used 1,612.59 and the screening 1,663 for the same dam, and nothing on the Record step
 * said which was which). The Record step lists each value a source offers under its field, with a one-click "use"
 * that writes the value and its provenance; the one the record holds is marked. A surface area is never silently 0:
 * blank is "unknown", and the Runner estimates it from the terrain.
 * Pure.
 */
import type { DwrDam } from "./nd-dams.ts";
import type { DamRecord, Provenance } from "./types.ts";

export type SourceField = "storageAcFt" | "surfaceAreaAc";

export type SourceValue = {
  key: string;
  /** "NID max storage", "DWR max-pool storage (DWR-2801)", "typed". */
  label: string;
  value: number;
  /** Provenance written by "use". */
  src: Provenance["src"];
  field: string;
  /** A caveat shown with the value (e.g. "at normal pool, not the top of dam"). */
  note?: string;
};

const ok = (v: number | null | undefined): v is number => v != null && Number.isFinite(v) && v > 0;

/** Every storage a source offers for this dam (ac-ft). `dwr` is the DWR record joined on the NID ID, if any. */
export function storageSources(dam: DamRecord, dwr?: (Pick<DwrDam, "maxPoolStorageAcFt" | "normalStorageAcFt"> & { number?: string | null }) | null): SourceValue[] {
  const out: SourceValue[] = [];
  const r = dam.nidRef;
  if (ok(r?.maxStorageAcFt)) out.push({ key: "nid-max", label: "NID max storage", value: r.maxStorageAcFt, src: "NID", field: "Max Storage (Acre-Ft)" });
  if (ok(r?.normalStorageAcFt))
    out.push({ key: "nid-normal", label: "NID normal storage", value: r.normalStorageAcFt, src: "NID", field: "Normal Storage (Acre-Ft)", note: "at normal pool, not the top of dam" });
  const tag = dwr?.number ? ` (${dwr.number})` : "";
  if (ok(dwr?.maxPoolStorageAcFt)) out.push({ key: "dwr-max", label: `DWR max-pool storage${tag}`, value: dwr.maxPoolStorageAcFt, src: "DWR", field: "max_pool_v" });
  if (ok(dwr?.normalStorageAcFt))
    out.push({ key: "dwr-normal", label: `DWR normal storage${tag}`, value: dwr.normalStorageAcFt, src: "DWR", field: "normal_sto", note: "at normal pool, not the top of dam" });
  return withTyped(out, dam.storageAcFt);
}

/** Every surface area a source offers (ac). The NID's is at normal pool, so it is listed with that caveat. */
export function areaSources(dam: DamRecord, dwr?: (Pick<DwrDam, "maxPoolAreaAc" | "normalAreaAc"> & { number?: string | null }) | null): SourceValue[] {
  const out: SourceValue[] = [];
  const tag = dwr?.number ? ` (${dwr.number})` : "";
  if (ok(dwr?.maxPoolAreaAc)) out.push({ key: "dwr-max", label: `DWR max-pool area${tag}`, value: dwr.maxPoolAreaAc, src: "DWR", field: "max_pool_a" });
  if (ok(dwr?.normalAreaAc))
    out.push({ key: "dwr-normal", label: `DWR normal-pool area${tag}`, value: dwr.normalAreaAc, src: "DWR", field: "normal_are", note: "at normal pool, not the top of dam" });
  const r = dam.nidRef;
  if (ok(r?.surfaceAreaNormalAc))
    out.push({ key: "nid-normal", label: "NID surface area", value: r.surfaceAreaNormalAc, src: "NID", field: "Surface Area (Acres)", note: "at normal pool, not the top of dam" });
  return withTyped(out, dam.surfaceAreaAc);
}

/** The record's own value as a source too, when no source gives it ("typed"). */
function withTyped(out: SourceValue[], cur: number | undefined): SourceValue[] {
  if (ok(cur) && !out.some((s) => same(s.value, cur))) out.push({ key: "typed", label: "typed", value: cur, src: "DEM", field: "typed" });
  return out;
}

const same = (a: number, b: number | undefined) => b != null && Math.abs(a - b) < 1e-6;

/** Whether this source is the value the record holds. */
export function inUse(s: SourceValue, dam: DamRecord, field: SourceField): boolean {
  return same(s.value, dam[field]);
}

/** "use": the value and its provenance. */
export function sourcePatch(dam: DamRecord, field: SourceField, s: SourceValue, asOf: string): Partial<DamRecord> {
  if (s.key === "typed") return { [field]: s.value } as Partial<DamRecord>;
  return {
    [field]: s.value,
    provenance: { ...dam.provenance, [field]: { src: s.src, field: s.field, value: s.value, asOf, confirmed: true, note: s.label } },
  } as Partial<DamRecord>;
}

/** The surface area as the record and the hand-off use it: a positive number, else unknown (undefined), never 0. */
export function knownArea(v: number | undefined | null): number | undefined {
  return v != null && Number.isFinite(v) && v > 0 ? v : undefined;
}

export const AREA_UNKNOWN_NOTE = "unknown: the Runner estimates the reservoir area from the terrain";
