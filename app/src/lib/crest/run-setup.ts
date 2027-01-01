/**
 * Run setup (field test 2026-12-01: the run panel was nine equally weighted buttons at the bottom of the Report step,
 * gated only by "a job is running"). This is the panel's logic, pure and tested: the readiness checklist (one row each
 * for QGIS & profile, Engines, Dam, Terrain, Model and Output, green / amber / red with their Fix buttons), the model
 * panel's rules (Purpose: Screening | Final; options that cannot run), the Download DEM dialog's estimate, the DEM
 * units hint, and the per-dam run fields with the one-time move of old model choices to Boann.
 *
 * Server answers it reads: GET /api/engines, Check QGIS hand-off (job-status.ts check), GET /api/dem/check
 * (desktop/damit_desktop/dem_fetch.py dem_check) and GET /api/work/check (qgis_run.work_check).
 */
import { type DwrLine, isDwrLine } from "./nd-dam-lines.ts";
import { nidIdProblem, runBlockers } from "./checklist.ts";
import { DEFAULT_BOANN_SOLVER, DEFAULT_FLOOD_MODEL, DEFAULT_SCREEN_ENGINE, FLOOD_MODELS, finalModelOk, floodRunSummary } from "./flood-engines.ts";
import type { FailureFixId } from "./job-errors.ts";
import type { BreachMethod, DamRecord, StepId } from "./types.ts";

export type Tone = "green" | "amber" | "red";
export type DemUnits = "auto" | "meters" | "feet" | "us_feet";
export type Purpose = "screening" | "final";
export type EngineJob = "install_lisflood" | "locate_lisflood" | "install_anuga" | "locate_anuga";

export const DEM_UNIT_OPTIONS: readonly { value: DemUnits; label: string }[] = [
  { value: "auto", label: "Read from the DEM" },
  { value: "meters", label: "Metres" },
  { value: "feet", label: "Feet" },
  { value: "us_feet", label: "US survey feet" },
];
export const unitLabel = (u: string): string => DEM_UNIT_OPTIONS.find((o) => o.value === u)?.label ?? "Read from the DEM";
export const isDemUnits = (u: unknown): u is DemUnits => DEM_UNIT_OPTIONS.some((o) => o.value === u);

export type FixAction =
  | { kind: "check" }
  | { kind: "engine"; job: EngineJob }
  | { kind: "focus"; step: StepId; target: string | null }
  | { kind: "units"; units: DemUnits }
  /** The dam line: DWR's own, or laid across the slope from the terrain (DamLineTools.tsx usePlaceLine). */
  | { kind: "dam-line"; how: "dwr" | "auto" }
  | { kind: "download-dem" }
  | { kind: "change-terrain" }
  | { kind: "model"; model: string }
  | { kind: "purpose"; purpose: Purpose }
  | { kind: "work" }
  | { kind: "retry" }
  /** A typed raster path from another dam's folder: keep it for this dam, or clear it (run-jobs.ts foreignRasters). */
  | { kind: "keep-rasters" }
  | { kind: "clear-rasters" }
  /** The accuracy dial (study.ts): Screen, Everyday or Final. */
  | { kind: "accuracy"; accuracy: "screen" | "everyday" | "final" }
  /** The flood model's cell size in metres (study.ts breach-cells check). */
  | { kind: "cell"; cellM: number };
/** `other`: about an engine that is not the one chosen, shown under "Other engines" (layout 2026-12-30). */
export type Fix = { label: string; action: FixAction; other?: true };
export type RowLine = { tone: Tone | "muted"; text: string; other?: true };
export type ReadyRow = {
  key: "qgis" | "engines" | "dam" | "dam-line" | "terrain" | "model" | "output" | "rasters" | "study";
  label: string;
  tone: Tone;
  /** One line, beside the label. */
  text: string;
  /** More, under it (the four engines, every dam blocker). */
  lines: RowLine[];
  fixes: Fix[];
};

/** GET /api/engines (desktop/damit_desktop/engines.py status). */
export type EnginesInfo = {
  profile?: string;
  /** ok null: the QGIS profile's plugins folder is not known here (engines.py boann_status); the run says. */
  boann: { ok: boolean | null; plugins?: Record<string, string> | null; carried?: boolean; problem?: string | null };
  lisflood: { found: boolean; ok: boolean; path?: string | null; where?: string | null; problem?: string | null; fix?: string | null; version?: string | null };
  anuga: { found: boolean; ok: boolean | null; checking?: boolean; path?: string | null; where?: string | null; problem?: string | null; fix?: string | null };
  hecras: { versions: string[]; usable: boolean; reason?: string | null };
};

/** Check QGIS hand-off's summary (job-status.ts JobStatus["check"]). */
export type CheckSummary = { ok: boolean; found: number; total: number; missing: string[]; slow?: string[]; at: string } | null;

/** GET /api/dem/check. */
export type DemCheck = {
  ok: boolean;
  path: string;
  value: number | null;
  value_m: number | null;
  units: "meters" | "feet" | "us_feet" | null;
  unitTag?: string;
  guess?: "meters" | "feet" | null;
  crs?: string;
  extent_lonlat: [number, number, number, number] | null;
  cell?: number | null;
  problem: string;
};

/** GET /api/work/check. */
export type WorkCheck = { path: string; writable: boolean; problem: string; warnings: string[] };

export type TerrainChoice = { kind: "unavailable" } | { kind: "3dep" } | { kind: "local"; path: string };

export const TR60_REASON = "the flood model needs a Froehlich or MacDonald breach; change it on the Breach step";

// ---- rows ------------------------------------------------------------------------------------------------------

const PROFILE_WORDS: Record<string, string> = { nd: "ND (the DWR DamSafety plugins)", us: "US (the DamIT plugins)" };

export function qgisRow(o: { server: boolean; check: CheckSummary; profile: string; busy?: boolean }): ReadyRow {
  const label = "QGIS & profile";
  const prof = PROFILE_WORDS[o.profile] ?? o.profile;
  const again: Fix = { label: o.check ? "Check again" : "Check QGIS hand-off", action: { kind: "check" } };
  if (!o.server)
    return { key: "qgis", label, tone: "red", text: "No desk server: open DamIT Desk from its icon (or bin/damit-desk) to run models", lines: [], fixes: [] };
  const c = o.check;
  if (!c) return { key: "qgis", label, tone: "amber", text: `Profile ${prof}; the plugins have not been checked yet`, lines: [], fixes: [again] };
  if (c.total === 0) return { key: "qgis", label, tone: "red", text: "qgis_process was not found: install QGIS and the plugins with the suite installer", lines: [], fixes: [again] };
  if (c.missing.length)
    return { key: "qgis", label, tone: "red", text: `${c.missing.length} plugin algorithm${c.missing.length === 1 ? "" : "s"} missing: ${c.missing.join(", ")}`, lines: slowLines(c), fixes: [again] };
  if (c.slow?.length)
    return { key: "qgis", label, tone: "amber", text: `Timed out — check again (QGIS gave no answer in time for ${c.slow.join(", ")}; not missing)`, lines: [], fixes: [again] };
  return { key: "qgis", label, tone: "green", text: `Profile ${prof}: ${c.found} of ${c.total} algorithms found`, lines: [], fixes: [again] };
}

const slowLines = (c: NonNullable<CheckSummary>): RowLine[] =>
  c.slow?.length ? [{ tone: "amber", text: `Timed out (not missing): ${c.slow.join(", ")}` }] : [];

/** Each engine on its own line; the row's tone is the chosen model's. */
export function enginesRow(o: { engines: EnginesInfo | null; model: string; profile: string; server: boolean }): ReadyRow {
  const label = "Engines";
  if (!o.server) return { key: "engines", label, tone: "amber", text: "Not checked: no desk server", lines: [], fixes: [] };
  const e = o.engines;
  if (!e) return { key: "engines", label, tone: "amber", text: "Checking the flood engines on this computer…", lines: [], fixes: [] };
  const anugaChecking = e.anuga.ok === null || Boolean(e.anuga.checking);
  const lines: RowLine[] = [
    { tone: e.boann.ok ? "green" : "amber", text: `Boann: ${e.boann.ok ? "ready" + (e.boann.plugins && Object.keys(e.boann.plugins).length ? ` (${Object.entries(e.boann.plugins).map(([k, v]) => `${k} ${v}`).join(", ")})` : "") : e.boann.problem || "not available"}` },
    { tone: e.lisflood.ok ? "green" : "amber", text: `LISFLOOD-FP: ${e.lisflood.ok ? `ready${e.lisflood.version ? ` (${e.lisflood.version})` : ""}${e.lisflood.path ? ` — ${e.lisflood.path}` : ""}` : e.lisflood.problem || "not installed"}` },
    { tone: e.anuga.ok ? "green" : "amber", text: `ANUGA: ${anugaChecking ? "checking…" : e.anuga.ok ? `ready${e.anuga.path ? ` — ${e.anuga.path}` : ""}` : e.anuga.problem || "not installed"}` },
    { tone: e.hecras.usable ? "green" : "muted", text: `HEC-RAS: ${e.hecras.usable ? `usable (${e.hecras.versions.join(", ")})` : e.hecras.reason || "not usable here"}` },
  ];
  const fixes: Fix[] = [];
  if (!e.lisflood.ok) fixes.push({ label: "Install LISFLOOD-FP", action: { kind: "engine", job: "install_lisflood" } }, { label: "Locate LISFLOOD-FP…", action: { kind: "engine", job: "locate_lisflood" } });
  if (e.anuga.ok === false) fixes.push({ label: "Install ANUGA", action: { kind: "engine", job: "install_anuga" } }, { label: "Locate ANUGA…", action: { kind: "engine", job: "locate_anuga" } });
  // Boann chosen but it cannot run on this computer (no Metal GPU, no CPU build, no compiler): offer LISFLOOD-FP.
  if (o.model === "boann" && e.boann.ok === false && e.lisflood.ok) fixes.unshift({ label: "Use LISFLOOD-FP", action: { kind: "model", model: "lisflood" } });
  const nd = o.profile === "nd";
  const lis = (): { tone: Tone; text: string } =>
    e.lisflood.ok
      ? { tone: "green", text: "LISFLOOD-FP ready" }
      : nd
        ? { tone: "red", text: "LISFLOOD-FP is not installed: the DWR Runner stops without it" }
        : { tone: "amber", text: "LISFLOOD-FP is not installed: the DamIT Runner falls back to its built-in engine, with a warning" };
  let head: { tone: Tone; text: string };
  switch (o.model) {
    case "boann":
      head = e.boann.ok
        ? { tone: "green", text: "Boann ready" }
        : e.boann.ok === null
          ? { tone: "amber", text: `Boann not checked: ${e.boann.problem || "the plugins folder is not known"}` }
          : { tone: "red", text: `Boann cannot run: ${e.boann.problem || "the plugins do not carry it"}` };
      break;
    case "builtin":
      head = { tone: "green", text: "The built-in screening engine needs no install" };
      break;
    case "lisflood":
      head = lis();
      break;
    case "anuga": {
      const l = lis();
      head = l.tone === "red" ? l : anugaChecking ? { tone: "amber", text: "Checking ANUGA…" } : e.anuga.ok ? { tone: l.tone, text: `${l.text}; ANUGA ready` } : { tone: "red", text: "ANUGA is not installed: the ANUGA tier needs it" };
      break;
    }
    case "hecras":
      head = e.hecras.usable ? lis() : { tone: "red", text: `HEC-RAS 2D cannot run here: ${e.hecras.reason || "not usable"}` };
      break;
    default:
      head = { tone: "amber", text: `Unknown flood model ${o.model}` };
  }
  // Only the engines the chosen flood model runs are listed; the rest go under "Other engines" (layout 2026-12-30:
  // with Boann chosen the row still led with HEC-RAS's setup and LISFLOOD-FP / ANUGA Install and Locate buttons).
  const uses: Record<string, string[]> = { boann: ["Boann"], builtin: [], lisflood: ["LISFLOOD-FP"], anuga: ["LISFLOOD-FP", "ANUGA"], hecras: ["HEC-RAS", "LISFLOOD-FP"] };
  const mine = uses[o.model];
  if (!mine) return { key: "engines", label, tone: head.tone, text: head.text, lines, fixes };
  const engineOf = (text: string) => ["Boann", "LISFLOOD-FP", "ANUGA", "HEC-RAS"].find((e) => text.includes(e)) ?? "";
  const mark = <T extends { other?: true }>(x: T, name: string): T => (mine.includes(name) || name === "" ? x : { ...x, other: true });
  return {
    key: "engines",
    label,
    tone: head.tone,
    text: head.text,
    lines: lines.map((l) => mark(l, engineOf(l.text.split(":")[0]))),
    // "Use LISFLOOD-FP" is the way out when the chosen Boann cannot run, so it stays in the row.
    fixes: fixes.map((f) => (f.action.kind === "model" ? f : mark(f, engineOf(f.label)))),
  };
}

export function damRow(dam: DamRecord): ReadyRow {
  const items = runBlockers(dam);
  const nid = nidIdProblem(dam);
  const lines: RowLine[] = items.map((i) => ({ tone: i.kind === "missing" || i.kind === "stop" ? "red" : "amber", text: i.detail }));
  if (nid) lines.push({ tone: "amber", text: nid });
  const fixes: Fix[] = items.map((i) => ({ label: `Fix: ${i.text}`, action: { kind: "focus", step: i.step, target: i.target } }));
  if (nid) fixes.push({ label: "Fix: NID ID", action: { kind: "focus", step: "record", target: '[data-fix="nid"]' } });
  const name = `${dam.name || "This dam"}${dam.nid ? ` (${dam.nid})` : ""}`;
  if (items.length) return { key: "dam", label: "Dam", tone: "red", text: `${name}: ${items.length} thing${items.length === 1 ? "" : "s"} to fix before a run`, lines, fixes };
  return { key: "dam", label: "Dam", tone: nid ? "amber" : "green", text: nid ? `${name}: ${nid}` : `${name}: inputs and location are ready`, lines: nid ? [] : lines, fixes };
}

/**
 * The value at the dam and what its units look like, when the DEM carries no unit tag: "value at the dam: 325.05 →
 * looks like metres (crest 1071 ft = 326.5 m) — use Metres". null when the DEM has a unit, or there is nothing to say.
 */
export function unitsHint(check: DemCheck | null, crestFt: number | null | undefined): { text: string; units: DemUnits | null } | null {
  if (!check?.ok || check.units || check.value == null) return null;
  const v = check.value;
  const crest = crestFt != null && Number.isFinite(crestFt) && crestFt > 0 ? crestFt : null;
  const guess = check.guess ?? guessUnits(v, crest);
  const crestText = crest == null ? "" : ` (crest ${fmt(crest, 0)} ft = ${fmt(crest * 0.3048, 1)} m)`;
  if (guess === "meters") return { text: `value at the dam: ${fmt(v, 2)} → looks like metres${crestText} — use Metres`, units: "meters" };
  if (guess === "feet") return { text: `value at the dam: ${fmt(v, 2)} → looks like feet${crestText} — use Feet`, units: "feet" };
  return { text: `value at the dam: ${fmt(v, 2)}; the DEM carries no unit and the crest does not tell${crestText}: choose the units`, units: null };
}

/** The same rule as dem_fetch.units_guess: the reading 0-300 ft under the crest (or up to 20 ft over) wins. */
export function guessUnits(value: number, crestFt: number | null): "meters" | "feet" | null {
  if (crestFt == null || !Number.isFinite(value)) return null;
  const fits = (
    [
      ["meters", crestFt - value / 0.3048],
      ["feet", crestFt - value],
    ] as const
  )
    .filter(([, below]) => below >= -20 && below <= 300)
    .map(([w, below]) => ({ w, d: Math.abs(below) }))
    .sort((a, b) => a.d - b.d);
  if (fits.length === 1) return fits[0].w;
  if (fits.length === 2 && fits[1].d - fits[0].d > 50) return fits[0].w;
  return null;
}

const fmt = (n: number, d: number) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

/** Whether the drawn downstream area reaches past the DEM (lon/lat boxes), for the Terrain row and the Flood map. */
export function aoiPastDem(aoi: readonly number[] | null | undefined, dem: readonly number[] | null | undefined): boolean {
  if (!aoi || !dem || aoi.length < 4 || dem.length < 4) return false;
  return aoi[0] < dem[0] || aoi[1] < dem[1] || aoi[2] > dem[2] || aoi[3] > dem[3];
}

/**
 * The dam line (PierreD, 2026-12-30: "don't see where to draw dam line or select option to use dam line in database").
 * Never red: both Runners can run without one, from the dam point.
 */
export function damLineRow(o: { dam: DamRecord; dwr: DwrLine | null; profile: string; busy?: boolean; note?: string | null }): ReadyRow {
  const g = o.dam.geometry;
  const has = Boolean(g?.damLine);
  const isDwr = isDwrLine(g, o.dwr);
  const fixes: Fix[] = [];
  if (!o.busy) {
    if (o.dwr?.ok && !isDwr) fixes.push({ label: "Use DWR line", action: { kind: "dam-line", how: "dwr" } });
    if (!has) fixes.push({ label: "Place from terrain", action: { kind: "dam-line", how: "auto" } });
  }
  fixes.push({ label: has ? "Redraw…" : "Draw…", action: { kind: "focus", step: "flood", target: '[data-fix="damLine"]' } });
  const lines: RowLine[] = [];
  if (!has)
    lines.push({
      tone: "muted",
      text:
        o.profile === "nd"
          ? "Without one the DWR Runner looks for DWR's line in the ND offline pack, else works from the dam point."
          : "Without one the Runner works from the dam point.",
    });
  if (has && !g?.reservoirPoint) lines.push({ tone: "amber", text: "No reservoir point, so the desk does not know which side is downstream. Place it on the Flood step." });
  if (o.dwr && !o.dwr.ok) lines.push({ tone: "muted", text: o.dwr.reason });
  if (o.note) lines.push({ tone: "muted", text: o.note });
  const text = o.busy
    ? "Reading the terrain…"
    : isDwr && o.dwr?.ok
      ? `DWR's dam line (DWR-${o.dwr.id})`
      : has
        ? "On the record (drawn, or placed from the terrain)"
        : o.dwr?.ok
          ? `None yet. DWR has one for this dam (DWR-${o.dwr.id})`
          : "None yet";
  return { key: "dam-line", label: "Dam line", tone: has ? "green" : "amber", text, lines, fixes };
}

export function terrainRow(o: {
  terrain: TerrainChoice;
  check: DemCheck | null;
  units: DemUnits;
  crestFt?: number | null;
  aoi?: readonly number[] | null;
}): ReadyRow {
  const label = "Terrain";
  const change: Fix = { label: "Change…", action: { kind: "change-terrain" } };
  const download: Fix = { label: "Download DEM…", action: { kind: "download-dem" } };
  const unitsText = `Units: ${unitLabel(o.units)}`;
  if (o.terrain.kind === "unavailable") return { key: "terrain", label, tone: "amber", text: "The desk server is needed to read or download a DEM", lines: [], fixes: [] };
  if (o.terrain.kind === "3dep")
    return {
      key: "terrain",
      label,
      tone: "amber",
      text: "USGS 3DEP online (applies to all dams): the screening reads it, but the flood model needs a DEM file",
      lines: [{ tone: "muted", text: "Without one, the flood model uses <work>/dem.tif or the data folder's DEM if there is one, else stops." }],
      fixes: [download, change],
    };
  const c = o.check;
  if (!c) return { key: "terrain", label, tone: "amber", text: `Reading the DEM at the dam… (${o.terrain.path})`, lines: [], fixes: [change] };
  if (!c.ok) return { key: "terrain", label, tone: "red", text: c.problem || "the DEM could not be read", lines: [{ tone: "muted", text: o.terrain.path }], fixes: [download, change] };
  const lines: RowLine[] = [{ tone: "muted", text: `${o.terrain.path}${c.crs ? ` · ${c.crs}` : ""}${c.cell ? ` · ${fmt(c.cell, c.cell < 1 ? 3 : 1)} cell` : ""} · applies to all dams` }];
  const fixes: Fix[] = [change];
  let tone: Tone = "green";
  let text = c.value_m != null ? `Ground at the dam ${fmt(c.value_m, 2)} m · ${unitsText}` : `${unitsText}`;
  if (o.units === "auto") {
    if (c.units) text = `Ground at the dam ${fmt(c.value_m ?? c.value ?? 0, 2)} m (the DEM says ${unitLabel(c.units).toLowerCase()}) · ${unitsText}`;
    else {
      const hint = unitsHint(c, o.crestFt);
      tone = "amber";
      text = `The DEM carries no unit: ${hint?.text ?? "choose the units"}`;
      if (hint?.units) fixes.unshift({ label: `Use ${unitLabel(hint.units)}`, action: { kind: "units", units: hint.units } });
    }
  } else if (c.units && c.units !== o.units) {
    tone = "amber";
    text = `The DEM says ${unitLabel(c.units).toLowerCase()} but ${unitsText}`;
    fixes.unshift({ label: "Read from the DEM", action: { kind: "units", units: "auto" } });
  }
  if (aoiPastDem(o.aoi, c.extent_lonlat)) {
    tone = tone === "green" ? "amber" : tone;
    lines.push({ tone: "amber", text: "The drawn downstream area extends past this DEM: the model stops at its edge. Download a larger DEM." });
    fixes.push(download);
  }
  return { key: "terrain", label, tone, text, lines, fixes };
}

/** Why a flood model option cannot run, or null (shown as the option's tooltip and inline, before Run). */
export function modelOptionProblem(o: { value: string; engines: EnginesInfo | null; method: BreachMethod }): string | null {
  if (o.method === "tr60") return TR60_REASON;
  if (o.value === "hecras" && o.engines && !o.engines.hecras.usable) return o.engines.hecras.reason || "HEC-RAS 2D is not usable on this computer";
  return null;
}

export type ModelState = {
  model: string;
  solver: string;
  purpose: Purpose;
  units: DemUnits;
  cellM?: number;
  maxRuns?: number;
  maxHr?: number;
  route?: "rundam" | "nd-cli" | "us-cli";
  profile?: string;
};

/** The Final purpose's rules and the options that cannot run, as the Model row. */
export function modelRow(o: {
  state: ModelState;
  dam: DamRecord;
  engines: EnginesInfo | null;
  demCheck: DemCheck | null;
  terrain: TerrainChoice;
  crestFt?: number | null;
}): ReadyRow {
  const label = "Model";
  const s = o.state;
  const summary = floodRunSummary({ model: s.model, solver: s.solver, cellM: s.cellM, maxRuns: s.maxRuns, maxHr: s.maxHr, route: s.route, profile: s.profile });
  const lines: RowLine[] = [];
  const fixes: Fix[] = [];
  const problem = modelOptionProblem({ value: s.model, engines: o.engines, method: o.dam.method });
  if (problem) {
    lines.push({ tone: "red", text: problem });
    fixes.push(o.dam.method === "tr60" ? { label: "Change the breach method", action: { kind: "focus", step: "breach", target: '[data-fix="method"]' } } : { label: "Use LISFLOOD-FP", action: { kind: "model", model: "lisflood" } });
  }
  if (s.purpose === "final") {
    if (!finalModelOk(s.model, s.solver)) {
      lines.push({ tone: "red", text: "Final needs LISFLOOD-FP, the ANUGA tier or Boann's shock-capturing solver (FV1); Boann fast and the built-in engine are for screening" });
      fixes.push({ label: "Use LISFLOOD-FP", action: { kind: "model", model: "lisflood" } });
    }
    if (!o.dam.statedDatum) {
      lines.push({ tone: "red", text: "Final needs a stated datum on the Record step" });
      fixes.push({ label: "Fix: stated datum", action: { kind: "focus", step: "record", target: '[data-fix="statedDatum"]' } });
    }
    const known = s.units !== "auto" || Boolean(o.terrain.kind === "local" && o.demCheck?.ok && o.demCheck.units);
    if (!known) {
      lines.push({ tone: "red", text: 'Final needs the DEM\'s units: "Read from the DEM" only when the DEM carries a unit' });
      const hint = unitsHint(o.demCheck, o.crestFt);
      if (hint?.units) fixes.push({ label: `Use ${unitLabel(hint.units)}`, action: { kind: "units", units: hint.units } });
      else fixes.push({ label: "Change…", action: { kind: "change-terrain" } });
    }
  }
  const first = lines.find((l) => l.tone === "red");
  return {
    key: "model",
    label,
    tone: first ? "red" : "green",
    text: first ? first.text : `${s.purpose === "final" ? "Final" : "Screening"}: ${summary}`,
    lines: lines.filter((l) => l !== first),
    fixes,
  };
}

/** Windows path warnings for the work folder, before the server answers (the server adds the same). */
export function pathWarnings(path: string, windows: boolean): string[] {
  if (!windows || !path) return [];
  const out: string[] = [];
  if (/\s/.test(path)) out.push("the path has spaces, which some QGIS tools and LISFLOOD-FP cannot take; a short folder such as C:\\dams is safer");
  if (path.length > 80) out.push(`the path is long (${path.length} characters); the model's own files under it can pass Windows' 260-character limit`);
  return out;
}

export function outputRow(o: { work: WorkCheck | null; typed: string; windows: boolean; server: boolean }): ReadyRow {
  const label = "Output";
  const fix: Fix = { label: "Change the work folder", action: { kind: "work" } };
  if (!o.server) return { key: "output", label, tone: "amber", text: "Not checked: no desk server", lines: [], fixes: [] };
  if (!o.work) return { key: "output", label, tone: "amber", text: "Checking the work folder…", lines: [], fixes: [fix] };
  if (o.work.problem || !o.work.writable) return { key: "output", label, tone: "red", text: o.work.problem || `the desk cannot write in ${o.work.path}`, lines: [], fixes: [fix] };
  const warnings = [...new Set([...(o.work.warnings ?? []), ...pathWarnings(o.work.path, o.windows)])];
  if (warnings.length) return { key: "output", label, tone: "amber", text: `Work folder ${o.work.path}: ${warnings[0]}`, lines: warnings.slice(1).map((t) => ({ tone: "amber", text: t })), fixes: [fix] };
  return { key: "output", label, tone: "green", text: `Work folder ${o.work.path} (writable)`, lines: [], fixes: [fix] };
}

/** Why Run is disabled: the first red row, in words; null when nothing is red. */
export function runDisabledReason(rows: readonly ReadyRow[]): string | null {
  const red = rows.find((r) => r.tone === "red");
  return red ? `${red.label}: ${red.text}` : null;
}

// ---- the Run chain -------------------------------------------------------------------------------------------

export type ChainPath = "/api/folder" | "/api/screen" | "/api/model" | "/api/classify";
export const CHAIN: readonly { path: ChainPath; n: number; label: string }[] = [
  { path: "/api/folder", n: 1, label: "Write folder" },
  { path: "/api/screen", n: 2, label: "Screening" },
  { path: "/api/model", n: 3, label: "Flood model" },
  { path: "/api/classify", n: 4, label: "Classify" },
];
export type StepStatus = "pending" | "running" | "done" | "partial" | "failed" | "cancelled" | "skipped";
export type ChainStep = { path: ChainPath; n: number; label: string; status: StepStatus; log: string; secs: number };

export function newChain(): ChainStep[] {
  return CHAIN.map((c) => ({ ...c, status: "pending", log: "", secs: 0 }));
}

/** One step finished: its status, and the later steps skipped when it did not finish (a partial screening goes on). */
export function chainAfter(steps: readonly ChainStep[], i: number, end: { ok: boolean; cancelled: boolean; partial: boolean }, log: string, secs: number): { steps: ChainStep[]; next: boolean } {
  const status: StepStatus = end.cancelled ? "cancelled" : end.ok ? "done" : end.partial ? "partial" : "failed";
  const next = status === "done" || status === "partial";
  return {
    steps: steps.map((s, j) => (j === i ? { ...s, status, log, secs } : j > i && !next ? { ...s, status: "skipped" } : s)),
    next,
  };
}

/** The flood model result banner's button for a run that stopped on a missing engine (qgis_run run_model `fix`). */
export function fixButton(fix: string | null | undefined): { label: string; action: FixAction } | null {
  switch (fix) {
    case "install_lisflood":
      return { label: "Install LISFLOOD-FP", action: { kind: "engine", job: "install_lisflood" } };
    case "install_anuga":
      return { label: "Install ANUGA", action: { kind: "engine", job: "install_anuga" } };
    case "locate_lisflood":
      return { label: "Locate LISFLOOD-FP…", action: { kind: "engine", job: "locate_lisflood" } };
    case "locate_anuga":
      return { label: "Locate ANUGA…", action: { kind: "engine", job: "locate_anuga" } };
    case "choose_engine":
      return { label: "Use Boann", action: { kind: "model", model: "boann" } };
    // Boann cannot run on this computer (engines.py boann_device: no Metal GPU, no CPU build, no compiler).
    case "choose_lisflood":
      return { label: "Use LISFLOOD-FP", action: { kind: "model", model: "lisflood" } };
    default:
      return null;
  }
}

/**
 * The result banner's buttons for a failed job (job-errors.ts explainFailure's fixId; field test 2026-12-01). "retry"
 * starts the same job again.
 */
export function failureFixes(fixId: FailureFixId): Fix[] {
  switch (fixId) {
    case "install_lisflood":
      return [{ label: "Install LISFLOOD-FP", action: { kind: "engine", job: "install_lisflood" } }];
    case "install_anuga":
      return [{ label: "Install ANUGA", action: { kind: "engine", job: "install_anuga" } }];
    case "units":
      return [{ label: "Elevation units…", action: { kind: "focus", step: "flood", target: '[data-testid="terrain-dem-units"]' } }];
    case "pick_on_map":
      return [{ label: "Pick on map", action: { kind: "focus", step: "flood", target: '[data-fix="map"]' } }];
    case "retry_dem":
      return [
        { label: "Retry", action: { kind: "retry" } },
        { label: "Download DEM…", action: { kind: "download-dem" } },
        { label: "Choose a local DEM", action: { kind: "change-terrain" } },
      ];
    case "terrain":
      return [{ label: "Check the terrain", action: { kind: "change-terrain" } }];
    case "pick_nid":
      return [{ label: "Pick from the NID", action: { kind: "focus", step: "record", target: '[data-fix="nid"]' } }];
    case "internet":
      return [{ label: "Retry", action: { kind: "retry" } }];
    default:
      return [];
  }
}

/** What Install ANUGA downloads and writes, shown with a confirm before it starts (engines.py install_anuga). */
export const ANUGA_INSTALL_NOTE =
  "Install ANUGA: about 355 MB to download (the suite downloader's offline packages) and about 1.7 GB on disk, a few minutes. It runs the suite installer's offline conda create of the ndanuga environment.";

// ---- the Download DEM dialog ---------------------------------------------------------------------------------

export type DemArea = { kind: "auto" } | { kind: "buffer"; mi: number } | { kind: "custom"; mi: number };
export const DEM_BUFFERS_MI = [5, 10, 15, 20, 30] as const;
export const DEFAULT_DEM_BUFFER_MI = 15;
export const DEM_GRIDS: readonly { cellM: number; label: string }[] = [
  { cellM: 10, label: "10 m (default)" },
  { cellM: 5, label: "5 m" },
  { cellM: 3, label: "3 m" },
  { cellM: 1, label: "1 m lidar tiles" },
];
export const LARGE_DEM_CELLS = 50_000_000;
const MI_M = 1609.344;
const TILE_PX = 1200;
const AUTO_MARGIN_M = 1000;

export type DemEstimate = { widthM: number; heightM: number; cells: number; mb: number; requests: number; warning: string | null; areaText: string };

/**
 * The box the server will download (qgis_run.dem_area) as cells and MB (float32, before compression), before
 * starting. Auto: the drawn downstream area and the dam plus 1 km (else the 15 mi buffer); a buffer: a square of
 * twice the miles a side. Over 50 M cells is a warning.
 */
export function demEstimate(o: { area: DemArea; cellM: number; lat?: number | null; lon?: number | null; aoi?: readonly number[] | null }): DemEstimate {
  let w: number;
  let h: number;
  let areaText: string;
  if (o.area.kind === "auto" && o.aoi && o.aoi.length >= 4 && o.lat != null && o.lon != null) {
    const [aw, as, ae, an] = o.aoi;
    const lat0 = (Math.min(as, o.lat) + Math.max(an, o.lat)) / 2;
    w = (Math.max(ae, o.lon) - Math.min(aw, o.lon)) * 111_320 * Math.cos((lat0 * Math.PI) / 180) + 2 * AUTO_MARGIN_M;
    h = (Math.max(an, o.lat) - Math.min(as, o.lat)) * 110_574 + 2 * AUTO_MARGIN_M;
    areaText = "the drawn downstream area and the dam, plus 1 km";
  } else {
    const mi = o.area.kind === "auto" ? DEFAULT_DEM_BUFFER_MI : Math.min(Math.max(o.area.mi, 0.5), 100);
    w = h = 2 * mi * MI_M;
    areaText = o.area.kind === "auto" ? `no downstream area is drawn: ${mi} mi around the dam` : `${mi} mi around the dam`;
  }
  const cell = o.cellM > 0 ? o.cellM : 10;
  const cells = Math.ceil(w / cell) * Math.ceil(h / cell);
  const mb = (cells * 4) / 1e6;
  const requests = Math.ceil(w / (TILE_PX * cell)) * Math.ceil(h / (TILE_PX * cell));
  const warning =
    cells > LARGE_DEM_CELLS
      ? `About ${fmt(cells / 1e6, 0)} M cells (${fmt(mb, 0)} MB): a large download and a slow model. A coarser grid or a smaller area is faster.`
      : null;
  return { widthM: w, heightM: h, cells, mb, requests, warning, areaText };
}

/** "custom" miles typed: a positive number, else null. */
export function customMiles(text: string): number | null {
  const n = Number(text.trim());
  return text.trim() !== "" && Number.isFinite(n) && n > 0 && n <= 100 ? n : null;
}

/** A downstream bearing typed (deg from north), else null (blank = centred on the dam). */
export function bearingValue(text: string): number | null {
  const n = Number(text.trim());
  return text.trim() !== "" && Number.isFinite(n) ? ((n % 360) + 360) % 360 : null;
}

// ---- per-dam run fields ----------------------------------------------------------------------------------------

/** Everything the run panel keeps per dam (the work folder and the DEM units are desk-wide). */
export type RunFields = {
  v: 2;
  model: string;
  boannSolver: string;
  screenEngine: string;
  purpose: Purpose;
  maxRuns: string;
  durationMaxHr: string;
  depth: string;
  velocity: string;
  dv: string;
  wse: string;
  nonbreach: string;
  arrival: string;
  railLookup: string;
  source: string;
  /** Set once when an old model choice moved to Boann: the note says so until dismissed or switched back. */
  migratedFrom?: string;
};

export const DEFAULT_RUN_FIELDS: RunFields = {
  v: 2,
  model: DEFAULT_FLOOD_MODEL,
  boannSolver: DEFAULT_BOANN_SOLVER,
  screenEngine: DEFAULT_SCREEN_ENGINE,
  purpose: "screening",
  maxRuns: "",
  durationMaxHr: "",
  depth: "",
  velocity: "",
  dv: "",
  wse: "",
  nonbreach: "",
  arrival: "",
  railLookup: "",
  source: "data",
};

const STR_KEYS = ["boannSolver", "screenEngine", "maxRuns", "durationMaxHr", "depth", "velocity", "dv", "wse", "nonbreach", "arrival", "railLookup", "source"] as const;
/** Old model choices that move to Boann once (PierreD, 2026-12-01: "default to boann"). */
export const MIGRATED_MODELS = ["lisflood", "builtin"] as const;

/**
 * One dam's saved fields, read back: unknown keys and bad values dropped, a model the list does not have reset to
 * Boann, and (once: a record without v 2) an old "lisflood" / "builtin" choice moved to Boann with migratedFrom set.
 */
export function parseRunFields(raw: unknown): RunFields {
  const out: RunFields = { ...DEFAULT_RUN_FIELDS };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  for (const k of STR_KEYS) if (typeof r[k] === "string") out[k] = r[k] as string;
  if (r.purpose === "final" || r.purpose === "screening") out.purpose = r.purpose;
  const model = typeof r.model === "string" && FLOOD_MODELS.some((m) => m.value === r.model) ? r.model : DEFAULT_FLOOD_MODEL;
  if (r.v !== 2 && (MIGRATED_MODELS as readonly string[]).includes(model)) {
    out.model = DEFAULT_FLOOD_MODEL;
    out.migratedFrom = model;
  } else {
    out.model = model;
    if (typeof r.migratedFrom === "string" && (MIGRATED_MODELS as readonly string[]).includes(r.migratedFrom)) out.migratedFrom = r.migratedFrom;
  }
  return out;
}

/** The note an old choice gets once it moved to Boann. */
export function migrationNote(f: RunFields): string | null {
  if (!f.migratedFrom) return null;
  const label = FLOOD_MODELS.find((m) => m.value === f.migratedFrom)?.label ?? f.migratedFrom;
  return `Default engine is now Boann; your earlier choice was ${label}`;
}

/** The saved map of dam id → fields (localStorage), parsed; anything else is dropped. */
export function parseRunFieldsMap(raw: unknown): Record<string, RunFields> {
  const out: Record<string, RunFields> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) out[id] = parseRunFields(v);
  return out;
}

/** The drawn downstream area's lon/lat box [west, south, east, north], or null. */
export function aoiBox(dam: DamRecord): [number, number, number, number] | null {
  const coords = dam.geometry?.aoi?.geometry?.coordinates as unknown;
  const flat: number[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) {
      if (v.length >= 2 && typeof v[0] === "number" && typeof v[1] === "number") flat.push(v[0], v[1]);
      else v.forEach(walk);
    }
  };
  walk(coords);
  if (flat.length < 6) return null;
  const xs = flat.filter((_, i) => i % 2 === 0);
  const ys = flat.filter((_, i) => i % 2 === 1);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
