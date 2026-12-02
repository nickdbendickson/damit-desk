/**
 * One dam search across the NID and the ND DWR lists (field test 2026-12-01). The Record step had two searches: "Fill
 * from the NID" and "Fill from DWR dams, dugouts, unknown structures". "ND00199" and "DWR-2801" found no DWR record
 * (DWR-2801 is ND00199's own DWR record, joined on the NID ID, so it was in neither list), and "2801" found DWR-16789
 * (UNK-2801), a breached dam in Burleigh County: a bare number matched across numbering systems.
 *
 * Rules:
 * - An id needs its system's prefix: ND00199 (NID), DWR-2801, DUG-130, UNK-2400. DWR-2801 finds the NID dam its DWR
 *   record is joined to. A bare number matches NID ID digits only ("199" -> ND00199), as the NID picker always did,
 *   and never a DWR, dugout or unknown-structure number.
 * - Every hit says its system, id, county and (for DWR structures) status, so two dams with one number never look alike.
 * - For an NID dam, the DWR record joined on its NID ID, and the nearest DWR structure within 300 m of its point (with
 *   the distance and DWR number), are offered as a match by id AND location, never by number alone.
 * Pure: the bundles are loaded by the callers (nd-dams.ts loadNdData, nd-structures.ts loadNdStructures).
 */
import type { Structure } from "./batch.ts";
import { fold, searchDams, type DwrDam, type NdData, type NdDam } from "./nd-dams.ts";
import type { DamRecord } from "./types.ts";

export type DamSystem = "NID" | "DWR" | "DUG" | "UNK";

export type DamHit =
  | { kind: "nid"; key: string; system: DamSystem; id: string; label: string; county: string | null; dam: NdDam; note: string | null }
  | { kind: "structure"; key: string; system: DamSystem; id: string; label: string; county: string | null; structure: Structure; note: string | null };

/** A query that is one id with its system prefix ("DWR-2801", "dwr 2801", "ND00199"), or null. */
export function parseDamId(query: string): { system: DamSystem; num: number; text: string } | null {
  const q = query.trim().toUpperCase();
  const m = /^(DWR|DUG|UNK)[\s_-]*0*(\d+)$/.exec(q);
  if (m) return { system: m[1] as DamSystem, num: Number(m[2]), text: `${m[1]}-${Number(m[2])}` };
  const n = /^([A-Z]{2})\s*0*(\d+)$/.exec(q);
  if (n) return { system: "NID", num: Number(n[2]), text: `${n[1]}${n[2].padStart(5, "0")}` };
  return null;
}

/** "DWR-2801" for a DWR record joined on an NID ID. */
export const dwrNumber = (dwr: Pick<DwrDam, "dwrId">): string | null => (dwr.dwrId != null ? `DWR-${dwr.dwrId}` : null);

const systemOf = (id: string): DamSystem => {
  const p = id.slice(0, 3).toUpperCase();
  return p === "DWR" || p === "DUG" || p === "UNK" ? p : "NID";
};

const STATUS_WORD: Record<Structure["kind"], string> = { nid: "NID dam", dam: "DWR dam", dugout: "DWR dugout", unknown: "DWR unknown structure" };

function nidHit(d: NdDam, nd: Pick<NdData, "dwr">, note: string | null = null): DamHit {
  const dwr = nd.dwr.get(d.nid);
  const dwrNo = dwr ? dwrNumber(dwr) : null;
  const system = d.source === "DWR" ? "DWR" : "NID";
  const name = d.name ?? d.otherNames ?? "(unnamed)";
  const parts = [d.source === "DWR" ? d.nid : `${name} · ${d.nid}`, d.county ? `${d.county} County` : "county —", system === "NID" ? `NID${dwrNo ? ` + ${dwrNo}` : ""}` : "DWR dam (not in the NID)"];
  return { kind: "nid", key: `nid:${d.nid}`, system, id: d.nid, label: parts.join(" · "), county: d.county || null, dam: d, note };
}

function structureHit(s: Structure, note: string | null = null): DamHit {
  const label = [s.label, STATUS_WORD[s.kind], s.county ? `${s.county} County` : "county —", s.status].join(" · ");
  return { kind: "structure", key: `st:${s.id}`, system: systemOf(s.id), id: s.id, label, county: s.county, structure: s, note };
}

const aliasIds = (s: Structure): string[] => [s.id, ...(s.alias ? s.alias.split(/\s+/) : [])].map((x) => x.toUpperCase());

/**
 * The one search. `structures` (every other DWR dam, dugout and unknown structure) may be null while it loads; the NID
 * dams and the DWR-only dams in `nd` are searched either way. County "" = all.
 */
export function searchAllDams(nd: Pick<NdData, "dams" | "dwr">, structures: readonly Structure[] | null, query: string, county = ""): DamHit[] {
  const inCounty = (c: string | null | undefined) => !county || c === county;
  const id = parseDamId(query);
  const out: DamHit[] = [];
  if (id && id.system !== "NID") {
    // DWR-2801: an NID dam's own DWR record (joined on the NID ID), a DWR-only dam, or a DWR structure; DUG-/UNK-: the
    // structure (or the DWR dam that now carries that old number, shown in brackets).
    if (id.system === "DWR") {
      for (const d of nd.dams) {
        const dwr = nd.dwr.get(d.nid);
        if (d.source !== "DWR" && dwr?.dwrId === id.num && inCounty(d.county))
          out.push(nidHit(d, nd, `${id.text} is the DWR record of ${d.nid} (joined on the NID ID).`));
        else if (d.source === "DWR" && d.nid.toUpperCase() === id.text && inCounty(d.county)) out.push(nidHit(d, nd));
      }
    }
    for (const s of structures ?? []) {
      if (s.kind === "nid" || !inCounty(s.county)) continue;
      if (aliasIds(s).includes(id.text)) out.push(structureHit(s, s.id.toUpperCase() === id.text ? null : `${id.text} is now ${s.id} in the DWR Dams layer.`));
    }
    return dedupe(out);
  }
  // Names, other names and NID IDs (a bare number: NID ID digits only).
  for (const d of searchDams(nd.dams, query, county)) out.push(nidHit(d, nd));
  // DWR structures by their own words (county, watershed, purpose), never by a bare number.
  const q = fold(query);
  if (q && !/^\d+$/.test(q) && !id) {
    const words = q.split(" ");
    for (const s of structures ?? []) {
      if (s.kind === "nid" || !inCounty(s.county)) continue;
      const hay = fold(`${s.label} ${s.county ?? ""} ${s.huc8 ?? ""} ${STATUS_WORD[s.kind]}`);
      if (words.every((w) => !/^\d+$/.test(w) && hay.includes(w))) out.push(structureHit(s));
    }
  }
  return dedupe(out);
}

function dedupe(hits: DamHit[]): DamHit[] {
  const seen = new Set<string>();
  return hits.filter((h) => (seen.has(h.key) ? false : (seen.add(h.key), true)));
}

/** Great-circle distance (m). */
export function distanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = 6371008.8;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** How near a DWR structure must be to an NID dam's point to be offered as the same dam (m). */
export const DWR_MATCH_M = 300;

export type DwrNear = { id: string; kind: Structure["kind"] | "dwr-only"; county: string | null; distanceM: number; heightFt: number | null; storageAcFt: number | null; areaAc: number | null; lengthFt: number | null; status: string };

/**
 * The nearest DWR structure (dam, dugout, unknown structure, or DWR-only dam) within `maxM` of a point, or null. NID
 * dams themselves are left out (their DWR record is the one joined on the NID ID, dwrJoined).
 */
export function nearestDwr(
  lat: number | null | undefined,
  lon: number | null | undefined,
  nd: Pick<NdData, "dams" | "dwr">,
  structures: readonly Structure[] | null,
  maxM = DWR_MATCH_M,
): DwrNear | null {
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  let best: DwrNear | null = null;
  const consider = (c: DwrNear) => {
    if (c.distanceM <= maxM && (!best || c.distanceM < best.distanceM)) best = c;
  };
  for (const s of structures ?? []) {
    if (s.kind === "nid" || s.lat == null || s.lon == null) continue;
    consider({ id: s.label, kind: s.kind, county: s.county, distanceM: distanceM(lat, lon, s.lat, s.lon), heightFt: s.heightFt, storageAcFt: s.storageAcFt, areaAc: s.areaAc, lengthFt: s.lengthFt, status: s.status });
  }
  for (const d of nd.dams) {
    if (d.source !== "DWR" || d.lat == null || d.lon == null) continue;
    const dwr = nd.dwr.get(d.nid);
    consider({ id: d.nid, kind: "dwr-only", county: d.county || null, distanceM: distanceM(lat, lon, d.lat, d.lon), heightFt: dwr?.heightFt ?? null, storageAcFt: dwr?.maxPoolStorageAcFt ?? null, areaAc: dwr?.maxPoolAreaAc ?? null, lengthFt: dwr?.lengthFt ?? null, status: "DWR dam (not in the NID)" });
  }
  return best;
}

/** An NID dam's own DWR record (joined on its NID ID) with its DWR number, or null. */
export function dwrJoined(nd: Pick<NdData, "dwr">, nid: string | null | undefined): { number: string | null; dwr: DwrDam } | null {
  const dwr = nid ? nd.dwr.get(nid) : undefined;
  return dwr ? { number: dwrNumber(dwr), dwr } : null;
}

export type DwrValueField = "heightFt" | "storageAcFt" | "surfaceAreaAc" | "lengthFt";

/** The DWR Dams-layer field each value comes from (provenance). */
export const DWR_SOURCE_FIELD: Record<DwrValueField, string> = {
  heightFt: "max_dam_he",
  storageAcFt: "max_pool_v",
  surfaceAreaAc: "max_pool_a",
  lengthFt: "dam_length",
};

/**
 * "Use" for a DWR value offered beside an NID dam: the value with DWR provenance naming the DWR number and how it was
 * matched ("joined on the NID ID", or "120 m from the NID point").
 */
export function dwrValuePatch(
  dam: DamRecord,
  field: DwrValueField,
  value: number,
  match: { id: string; how: string },
  asOf: string,
): Partial<DamRecord> {
  return {
    [field]: value,
    provenance: { ...dam.provenance, [field]: { src: "DWR", field: DWR_SOURCE_FIELD[field], value, asOf, confirmed: true, note: `${match.id}, ${match.how}` } },
  } as Partial<DamRecord>;
}
