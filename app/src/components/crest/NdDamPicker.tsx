/**
 * ND dam picker (County -> Dam) and the NID / DWR panels on the Record step.
 * All data is offline (nd-dams.ts loads the bundles by dynamic import). No network calls in this module.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  applyDwrElevationsPatch,
  confirmText,
  countyOptions,
  damOptionLabel,
  DUGOUT_FIELD_HINTS,
  DWR_FIELD_HINTS,
  dwrElevationOffer,
  dwrReference,
  fieldTag,
  heightWarningOnElevations,
  heightWarningOnPick,
  type NdDam,
  type NdData,
  nidHazardLine,
  prefillPatch,
  revertPatch,
  storageFor,
  unlinkPatch,
  dwrAreaPatch,
  shownCrest,
  shownSpillwayCrest,
} from "@/lib/crest/nd-dams";
import { deskBundles, staleBundleBanner } from "@/lib/crest/data-provenance";
import { KIND_LABEL, missingData, type Structure } from "@/lib/crest/batch";
import { type DamHit, DWR_MATCH_M, dwrJoined, dwrValuePatch, type DwrValueField, nearestDwr, searchAllDams } from "@/lib/crest/dam-search";
import { useNdData, useNdStructures } from "@/lib/crest/use-nd-data";
import { dropRunsOf } from "./results-flow";
import { newRecordFromStructure } from "./StructurePicker";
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

const MAX_OPTIONS = 60;

/**
 * Amber line when an inventory bundle is past BUNDLE_STALE_DAYS (data-provenance.ts). `now` is read once per mount, in
 * an effect, so the server render and the first client render agree (no banner), as use-online.ts does for the clock.
 */
export function StaleBundleBanner({ data, className = "mt-2" }: { data: NdData | null; className?: string }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => setNow(new Date()), []);
  if (!data || !now) return null;
  const text = staleBundleBanner(deskBundles({ nidFetchedUtc: data.nidSource.fetchedUtc, dwrPulledUtc: data.dwrSource?.pulledUtc ?? null }), now);
  if (!text) return null;
  return (
    <p className={`${className} rounded-sm border border-amber bg-amber/10 p-2 text-xs text-amber`} role="status" data-testid="bundle-stale">
      {text}
    </p>
  );
}

/**
 * The Record step's one dam search for North Dakota (field test 2026-12-01): NID dams, DWR-only dams, and every other
 * DWR dam, dugout and unknown structure, in one list (dam-search.ts). An id needs its prefix (ND00199, DWR-2801,
 * DUG-130, UNK-2400); each result shows its system, county and status.
 */
export function NdDamPicker({
  dam,
  onApplied,
}: {
  dam: DamRecord;
  /** After "Apply to this record": the dam applied, and whether the record was another dam before. The New study
   *  wizard keeps state of its own for the dam it holds (NewStudy.tsx afterPick). */
  onApplied?: (picked: NdDam, otherDam: boolean) => void;
}) {
  const { data, error } = useNdData();
  const updateDam = useDesk((s) => s.updateDam);
  const addDam = useDesk((s) => s.addDam);
  const setStep = useDesk((s) => s.setStep);
  const [county, setCounty] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [picked, setPicked] = useState<NdDam | null>(null);
  const [pickedNote, setPickedNote] = useState<string | null>(null);
  const [structure, setStructure] = useState<Structure | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const structures = useNdStructures(Boolean(data));
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  // The card's buttons come after the list of fields to be replaced: bring them into view.
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (picked) cardRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [picked]);

  const counties = useMemo(() => (data ? countyOptions(data.dams) : []), [data]);
  const results = useMemo(() => (data ? searchAllDams(data, structures, query, county) : []), [data, structures, query, county]);
  const shown = results.slice(0, MAX_OPTIONS);
  // With a new record's defaults: a record filled with another dam goes back to them (starting pool, Manning's n, and
  // on a study record the cell size of the study's dial).
  const confirm = useMemo(() => (picked && data ? prefillPatch(picked, data, dam, refillDefaults(applyDefaults(blankDam(), sharedNow().values), dam)) : null), [picked, data, dam]);
  // The run panel's fields of this record: raster paths typed for the first dam go with it, and the dialog says so.
  const typed = useRunStore((s) => s.fields[dam.id]);
  // A job still running for this record would save the first dam's result on the new dam: Apply waits for it.
  const wait = useJobStatus((s) => refillWait(s, dam.id));

  // The New-record defaults go with it: a record filled with another dam goes back to them.
  const fillOfDam = (p: NdDam) => prefillPatch(p, data!, dam, refillDefaults(applyDefaults(blankDam(), sharedNow().values), dam));
  const applyFill = (p: NdDam, fill: ReturnType<typeof prefillPatch>) => {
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
  const pick = (p: NdDam) => {
    const fill = fillOfDam(p);
    if (!wait && fillsAtOnce(dam, refillListed(fill.replaced, fill.otherDam, typed, fill.patch.nidId))) {
      applyFill(p, fill);
      setPicked(null);
    } else setPicked(p);
  };

  const choose = (h: DamHit) => {
    setOpen(false);
    setNote(null);
    if (h.kind === "nid") {
      setStructure(null);
      pick(h.dam);
      setPickedNote(h.note);
      setQuery(h.dam.name ?? h.dam.otherNames ?? h.dam.nid);
    } else {
      setPicked(null);
      setStructure(h.structure);
      setPickedNote(h.note);
      setQuery(h.id);
    }
  };
  const makeFromStructure = async (s: Structure) => {
    setBusy(true);
    const { dam: made, msg } = await newRecordFromStructure(s, data ?? undefined);
    addDam(made);
    // addDam opens the guided setup; stay on the record so the note and any blank fields are in view.
    setStep("record");
    setBusy(false);
    setStructure(null);
    setNote(msg);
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
  const fmtN = (v: number | null, unit: string) => (v == null ? "—" : `${v.toLocaleString("en-US")} ${unit}`);

  return (
    <div className="rounded-md border border-line bg-paper p-3" data-testid="nd-dam-search">
      <p className="text-sm font-medium">Find the dam: NID and DWR (North Dakota)</p>
      {error ? <p className="mt-1 text-sm text-amber">{error}</p> : null}
      <div className="mt-2 grid gap-3">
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
        <div className="relative text-sm">
          <label htmlFor={`${listId}-input`} className="text-muted">
            Dam: name, NID ID (ND00199), DWR number (DWR-2801), DUG- or UNK- number, or county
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
            placeholder={data ? "e.g. swan buff, ND00199, DWR-2801, UNK-2400" : "Loading the dam list…"}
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
          {open && data && query.trim() ? (
            <ul
              id={`${listId}-list`}
              role="listbox"
              aria-label="ND dams"
              className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-sm border border-line bg-card shadow"
            >
              {shown.map((h, i) => (
                <li
                  key={h.key}
                  id={`${listId}-opt-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    choose(h);
                  }}
                  onMouseEnter={() => setActive(i)}
                  className={"cursor-pointer px-3 py-2 " + (i === active ? "bg-sand" : "")}
                >
                  {h.kind === "nid" ? damOptionLabel(h.dam, data.dwr.get(h.dam.nid)) : h.label}
                  <span className="block text-xs text-muted">
                    {h.kind === "nid" ? h.label.split(" · ").slice(-2).join(" · ") : ""}
                    {h.note ? ` ${h.note}` : ""}
                  </span>
                </li>
              ))}
              {results.length === 0 ? (
                <li className="px-3 py-2 text-muted">
                  No dam matches.{/^\d+$/.test(query.trim()) ? " A number alone matches NID ID digits only; add DWR-, DUG- or UNK- for a DWR number." : ""}
                </li>
              ) : null}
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
            {damOptionLabel(picked, data.dwr.get(picked.nid))}. Elevations are not in the NID; you enter them next.
          </p>
          {pickedNote ? <p className="mt-1 text-muted">{pickedNote}</p> : null}
          {confirm.otherDam && wait ? <p className="mt-2 text-amber" role="status" data-testid="nd-refill-wait">{wait}</p> : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              className="h-10 rounded-sm border border-water bg-water px-3 text-card disabled:opacity-50"
              disabled={confirm.otherDam && wait != null}
              onClick={() => {
                applyFill(picked, confirm);
                setPicked(null);
              }}
            >
              Apply to this record
            </button>
            <button
              type="button"
              className="h-10 rounded-sm border border-line bg-paper px-3"
              onClick={() => {
                const { patch } = prefillPatch(picked, data);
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
      {structure ? (
        <div className="mt-3 rounded-sm border border-line bg-card p-3 text-sm" data-testid="dwr-structure-pick">
          <p className="font-medium">
            {structure.label} · {KIND_LABEL[structure.kind]} · {structure.status}
          </p>
          <p className="text-muted">
            {structure.county ?? "—"} County · {structure.huc8 ?? "watershed —"} · H {fmtN(structure.heightFt, "ft")} · V {fmtN(structure.storageAcFt, "ac-ft")} · area{" "}
            {fmtN(structure.areaAc, "ac")} · length {fmtN(structure.lengthFt, "ft")} · DWR hazard {structure.hazard ?? "—"} (as reported, not used)
          </p>
          {pickedNote ? <p className="mt-1 text-muted">{pickedNote}</p> : null}
          {missingData(structure) ? <p className="mt-1 text-amber">{missingData(structure)}</p> : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="h-10 rounded-sm border border-water bg-water px-3 text-card disabled:opacity-50" disabled={busy} onClick={() => void makeFromStructure(structure)}>
              {busy ? "Reading the terrain…" : "New record from DWR"}
            </button>
            <button type="button" className="h-10 rounded-sm px-3 text-muted" onClick={() => setStructure(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {note ? <p className="mt-2 text-sm text-muted">{note}</p> : null}
      <StaleBundleBanner data={data} />
      <p className="mt-2 text-xs text-muted">
        {data ? data.nidSource.attribution : "Dam inventory data: U.S. Army Corps of Engineers, National Inventory of Dams."}
        {data?.dwrSource ? ` ${data.dwrSource.attribution}` : ""} DWR numbers and locations only; no owner or dam names.
      </p>
    </div>
  );
}

/**
 * Beside an NID dam: its DWR record joined on the NID ID, and the nearest other DWR structure within 300 m of the NID
 * point, each with its DWR number, distance and values, and a one-click "use" that records where the value came from.
 */
function DwrMatch({ dam, data }: { dam: DamRecord; data: NdData }) {
  const update = useDesk((s) => s.update);
  const structures = useNdStructures(true);
  const near = useMemo(() => nearestDwr(dam.lat, dam.lon, data, structures), [dam.lat, dam.lon, data, structures]);
  const joined = dwrJoined(data, dam.nidId);
  const asOf = data.dwrSource?.pulledUtc.slice(0, 10) ?? "";
  const takeButton = (field: DwrValueField, value: number | null, match: { id: string; how: string }) =>
    value != null && Number.isFinite(value) && value > 0 && Math.abs(value - Number(dam[field] ?? NaN)) > 1e-9 ? (
      <button type="button" className="ml-1 underline" onClick={() => update(dwrValuePatch(dam, field, value, match, asOf))}>
        use
      </button>
    ) : null;
  const fmtN = (v: number | null, u: string) => (v == null ? "—" : `${v.toLocaleString("en-US")} ${u}`);
  const row = (label: string, field: DwrValueField, value: number | null, unit: string, match: { id: string; how: string }) => (
    <li>
      {label} {fmtN(value, unit)}
      {takeButton(field, value, match)}
    </li>
  );
  if (!joined && !near) return <p className="text-xs text-muted" data-testid="dwr-match">No DWR record is joined to {dam.nidId}, and no DWR structure lies within {DWR_MATCH_M} m of its NID point.</p>;
  return (
    <div className="rounded-md border border-line bg-card p-3 text-sm" data-testid="dwr-match">
      <p className="font-medium">DWR match</p>
      {joined ? (
        <div className="mt-1">
          <p>
            <b>{joined.number ?? "DWR record"}</b> <span className="text-muted">joined on the NID ID {dam.nidId}</span>
          </p>
          <ul className="mt-1 list-disc pl-5">
            {row("Height", "heightFt", joined.dwr.heightFt, "ft", { id: joined.number ?? "DWR", how: "joined on the NID ID" })}
            {row("Max-pool storage", "storageAcFt", joined.dwr.maxPoolStorageAcFt, "ac-ft", { id: joined.number ?? "DWR", how: "joined on the NID ID" })}
            {row("Max-pool area", "surfaceAreaAc", joined.dwr.maxPoolAreaAc, "ac", { id: joined.number ?? "DWR", how: "joined on the NID ID" })}
            {row("Length", "lengthFt", joined.dwr.lengthFt, "ft", { id: joined.number ?? "DWR", how: "joined on the NID ID" })}
          </ul>
        </div>
      ) : null}
      {near ? (
        <div className="mt-2">
          <p>
            <b>{near.id}</b>{" "}
            <span className="text-muted">
              {Math.round(near.distanceM)} m from the NID point · {near.county ?? "—"} County · {near.status}
            </span>
          </p>
          <ul className="mt-1 list-disc pl-5">
            {row("Height", "heightFt", near.heightFt, "ft", { id: near.id, how: `${Math.round(near.distanceM)} m from the NID point` })}
            {row("Storage", "storageAcFt", near.storageAcFt, "ac-ft", { id: near.id, how: `${Math.round(near.distanceM)} m from the NID point` })}
            {row("Area", "surfaceAreaAc", near.areaAc, "ac", { id: near.id, how: `${Math.round(near.distanceM)} m from the NID point` })}
          </ul>
          <p className="mt-1 text-xs text-muted">Matched by location only: check it is the same dam before using its values.</p>
        </div>
      ) : null}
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

/** Banners, the DWR card, the NID facts box and "unlink NID" for a record filled from the NID. */
export function NidRecordPanel({ dam }: { dam: DamRecord }) {
  const { data } = useNdData(Boolean(dam.nidId));
  const update = useDesk((s) => s.update);
  const [checked, setChecked] = useState(false);
  if (!dam.nidId) return null;
  const nd = data?.byNid.get(dam.nidId);
  const dwr = data?.dwr.get(dam.nidId);
  const dwrAsOf = data?.dwrSource?.pulledUtc.slice(0, 10) ?? "";
  const elevMissing = !Number.isFinite(dam.crestFt) || !Number.isFinite(dam.streambedFt) || !dam.statedDatum;
  const offer = dwrElevationOffer(dwr);
  const dugout = data?.dugouts.get(dam.nidId);
  const w1 = nd ? heightWarningOnPick(nd, dwr) : null;
  const w2 = heightWarningOnElevations(dam);
  const storage = nd ? storageFor(nd, dwr) : null;
  const ref = nd && dwr ? dwrReference(nd, dwr, dam.heightFt) : null;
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
          {offer.ok ? (
            <p className="mt-1 text-muted">The DWR Dams file has NAVD 88 elevations for this dam ({offer.sourceNote}); see the DWR card below.</p>
          ) : null}
          <p className="mt-1 text-xs text-muted">
            Type them in the Crest, Streambed and Stated datum fields below. The DEM crest field reads the ground at the
            dam&rsquo;s location from the terrain (3DEP, or your local DEM) and says which datum the crest matches.
          </p>
        </div>
      ) : null}

      {data ? <DwrMatch dam={dam} data={data} /> : null}

      {nd?.countyNote ? (
        <p className="rounded-sm border border-line bg-paper px-2 py-1 text-xs" data-testid="county-note">
          ⓘ {nd.countyNote}.{dwr?.county ? ` The DWR Dams file also lists ${dwr.county} County.` : ""}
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

      {dwr && data?.dwrSource ? (
        <div className="rounded-md border border-line bg-card p-3 text-sm" data-testid="dwr-card">
          <p className="font-medium">
            ND DWR Dams file <span className="text-muted">(DWR-{dwr.dwrId}, joined on the NID ID; pulled {dwrAsOf})</span>
          </p>
          <p className="mt-1 text-xs text-muted">{data.dwrSource.disclaimer}</p>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
            <dt className="text-muted" title={DWR_FIELD_HINTS.datum}>Datum</dt>
            <dd>{ref?.datumLabel}</dd>
            <dt className="text-muted" title={DWR_FIELD_HINTS.topElevFt}>Top of dam (inferred)</dt>
            <dd data-testid="dwr-crest">
              {shownCrest(dwr).text}
              {shownCrest(dwr).note ? <span className="mt-0.5 block text-xs text-muted">{shownCrest(dwr).note}</span> : null}
            </dd>
            <dt className="text-muted" title={DWR_FIELD_HINTS.streambedElevFt}>Streambed (inferred)</dt>
            <dd>{fmt(dwr.streambedElevFt, " ft")}</dd>
            <dt className="text-muted" title={DWR_FIELD_HINTS.heightFt}>DWR height (inferred)</dt>
            <dd>{fmt(dwr.heightFt, " ft")}</dd>
            <dt className="text-muted">Top − streambed (H check only)</dt>
            <dd>{fmt(ref?.heightCheckFt, " ft")}</dd>
            <dt className="text-muted" title={DWR_FIELD_HINTS.maxPoolStorageAcFt}>Max-pool storage (inferred)</dt>
            <dd>{fmt(dwr.maxPoolStorageAcFt, " ac-ft")}</dd>
            <dt className="text-muted" title={DWR_FIELD_HINTS.auxSpillwayElevFt}>Aux spillway crest (inferred)</dt>
            <dd data-testid="dwr-spillway-crest">
              {shownSpillwayCrest(dwr).text}
              {shownSpillwayCrest(dwr).note ? (
                <span className="mt-0.5 block text-xs text-muted">{shownSpillwayCrest(dwr).note}</span>
              ) : null}
            </dd>
            <dt className="text-muted" title={DWR_FIELD_HINTS.normalPoolElevFt}>Normal pool (inferred)</dt>
            <dd>{fmt(dwr.normalPoolElevFt, " ft")}</dd>
            <dt className="text-muted" title={DWR_FIELD_HINTS.maxPoolAreaAc}>Max-pool area (inferred)</dt>
            <dd>
              {fmt(dwr.maxPoolAreaAc, " ac")}
              {dwr.maxPoolAreaAc != null && dam.surfaceAreaAc !== dwr.maxPoolAreaAc ? (
                <button type="button" className="ml-2 underline" onClick={() => update(dwrAreaPatch(dam, dwr, dwrAsOf))}>
                  Use
                </button>
              ) : null}
            </dd>
            {dwr.county ? (
              <>
                <dt className="text-muted">DWR county</dt>
                <dd>{dwr.county}</dd>
              </>
            ) : null}
          </dl>
          {ref?.heldNote ? <p className="mt-2 text-amber">{ref.heldNote}</p> : null}
          {ref?.heightCheckNote ? <p className="mt-2 text-amber">{ref.heightCheckNote}</p> : null}
          {ref?.storageFlag ? <p className="mt-1 text-amber">{ref.storageFlag}</p> : null}
          {offer.ok ? (
            <div className="mt-2 rounded-sm bg-sand p-2">
              <p data-testid="dwr-offer">
                Crest {offer.crestNavdFt} ft, breach bottom {offer.streambedNavdFt} ft NAVD88, {offer.sourceNote}
                {offer.shiftFt != null ? ` (DWR stated ${offer.statedCrestFt} / ${offer.statedStreambedFt} ft NGVD29)` : ""}.
              </p>
              <label className="mt-1 flex items-center gap-2">
                <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
                I checked these against the dam file.
              </label>
              <button
                type="button"
                disabled={!checked}
                onClick={() => update(applyDwrElevationsPatch(dam, dwr, dwrAsOf))}
                className="mt-1 h-10 rounded-sm border border-line bg-card px-3 disabled:opacity-50"
              >
                Use DWR elevations (checked against the dam file)
              </button>
            </div>
          ) : (
            <p className="mt-2 text-muted">{offer.reason}</p>
          )}
          <p className="mt-2 text-xs text-muted">{data.dwrSource.attribution}</p>
        </div>
      ) : null}

      {dugout ? (
        <div className="rounded-md border border-line bg-sand/60 p-3 text-sm text-muted" data-testid="dwr-dugout">
          <p className="font-medium">
            DWR dugout record (reference only) <span>(structure {dugout.dwrId ?? "—"})</span>
          </p>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
            <dt title={DUGOUT_FIELD_HINTS.maxDepthFt}>Depth</dt>
            <dd>{fmt(dugout.maxDepthFt, " ft")}</dd>
            <dt title={DUGOUT_FIELD_HINTS.maxHeightFt}>Height</dt>
            <dd>{fmt(dugout.maxHeightFt, " ft")}</dd>
            <dt title={DUGOUT_FIELD_HINTS.freeboardFt}>Freeboard</dt>
            <dd>{fmt(dugout.freeboardFt, " ft")}</dd>
            <dt title={DUGOUT_FIELD_HINTS.maxSurfaceAreaAc}>Surface area</dt>
            <dd>{fmt(dugout.maxSurfaceAreaAc, " ac")}</dd>
            <dt title={DUGOUT_FIELD_HINTS.maxStorageAcFt}>Storage</dt>
            <dd>{fmt(dugout.maxStorageAcFt, " ac-ft")}</dd>
          </dl>
          <p className="mt-1 text-xs">Not used by the engine and never fills a field.</p>
        </div>
      ) : null}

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
  const { data } = useNdData(open);
  return (
    <details className="mt-8 text-xs text-muted" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer">About Crest and its data sources</summary>
      <p className="mt-2">
        Crest is a desk screen for dam-breach studies. It does not assign an official hazard class. The ND dam list is an
        offline copy refreshed only on request.
      </p>
      <StaleBundleBanner data={data} className="mt-1" />
      <p className="mt-1">{data?.nidSource.attribution ?? "Dam inventory data: U.S. Army Corps of Engineers, National Inventory of Dams."}</p>
      {data?.dwrSource ? <p className="mt-1">{data.dwrSource.attribution}</p> : null}
      {data?.dwrSource ? <p className="mt-1">{data.dwrSource.disclaimer}</p> : null}
    </details>
  );
}
