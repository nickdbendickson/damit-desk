/**
 * Run setup's server answers (GET /api/engines, /api/dem/check, /api/work/check) and the desk's terrain choice, as
 * hooks for the run panel and the Flood step (RunSetup.tsx, desk.tsx, TerrainSource.tsx).
 */
import { useEffect, useState, useSyncExternalStore } from "react";

import { crestApiHeaders, hasDesktopServer } from "@/lib/crest/desktop-server";
import { currentDemSource, ensureDemSource, subscribeDemSource, type DemState } from "@/lib/crest/dem-source";
import type { DemCheck, EnginesInfo, WorkCheck } from "@/lib/crest/run-setup";

/** The desk's terrain choice (dem-source.ts), shared by the Flood step, the Batch screen and the run panel. */
export function useDemSource(): DemState | null {
  const [s, setS] = useState<DemState | null>(currentDemSource);
  useEffect(() => {
    const off = subscribeDemSource(setS);
    void ensureDemSource().then(setS);
    return off;
  }, []);
  return s;
}

/** GET /api/engines for the profile; asked again every 3 s while ANUGA is being checked, and when `tick` changes. */
export function useEngines(profile: string, tick: number): EnginesInfo | null {
  const [info, setInfo] = useState<EnginesInfo | null>(null);
  useEffect(() => {
    if (!hasDesktopServer()) return;
    let live = true;
    let timer = 0;
    const ask = async () => {
      try {
        const r = await fetch(`/api/engines?profile=${profile}`, { headers: crestApiHeaders() });
        const j = r.ok ? ((await r.json()) as EnginesInfo) : null;
        if (!live || !j || !j.boann) return;
        setInfo(j);
        if (j.anuga && (j.anuga.ok === null || j.anuga.checking)) timer = window.setTimeout(() => void ask(), 3000);
      } catch {
        /* no answer: the row says it is still checking */
      }
    };
    void ask();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [profile, tick]);
  return info;
}

const demChecks = new Map<string, DemCheck>();

/** GET /api/dem/check for the chosen DEM at the dam (cached per path, point and crest; `tick` asks again). */
export function useDemCheck(path: string | null, lat: number | null | undefined, lon: number | null | undefined, crestFt: number | null | undefined, tick = 0): DemCheck | null {
  const key = path ? `${path}|${lat ?? ""}|${lon ?? ""}|${crestFt != null && Number.isFinite(crestFt) ? crestFt.toFixed(1) : ""}|${tick}` : "";
  const [check, setCheck] = useState<DemCheck | null>(() => (key ? (demChecks.get(key) ?? null) : null));
  useEffect(() => {
    if (!key || !path || !hasDesktopServer()) return setCheck(null);
    const cached = demChecks.get(key);
    if (cached) return setCheck(cached);
    setCheck(null);
    let live = true;
    const q = new URLSearchParams({ path });
    if (lat != null && Number.isFinite(lat)) q.set("lat", String(lat));
    if (lon != null && Number.isFinite(lon)) q.set("lon", String(lon));
    if (crestFt != null && Number.isFinite(crestFt)) q.set("crest_ft", crestFt.toFixed(2));
    const id = window.setTimeout(() => {
      fetch(`/api/dem/check?${q}`, { headers: crestApiHeaders() })
        .then((r) => r.json())
        .then((j: DemCheck) => {
          const c: DemCheck = { ...j, problem: j.problem ?? (j as { error?: string }).error ?? "" };
          demChecks.set(key, c);
          if (live) setCheck(c);
        })
        .catch(() => live && setCheck({ ok: false, path, value: null, value_m: null, units: null, extent_lonlat: null, problem: "the desk server did not answer the DEM check" }));
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(id);
    };
  }, [key, path, lat, lon, crestFt]);
  return check;
}

/** GET /api/work/check for the work folder (typed, else the default), half a second after the last keystroke. */
export function useWorkCheck(work: string, tick = 0): WorkCheck | null {
  const [check, setCheck] = useState<WorkCheck | null>(null);
  useEffect(() => {
    if (!hasDesktopServer()) return;
    let live = true;
    setCheck(null);
    const id = window.setTimeout(() => {
      fetch(`/api/work/check?path=${encodeURIComponent(work)}`, { headers: crestApiHeaders() })
        .then((r) => r.json())
        .then((j: WorkCheck) => live && setCheck({ path: j.path ?? work, writable: Boolean(j.writable), problem: j.problem ?? (j as { error?: string }).error ?? "", warnings: j.warnings ?? [] }))
        .catch(() => live && setCheck({ path: work, writable: false, problem: "the desk server did not answer", warnings: [] }));
    }, 500);
    return () => {
      live = false;
      window.clearTimeout(id);
    };
  }, [work, tick]);
  return check;
}

const subscribeNoop = () => () => {};
/** Whether this page runs on Windows (for the path warnings), read after mount. */
export function useWindows(): boolean {
  return useSyncExternalStore(
    subscribeNoop,
    () => /win/i.test(navigator.platform || navigator.userAgent),
    () => false,
  );
}

