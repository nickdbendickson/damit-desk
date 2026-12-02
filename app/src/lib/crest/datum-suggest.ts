/**
 * What the DEM crest says about the crest's datum (field test 2026-12-01, ND00199: 1071.09 typed, 1071.32 read off the
 * DEM, and the desk left the datum unset). The DEM crest is NAVD 88 (3DEP, or a local DEM in NAVD 88), so:
 *
 *   |crest − DEM| ≤ 0.5 ft                    → "Matches the DEM (NAVD88)", one click sets NAVD88
 *   |crest + VERTCON shift − DEM| ≤ 0.5 ft    → "Looks like NGVD29", one click sets NGVD29
 *   otherwise                                  → "Doesn't match the DEM by X ft: check the crest or the location"
 *                                                (a stop over 5 ft, until the user ticks "I checked: keep my value")
 *
 * A 0–300 ft crest in a Local or blank datum is a local value: the DEM tie (nid-dams.ts demTieOffer) handles it. The
 * VERTCON shift is the server's US-wide value when it was fetched for this point, else the bundled ND grid
 * (vertcon.ts cachedVertconShiftFt). Pure apart from that cache read; pass `shiftFt` to test.
 */
import { damLocation, DEM_MATCH_FT, DEM_STOP_FT, localCrestRule } from "./engine.ts";
import { cachedVertconShiftFt } from "./vertcon.ts";
import type { DamRecord, DatumName } from "./types.ts";

export type DemDatumCheck =
  | { kind: "none" }
  | { kind: "local"; text: string }
  | { kind: "navd88" | "ngvd29"; deltaFt: number; shiftFt: number | null; text: string; datum: DatumName; apply: boolean }
  | { kind: "mismatch"; deltaFt: number; shiftFt: number | null; text: string; stop: boolean };

const f2 = (n: number) => n.toFixed(2);

/** The VERTCON NGVD29 → NAVD88 shift at the dam (ft), or null when the dam has no location or no shift is known. */
export function shiftAt(dam: DamRecord): number | null {
  const manual = dam.datumOffsetFt;
  if (manual != null && Number.isFinite(manual) && manual !== 0) return manual;
  const loc = damLocation(dam);
  return loc ? cachedVertconShiftFt(loc.lon, loc.lat) : null;
}

export function demDatumCheck(dam: DamRecord, shiftFt: number | null = shiftAt(dam)): DemDatumCheck {
  const crest = dam.crestFt;
  const dem = dam.demCrestFt;
  if (!Number.isFinite(crest) || !Number.isFinite(dem)) return { kind: "none" };
  if (localCrestRule(dam))
    return { kind: "local", text: `A ${f2(crest)} ft crest in a ${dam.statedDatum || "blank"} datum is a local value: tie it to the DEM crest.` };
  const navd = crest - dem;
  if (Math.abs(navd) <= DEM_MATCH_FT)
    return {
      kind: "navd88",
      deltaFt: navd,
      shiftFt,
      datum: "NAVD88",
      apply: dam.statedDatum !== "NAVD88",
      text: `Matches the DEM (NAVD88), Δ ${f2(Math.abs(navd))} ft`,
    };
  if (shiftFt != null) {
    const ngvd = crest + shiftFt - dem;
    if (Math.abs(ngvd) <= DEM_MATCH_FT)
      return {
        kind: "ngvd29",
        deltaFt: ngvd,
        shiftFt,
        datum: "NGVD29",
        apply: dam.statedDatum !== "NGVD29",
        text: `Looks like NGVD29: ${f2(crest)} ${shiftFt >= 0 ? "+" : "−"} ${f2(Math.abs(shiftFt))} ft VERTCON = ${f2(crest + shiftFt)} ft NAVD88, Δ ${f2(Math.abs(ngvd))} ft from the DEM`,
      };
  }
  // The crest as the record ties it: shifted by VERTCON when it is stated NGVD29.
  const tied = dam.statedDatum === "NGVD29" && shiftFt != null ? crest + shiftFt : crest;
  const off = Math.abs(tied - dem);
  const stop = off > DEM_STOP_FT && !dam.demCheckedKeep;
  return {
    kind: "mismatch",
    deltaFt: tied - dem,
    shiftFt,
    stop,
    text: `Doesn't match the DEM by ${f2(off)} ft: check the crest or the location`,
  };
}
