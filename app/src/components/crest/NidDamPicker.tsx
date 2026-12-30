/**
 * NID dam picker (State -> County -> Dam) and the NID panel on the Record step.
 *
 * The dam inventory is the USACE National Inventory of Dams only. North Dakota's extract ships with the app as an
 * offline example; any state (and the latest North Dakota) is downloaded by the desktop server from the NID's bulk
 * CSV for that state and cached in the settings folder (nid-state.ts). A proposed dam that is not in the NID yet is a
 * blank record with "New dam" ticked and no NID ID.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  confirmText,
  countyOptions,
  damOptionLabel,
  duplicateNidRecords,
  duplicateNidText,
  elevationNote,
  fieldTag,
  heightWarningOnElevations,
  heightWarningOnPick,
  newRecordPatch,
  type NidDam,
  type NidData,
  nidHazardLine,
  prefillPatch,
  revertPatch,
  searchDams,
  storageFor,
  unlinkPatch,
} from "@/lib/crest/nid-dams";
import { EXAMPLE_STATE, NID_STATES, stateName } from "@/lib/crest/nid-state";
import { deskBundles, staleBundleBanner } from "@/lib/crest/data-provenance";
import { selectNidState, useNidData, useSelectedNidState } from "@/lib/crest/use-nid-data";
import { refillWait, useJobStatus } from "@/lib/crest/job-status";
import { refillListed } from "@/lib/crest/run-jobs";
import { clearRefillRasters, useRunStore } from "@/lib/crest/run-store";
import { blankDam } from "@/lib/crest/samples";
import { applyDefaults } from "@/lib/crest/settings";
import { sharedNow } from "@/lib/crest/settings-store";
import { useDesk } from "@/lib/crest/store";
import { dropReviewOf } from "@/lib/crest/structure-review";
import { refillDefaults } from "@/lib/crest/study";
import { fillsAtOnce } from "@/lib/crest/refill";
import type { DamRecord } from "@/lib/crest/types";

import { dropRunsOf } from "./results-flow";

const MAX_OPTIONS = 60;

/**
 * Amber line when an inventory bundle is past BUNDLE_STALE_DAYS (data-provenance.ts). `now` is read once per mount, in
 * an effect, so the server render and the first client render agree (no banner), as use-online.ts does for the clock.
 */
export function StaleBundleBanner({ data, className = "mt-2" }: { data: NidData | null; className?: string }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => setNow(new Date()), []);
  if (!data || !now) return null;
  const text = staleBundleBanner(deskBundles({ nidFetchedUtc: data.nidSource.fetchedUtc, state: data.state }), now);
  if (!text) return null;
  return (
    <p className={`${className} rounded-sm border border-amber bg-amber/10 p-2 text-xs text-amber`} role="status" data-testid="bundle-stale">
      {text}
    </p>
  );
}

export function NidDamPicker({
  dam,
  onApplied,
}: {
  dam: DamRecord;
  /** After "Apply to this record": the dam applied, and whether the record was another dam before. The New study
   *  wizard keeps state of its own for the dam it holds (NewStudy.tsx afterPick). */
  onApplied?: (picked: NidDam, otherDam: boolean) => void;
}) {
  const state = useSelectedNidState();
  const { data, error, loading, reload } = useNidData();
  const updateDam = useDesk((s) => s.updateDam);
  const addDam = useDesk((s) => s.addDam);
  const dams = useDesk((s) => s.dams);
  const select = useDesk((s) => s.select);
  const [keepBoth, setKeepBoth] = useState(false);
  const [county, setCounty] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [picked, setPicked] = useState<NidDam | null>(null);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  // The card's buttons come after the list of fields to be replaced: bring them into view.
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (picked) cardRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [picked]);

  const counties = useMemo(() => (data ? countyOptions(data.dams) : []), [data]);
  const results = useMemo(() => (data ? searchDams(data.dams, query, county) : []), [data, query, county]);
  const shown = results.slice(0, MAX_OPTIONS);
  // With a new record's defaults: a record filled with another dam goes back to them (starting pool, Manning's n, and
  // on a study record the cell size of the study's dial).
  const confirm = useMemo(() => (picked && data ? prefillPatch(picked, data, dam, refillDefaults(applyDefaults(blankDam(), sharedNow().values), dam)) : null), [picked, data, dam]);
  // The run panel's fields of this record: raster paths typed for the first dam go with it, and the dialog says so.
  const typed = useRunStore((s) => s.fields[dam.id]);
  // A job still running for this record would save the first dam's result on the new dam: Apply waits for it.
  const wait = useJobStatus((s) => refillWait(s, dam.id));
  // Another record already filed under this NID ID: "Apply" would make two (this one and that one); "New record"
  // also counts this record when it already has the NID ID.
  const dupOthers = useMemo(() => (picked ? duplicateNidRecords(dams, picked.nid, dam.id) : []), [picked, dams, dam.id]);
  const dupAll = useMemo(() => (picked ? duplicateNidRecords(dams, picked.nid) : []), [picked, dams]);
  const dup = dupOthers[0] ?? dupAll[0] ?? null;
  const blocked = dupOthers.length > 0 && !keepBoth;
  const dupAny = dupAll.length > 0;
  useEffect(() => setKeepBoth(false), [picked]);

  // The New-record defaults go with it: a record filled with another dam goes back to them.
  const fillOfDam = (p: NidDam) => prefillPatch(p, data!, dam, refillDefaults(applyDefaults(blankDam(), sharedNow().values), dam));
  const applyFill = (p: NidDam, fill: ReturnType<typeof prefillPatch>) => {
    // Another dam: the first dam's run must not stay loaded, or it is adopted as the record again, and the raster paths
    // typed for it are cleared, so Classify never reads them for this one. Its last Structure Review outcome is kept by
    // record id, and would be shown as this dam's. The record filled is the one this picker was given: in the New study
    // wizard its draft, which need not be the open one.
    if (fill.otherDam) {
      dropRunsOf(dam);
      clearRefillRasters(dam.id, fill.patch.nidId);
      dropReviewOf(dam.id);
    }
    updateDam(dam.id, fill.patch);
    onApplied?.(p, fill.otherDam);
  };
  /** A blank record is filled at once; one that holds anything asks first (the card below). */
  const pick = (p: NidDam) => {
    const fill = fillOfDam(p);
    if (!wait && duplicateNidRecords(dams, p.nid, dam.id).length === 0 && fillsAtOnce(dam, refillListed(fill.replaced, fill.otherDam, typed, fill.patch.nidId))) {
      applyFill(p, fill);
      setPicked(null);
    } else setPicked(p);
  };

  const choose = (d: NidDam) => {
    pick(d);
    setOpen(false);
    setQuery(d.name ?? d.otherNames ?? d.nid);
  };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, shown.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && open && shown[active]) {
      e.preventDefault();
      choose(shown[active]);
    } else if (e.key === "Escape") {
      if (open) {
        // Closing the list is all this Escape does: the New Study dialog around the picker cancels on Escape (#79).
        e.preventDefault();
        e.stopPropagation();
      }
      setOpen(false);
    }
  };

  return (
    <div className="rounded-md border border-line bg-paper p-3">
      <p className="text-sm font-medium">Fill from the NID (National Inventory of Dams)</p>
      {error ? <p className="mt-1 text-sm text-amber">{error}</p> : null}
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="text-muted">State</span>
          <select
            value={state}
            data-testid="nid-state"
            onChange={(e) => {
              selectNidState(e.target.value);
              setCounty("");
              setQuery("");
              setPicked(null);
            }}
            className="mt-1 h-11 w-full rounded-sm border border-line bg-card px-3 text-ink"
          >
            {NID_STATES.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
                {code === EXAMPLE_STATE ? " (bundled example)" : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="text-muted">County</span>
          <select
            value={county}
            disabled={!data}
            onChange={(e) => {
              setCounty(e.target.value);
              setActive(0);
            }}
            className="mt-1 h-11 w-full rounded-sm border border-line bg-card px-3 text-ink"
          >
            <option value="">All counties ({data?.dams.length ?? "…"})</option>
            {counties.map((c) => (
              <option key={c.county} value={c.county}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        {/* The dam search gets its own full-width row: squeezed into a third column its list was ~75 px wide. */}
        <div className="relative text-sm sm:col-span-2">
          <label htmlFor={`${listId}-input`} className="text-muted">
            Dam (name, other name or NID ID)
          </label>
          <input
            id={`${listId}-input`}
            ref={inputRef}
            role="combobox"
            aria-expanded={open && shown.length > 0}
            aria-controls={`${listId}-list`}
            aria-autocomplete="list"
            aria-activedescendant={open && shown[active] ? `${listId}-opt-${active}` : undefined}
            disabled={!data}
            value={query}
            placeholder={data ? `name, other name or NID ID (e.g. ${data.dams[0]?.nid ?? "ND00199"})` : loading ? `Loading the ${stateName(state)} NID dams…` : "No dam list loaded"}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
              setActive(0);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={onKey}
            className="mt-1 h-11 w-full rounded-sm border border-line bg-card px-3 text-ink"
          />
          {open && data ? (
            <ul
              id={`${listId}-list`}
              role="listbox"
              aria-label="NID dams"
              className="absolute z-20 mt-1 max-h-72 w-full min-w-[18rem] overflow-y-auto rounded-sm border border-line bg-card shadow"
            >
              {shown.map((d, i) => (
                <li
                  key={d.nid}
                  id={`${listId}-opt-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    choose(d);
                  }}
                  onMouseEnter={() => setActive(i)}
                  className={"cursor-pointer px-3 py-2 " + (i === active ? "bg-sand" : "")}
                >
                  {damOptionLabel(d)}
                </li>
              ))}
              {results.length === 0 ? <li className="px-3 py-2 text-muted">No dam matches.</li> : null}
              {results.length > shown.length ? (
                <li className="px-3 py-2 text-muted">{results.length - shown.length} more; type more to narrow.</li>
              ) : null}
            </ul>
          ) : null}
        </div>
      </div>
      {picked && confirm && data ? (
        <div role="alertdialog" aria-label="Fill from the NID" ref={cardRef} className="mt-3 rounded-sm border border-line bg-card p-3 text-sm">
          <p className="mb-1 font-medium">Nothing is filled until you choose below.</p>
          <p>{confirmText(refillListed(confirm.replaced, confirm.otherDam, typed, confirm.patch.nidId))}</p>
          <p className="mt-1 text-muted">
            {damOptionLabel(picked)}. {elevationNote(confirm.replaced)}
          </p>
          {dup ? (
            <div role="alert" className="mt-2 rounded-sm border border-amber bg-amber-bg p-2 text-ink" data-testid="nid-duplicate">
              <p>{duplicateNidText(picked.nid, dup)}</p>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className="h-10 rounded-sm border border-water bg-water px-3 text-card"
                  onClick={() => {
                    select(dup.id);
                    setPicked(null);
                  }}
                >
                  Open the existing record
                </button>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={keepBoth} onChange={(e) => setKeepBoth(e.target.checked)} data-testid="nid-keep-both" />
                  Keep both (they share dams/{picked.nid.toUpperCase()})
                </label>
              </div>
            </div>
          ) : null}
          {confirm.otherDam && wait ? <p className="mt-2 text-amber" role="status" data-testid="nid-refill-wait">{wait}</p> : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              className="h-10 rounded-sm border border-water bg-water px-3 text-card disabled:opacity-50"
              disabled={blocked || (confirm.otherDam && wait != null)}
              onClick={() => {
                applyFill(picked, confirm);
                setPicked(null);
              }}
            >
              Apply to this record
            </button>
            <button
              type="button"
              className="h-10 rounded-sm border border-line bg-paper px-3 disabled:opacity-50"
              disabled={dupAny && !keepBoth}
              onClick={() => {
                const patch = newRecordPatch(picked, data, dam);
                const base = applyDefaults(blankDam(), sharedNow().values);
                addDam({ ...base, ...patch, id: `nid-${picked.nid.toLowerCase()}-${base.id.slice(5)}` });
                setPicked(null);
              }}
            >
              New record from NID
            </button>
            <button type="button" className="h-10 rounded-sm px-3 text-muted" onClick={() => setPicked(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      <StaleBundleBanner data={data} />
      <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
        <span>
          {data ? `${data.dams.length} NID dams, ${stateName(data.state || state)}. ${data.nidSource.attribution}` : "Dam inventory data: U.S. Army Corps of Engineers, National Inventory of Dams."}
        </span>
        <button type="button" className="underline" disabled={loading} onClick={reload} data-testid="nid-refresh">
          {loading ? "Downloading…" : "Download latest from the NID"}
        </button>
      </p>
      <p className="mt-1 text-xs text-muted">
        A proposed dam that is not in the NID yet: add a new dam, tick New dam and leave the NID field empty.
      </p>
    </div>
  );
}

/** "from NID" / "edited (NID: x)" + revert / "not in NID: enter a value". */
export function FieldTag({ dam, field }: { dam: DamRecord; field: string }) {
  const update = useDesk((s) => s.update);
  const t = fieldTag(dam, field);
  if (!t) return null;
  const cls =
    t.kind === "missing"
      ? "text-red-700"
      : t.kind === "edited"
        ? "text-amber"
        : "text-muted";
  return (
    <span className={`mt-1 flex flex-wrap items-center gap-2 text-xs ${cls}`}>
      {t.text}
      {t.kind === "edited" ? (
        <button type="button" className="underline" onClick={() => update(revertPatch(dam, field))}>
          revert
        </button>
      ) : null}
    </span>
  );
}

export function NidHazardLine({ dam }: { dam: DamRecord }) {
  const line = nidHazardLine(dam.nidHazard);
  if (!line) return null;
  return (
    <p className="mt-2 inline-block rounded-sm border border-line bg-paper px-2 py-1 text-xs text-muted" data-testid="nid-hazard">
      {line}. Not used by the desk screen.
    </p>
  );
}

/** Banners, the NID facts box and "unlink NID" for a record filled from the NID. */
export function NidRecordPanel({ dam }: { dam: DamRecord }) {
  // The record's own state (from its NID ID), not necessarily the one the picker shows.
  const { data } = useNidData(Boolean(dam.nidId), dam.nidId?.slice(0, 2).toUpperCase());
  const update = useDesk((s) => s.update);
  if (!dam.nidId) return null;
  const nd = data?.byNid.get(dam.nidId);
  const elevMissing = !Number.isFinite(dam.crestFt) || !Number.isFinite(dam.streambedFt) || !dam.statedDatum;
  const w1 = nd ? heightWarningOnPick(nd) : null;
  const w2 = heightWarningOnElevations(dam);
  const storage = nd ? storageFor(nd) : null;
  const r = dam.nidRef;
  const fmt = (v: number | null | undefined, u = "") => (v == null ? "—" : `${v.toLocaleString("en-US")}${u}`);

  return (
    <div className="space-y-3">
      {elevMissing ? (
        <div className="rounded-sm border border-amber bg-amber/10 p-3 text-sm" role="status" data-testid="elev-banner">
          <p className="font-medium text-amber">Elevations are not in the NID.</p>
          <p className="mt-1">
            Enter the crest (top of dam) and breach bottom and choose their datum before going on. Next stays off until
            they are in; the engine shows Review (elevations missing) and runs no flood.
          </p>
          <p className="mt-1 text-xs text-muted">
            Type them in the Crest, Streambed and Stated datum fields below. The DEM crest field reads the ground at the
            dam&rsquo;s location from the terrain (3DEP, or your local DEM) and says which datum the crest matches.
          </p>
        </div>
      ) : null}

      {nd?.countyNote ? (
        <p className="rounded-sm border border-line bg-paper px-2 py-1 text-xs" data-testid="county-note">
          ⓘ {nd.countyNote}.
        </p>
      ) : null}
      {storage?.warning ? <p className="text-sm text-amber">{storage.warning}</p> : null}
      {storage?.rangeNote ? <p className="text-sm text-amber">{storage.rangeNote}</p> : null}
      {[w1, w2].filter(Boolean).map((w) => (
        <div key={w!.id} className="rounded-sm border border-line bg-sand p-2 text-sm">
          <span className="font-medium">{w!.id}:</span> {w!.text}
          {w!.useHeightFt != null && w!.useHeightFt !== dam.heightFt ? (
            <button type="button" className="ml-2 underline" onClick={() => update({ heightFt: w!.useHeightFt })}>
              Use {w!.id === "W-H1" ? "dam height" : "crest minus breach bottom"} {w!.useHeightFt} ft
            </button>
          ) : null}
        </div>
      ))}

      {r ? (
        <details className="rounded-md border border-line bg-card p-3 text-sm" data-testid="nid-facts">
          <summary className="cursor-pointer font-medium">NID facts (reference, not used by the engine)</summary>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
            {(
              [
                ["River", r.river],
                ["City", r.city],
                ["Purpose", r.purpose],
                ["Dam type", r.damType],
                ["NID Height", fmt(r.nidHeightFt, " ft")],
                ["Dam height", fmt(r.damHeightFt, " ft")],
                ["Structural height", fmt(r.structuralHeightFt, " ft")],
                ["Hydraulic height", fmt(r.hydraulicHeightFt, " ft")],
                ["Max storage", fmt(r.maxStorageAcFt, " ac-ft")],
                ["Normal storage", fmt(r.normalStorageAcFt, " ac-ft")],
                ["Normal-pool surface area (not filled)", fmt(r.surfaceAreaNormalAc, " ac")],
                ["NID updated", r.nidUpdated],
                ["Last inspection", r.lastInspection],
                ["EAP", r.eap],
                ["NID downloaded", r.downloaded],
              ] as [string, string | null][]
            ).map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted">{k}</dt>
                <dd>{v ?? "—"}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-xs text-muted">{r.attribution}</p>
        </details>
      ) : null}
      <button type="button" className="text-sm text-muted underline" onClick={() => update(unlinkPatch())}>
        Unlink NID (keep the values, drop the tags and NID reference)
      </button>
    </div>
  );
}

/** About text: what Crest is and where its dam data come from. */
export function AboutData() {
  const [open, setOpen] = useState(false);
  const { data } = useNidData(open);
  return (
    <details className="mt-8 text-xs text-muted" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer">About DamIT Desk and its data sources</summary>
      <p className="mt-2">
        DamIT Desk is a desk screen for dam-breach studies. It does not assign an official hazard class. Its dam inventory
        is the USACE National Inventory of Dams, loaded one state at a time (North Dakota ships as an offline example;
        other states are downloaded from the NID by the desktop app). No state dam-safety or other inventory is used.
      </p>
      <StaleBundleBanner data={data} className="mt-1" />
      <p className="mt-1">{data?.nidSource.attribution ?? "Dam inventory data: U.S. Army Corps of Engineers, National Inventory of Dams."}</p>
    </details>
  );
}
