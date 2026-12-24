/**
 * One-click study report (Boann complete-program review 2026-12-07, "One-click report"; phase 3 of the New study
 * wizard, app/docs/new-study.md): one portrait Letter PDF with the study, its inputs and where each came from, the
 * assumptions, the pre-run checks, a map (when one is on screen), the results of record, the affected structures and
 * roads, mass balance, and the engine's validation summary. Written by ./pdf.ts (no dependency, works offline).
 *
 * Pure: the pages are built from the record, its analysis, the checks and an optional map picture, so the whole
 * layout is tested without a browser. The button is src/components/crest/StudyReport.tsx.
 */
import { buildPdf, type PdfImage, type PdfPage, type PdfText, wrap } from "./pdf.ts";
import type { TerrainArea } from "./layer-of-record.ts";
import { noVelocity } from "./paper.ts";
import { roughnessOf } from "./routing.ts";
import { receptorName } from "./samples.ts";
import { aepWords, channelText, RAIN_ARI, rainDepth, rainRows, rainSourceText } from "./study-inputs.ts";
import { ACCURACY_PRESETS, riverText, STUDY_TEMPLATES, stormText, type StudyCheck, type StudyChoice } from "./study.ts";
import type { Analysis, DamRecord, HazardResult, ResultsOfRecord } from "./types.ts";

export const LETTER_PORTRAIT = { w: 612, h: 792 };
const M = 50;
const BODY_W = LETTER_PORTRAIT.w - 2 * M;
const BOTTOM = LETTER_PORTRAIT.h - 62;

export const REPORT_DISCLAIMER =
  "A screening study made with DamIT Desk. Not an official hazard class and not a mapped flood extent: the engineer of record and the regulating agency make the determination.";

/**
 * What the engine has been checked against (Boann validation record, December 2026; the review doc's "Where Boann
 * stands today"). Benchmark checks on published cases, not a guarantee for this dam.
 */
export const VALIDATION_SUMMARY: readonly string[] = [
  "UK Environment Agency 2D benchmark suite (SC120002): Boann ACC matches LISFLOOD-FP within 1 mm on the tests run.",
  "HEC-RAS 2D, Bald Eagle Creek dam break: inundation agreement CSI 0.97.",
  "Toce River physical model (urban dam break): DG2 peak depths within 1-3 cm at all 9 gauges.",
  "Thacker analytical solution: FV1 and DG2 reproduce it exactly; Malpasset 1959 dam failure run against the surveyed gauges.",
  "GPU and CPU runs of the same case agree to about 1 cm.",
];

export type ReportInput = {
  dam: DamRecord;
  /** The analysis of record (the imported run's when there is one). */
  result: Analysis;
  study?: StudyChoice;
  checks: readonly StudyCheck[];
  /** Run panel settings: what will run or ran. */
  run: { engine: string; cellM: number; purpose: "screening" | "final" };
  sourceLabel: string;
  /** The one Manning's n the flood model uses without land cover (Settings), default 0.05. */
  modelN?: number;
  ref?: ResultsOfRecord | null;
  /** The terrain layer's area when that layer is the record; depth, speed and reach stay the schematic strip's. */
  terrain?: TerrainArea | null;
  hazard?: HazardResult | null;
  map?: { jpeg: Uint8Array; width: number; height: number; note?: string } | null;
  version: string;
  now: Date;
};

const n0 = (v: number | null | undefined, d = 0, unit = "") =>
  v == null || !Number.isFinite(v) ? "not given" : `${v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}${unit}`;

/** A small top-to-bottom layout engine over pdf.ts pages: new page when the next block does not fit. */
class Layout {
  pages: PdfPage[] = [];
  y = 0;
  private page!: PdfPage;
  constructor() {
    this.newPage();
  }
  newPage() {
    this.page = { texts: [], images: [] };
    this.pages.push(this.page);
    this.y = M + 6;
  }
  need(h: number) {
    if (this.y + h > BOTTOM) this.newPage();
  }
  text(t: PdfText) {
    this.page.texts.push(t);
  }
  image(im: PdfImage) {
    this.page.images.push(im);
  }
  heading(s: string) {
    this.need(40);
    this.y += 14;
    this.text({ x: M, y: this.y, size: 12.5, text: s, bold: true });
    this.y += 6;
  }
  para(s: string, size = 9.5, gray = 0) {
    for (const line of wrap(s, size, BODY_W)) {
      this.need(size + 4);
      this.y += size + 3;
      this.text({ x: M, y: this.y, size, text: line, gray });
    }
  }
  bullets(items: readonly string[], size = 9.5, mark = "-") {
    for (const it of items) {
      const lines = wrap(it, size, BODY_W - 14);
      lines.forEach((line, i) => {
        this.need(size + 4);
        this.y += size + 3;
        if (i === 0) this.text({ x: M, y: this.y, size, text: mark, bold: mark !== "-" });
        this.text({ x: M + 14, y: this.y, size, text: line });
      });
    }
  }
  /** Columns with widths in points; long cells wrap; the header repeats on a new page. */
  table(head: readonly string[], widths: readonly number[], rows: readonly (readonly string[])[], size = 8.5) {
    const drawHead = () => {
      this.y += size + 5;
      let x = M;
      head.forEach((h, i) => {
        this.text({ x, y: this.y, size, text: h, bold: true });
        x += widths[i];
      });
      this.y += 2;
    };
    this.need(3 * (size + 4));
    drawHead();
    for (const r of rows) {
      const cells = r.map((c, i) => wrap(c, size, widths[i] - 6));
      const h = Math.max(1, ...cells.map((c) => c.length)) * (size + 2.5);
      if (this.y + h + 4 > BOTTOM) {
        this.newPage();
        drawHead();
      }
      let x = M;
      cells.forEach((lines, i) => {
        lines.forEach((line, j) => this.text({ x, y: this.y + (size + 2.5) * (j + 1), size, text: line, gray: i === 0 ? 0 : 0.1 }));
        x += widths[i];
      });
      this.y += h + 2;
    }
  }
}

const PROV_WORD: Record<string, string> = { NID: "NID", DWR: "ND DWR", DEM: "DEM" };
function provenance(dam: DamRecord, field: string): string {
  const p = dam.provenance?.[field];
  if (!p) return "entered";
  const now = (dam as unknown as Record<string, unknown>)[field];
  const edited = typeof p.value === "number" && typeof now === "number" && Number.isFinite(now) && Math.abs(now - p.value) > 1e-6;
  return `${PROV_WORD[p.src] ?? p.src}${p.field ? ` (${p.field})` : ""}${edited ? ", edited" : ""}`;
}

/** The report's file name, e.g. nd00199_study_report.pdf. */
export function studyReportName(dam: Pick<DamRecord, "nid" | "id">): string {
  return `${(dam.nid || dam.id || "dam").toLowerCase().replace(/[^a-z0-9]/g, "_")}_study_report.pdf`;
}

/** Mass balance as the report states it: the run's own figure when it is known, else why not. */
export function massBalanceLines(ref: ResultsOfRecord | null | undefined): string[] {
  if (!ref) return ["No model run is the source of record yet: the desk estimate routes the breach hydrograph and has no grid to balance."];
  const s = ref.stats;
  const out = [
    "The run's volume error is not in the files the desk imports (depth, velocity, arrival, WSE rasters); see the run's own log or run.json.",
  ];
  if (s.edgeWetCells > 0)
    out.push(`Water at the grid edge: ${s.edgeWetCells.toLocaleString("en-US")} wet cells on the outer edge, so some flood volume may have left the model. Treat the extent as a lower bound.`);
  else out.push("No wet cells on the grid edge: the flood stayed inside the model.");
  return out;
}

/** The report's pages (pure). */
export function studyReportPages(o: ReportInput): PdfPage[] {
  const L = new Layout();
  const { dam, result } = o;
  const t = o.study ? STUDY_TEMPLATES[o.study.type] : null;
  const p = o.study ? ACCURACY_PRESETS[o.study.accuracy] : null;
  const date = o.now.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

  // Title block.
  L.text({ x: M, y: L.y + 8, size: 8.5, text: "DAMIT DESK · STUDY REPORT", bold: true, gray: 0.35 });
  L.y += 26;
  for (const line of wrap(`${dam.name}${dam.nid ? ` (${dam.nid})` : ""}`, 18, BODY_W, true)) {
    L.text({ x: M, y: L.y, size: 18, text: line, bold: true });
    L.y += 21;
  }
  L.text({ x: M, y: L.y, size: 12, text: t ? `${t.label} · ${p!.label}` : "Dam-breach screening", gray: 0.2 });
  L.y += 6;
  L.para(`Prepared ${date} with ${o.version}. Source of record: ${o.sourceLabel}.`, 9, 0.3);
  const cls = o.hazard?.suggestedClass;
  L.para(
    cls
      ? `Suggested class (${o.hazard?.ranPresetLabel || o.hazard?.choiceText || "chosen rules"}): ${cls}. Desk screen: ${result.screen.label}.`
      : `Desk screen: ${result.screen.label}. No classification run yet for this record.`,
    10.5,
  );
  L.para(REPORT_DISCLAIMER, 8.5, 0.35);

  // 1 Study.
  L.heading("1. Study");
  L.table(
    ["Item", "Value"],
    [150, BODY_W - 150],
    [
      ["Study type", t ? `${t.label}: ${t.plain}` : "Not set up with New study (classic record)"],
      ["Accuracy", p ? `${p.label}: ${p.detail}` : "Chosen under Advanced"],
      ["Run settings", `${o.run.engine} · ${n0(o.run.cellM, o.run.cellM < 1 ? 2 : 0)} m cells · purpose ${o.run.purpose}`],
      ["Location", dam.lat != null && dam.lon != null ? `${dam.lat.toFixed(5)}, ${dam.lon.toFixed(5)} (WGS 84)${dam.county ? ` · ${dam.county} County` : ""}` : "not given"],
    ],
  );

  // 2 Inputs.
  L.heading("2. Inputs and where they came from");
  const datum = dam.statedDatum || "not stated";
  L.table(
    ["Input", "Value", "Source"],
    [150, 160, BODY_W - 310],
    [
      ["Dam height", n0(dam.heightFt, 1, " ft"), provenance(dam, "heightFt")],
      ["Storage", n0(dam.storageAcFt, 0, " ac-ft"), provenance(dam, "storageAcFt")],
      ["Dam length", n0(dam.lengthFt, 0, " ft"), provenance(dam, "lengthFt")],
      ["Crest elevation", `${n0(dam.crestFt, 2, " ft")} (${datum})`, provenance(dam, "crestFt")],
      ["Breach bottom", `${n0(dam.streambedFt, 2, " ft")} (${datum})`, provenance(dam, "streambedFt")],
      ["Surface area", n0(dam.surfaceAreaAc, 0, " ac"), provenance(dam, "surfaceAreaAc")],
      ["Drainage area", n0(dam.drainageMi2, 1, " mi²"), provenance(dam, "drainageMi2")],
      ["Failure mode", dam.failureMode, t?.failureMode === dam.failureMode ? "study template" : "entered"],
      ["Breach method", result.breach.label, "desk"],
      ["Manning's n", `${n0(roughnessOf(dam.roughness).nFloodplain, 3)} floodplain, ${n0(roughnessOf(dam.roughness).nChannel, 3)} channel`, dam.roughness ? "record" : "desk default"],
      ["Structures", `${dam.receptors.length.toLocaleString("en-US")} on the record`, dam.receptorSource === "nd911" ? "ND 911 address points" : dam.receptorSource === "nsi" ? "USACE NSI" : "entered"],
      ["Flood model roughness", dam.landcover?.use ? "by land-cover class (Runner's NLCD table)" : `one n, ${o.modelN ?? 0.05}`, dam.landcover?.use ? `${dam.landcover.source}${dam.landcover.fetchedUtc ? `, fetched ${dam.landcover.fetchedUtc.slice(0, 10)}` : ""}` : "Settings"],
      ["Rainfall, 24 h 100-yr", dam.rainfall ? n0(rainDepth(dam.rainfall, "24-hr", 100), 2, " in") : "not loaded", dam.rainfall ? rainSourceText(dam.rainfall) : "—"],
      ...(o.study?.type === "storm" && o.study.storm ? [["Design storm", stormText(o.study.storm, dam.rainfall), "study (rain on the whole DEM)"]] : []),
      ...(o.study?.type === "river" && o.study.river ? [["River flood", riverText(o.study.river), `${o.study.river.peakSource ?? "peak entered"}; in at the dam, no breach`]] : []),
      ...(dam.crossings ? [["Streams & crossings", `${channelText(dam.crossings)}; ${dam.crossings.crossings.length} road crossing${dam.crossings.crossings.length === 1 ? "" : "s"}`, dam.crossings.source]] : []),
    ],
  );
  if (o.study?.type === "river" && dam.streamstats) {
    const ss = dam.streamstats;
    L.para(
      `Peak flows at the dam, ${ss.source}${ss.drainageMi2 != null ? `, basin ${ss.drainageMi2} mi²` : ""}${ss.fetchedUtc ? `, fetched ${ss.fetchedUtc.slice(0, 10)}` : ""}: ` +
        ss.peaks.map((p) => `${aepWords(p)} ${Math.round(p.cfs).toLocaleString("en-US")} cfs${p.sePercent != null ? ` (±${p.sePercent}%)` : ""}`).join("; ") +
        `. Regional regression estimates for an unregulated site${ss.citation ? `: ${ss.citation.replace(/\.$/, "")}` : ""}.${ss.outOfRange.length ? ` Outside the equations' range: ${ss.outOfRange.join(", ")}.` : ""}`,
    );
  }
  if (dam.crossings && dam.crossings.crossings.length) {
    const x = dam.crossings;
    L.para(
      `Road crossings over a mapped stream in the study area, ${x.source}${x.fetchedUtc ? `, fetched ${x.fetchedUtc.slice(0, 10)}` : ""}. ` +
        `The model treats each road as a solid fill unless a culvert or bridge is cut there, so the flood can pond behind it; confirm a culvert at each, or model the road holding water back. The desk does not carry culvert sizes.`,
    );
    L.table(
      ["Road", "Stream", "From dam"],
      [BODY_W * 0.42, BODY_W * 0.42, BODY_W * 0.16],
      x.crossings
        .slice(0, 20)
        .map((c) => [`${c.road ?? "a road"}${c.roadClass ? ` (${c.roadClass})` : ""}`, `${c.stream ?? "a stream"}${c.streamOrder != null ? ` (order ${c.streamOrder})` : ""}`, c.distM != null ? `${c.distM} m` : "—"]),
    );
  }
  if (dam.rainfall) {
    const rows = rainRows(dam.rainfall);
    L.para(`Rainfall at the dam, ${rainSourceText(dam.rainfall)} (partial-duration series, inches)${dam.rainfall.fetchedUtc ? `, fetched ${dam.rainfall.fetchedUtc.slice(0, 10)}` : ""}:`);
    L.table(
      ["Duration", ...RAIN_ARI.map((a) => `${a}-yr`)],
      [90, ...RAIN_ARI.map(() => (BODY_W - 90) / RAIN_ARI.length)],
      rows.map((r) => [r.label, ...r.depths.map((d) => (d == null ? "–" : d.toFixed(2)))]),
    );
  }

  // 3 Assumptions.
  L.heading("3. Assumptions");
  const b = result.breach;
  L.bullets([
    `Breach: ${b.label}; bottom width ${n0(b.bottomWidthFt, 0, " ft")}, average width ${n0(b.widthFt, 0, " ft")}, side slope ${n0(b.sideSlope, 2)}H:1V, formation ${n0(b.timeHr, 2, " h")}${b.capped ? " (width capped at the dam length)" : ""}.`,
    `Starting pool: ${b.startPoolLabel} (${n0(b.startPoolNavdFt, 2, " ft NAVD 88")}); head on the breach ${n0(b.headFt, 1, " ft")}; released volume ${n0(b.volumeAcFt, 0, " ac-ft")}.`,
    `Peak breach outflow ${n0(b.peakCfs, 0, " cfs")} (routed); Froehlich regression check ${n0(b.empiricalPeakCfs, 0, " cfs")}.`,
    `Datum: ${result.datum.rule}.`,
    dam.landcover?.use
      ? "Flood model roughness by land-cover class (NLCD), with the Runner's own n for each class; the desk's quick estimate keeps one n. Culverts and bridges only where the run's engine reads them; none are drawn by the desk."
      : "One Manning's n over the whole flood model grid (land-cover roughness not switched on). Culverts and bridges only where the run's engine reads them; none are drawn by the desk.",
    ...b.notes,
  ]);

  // 4 Checks.
  L.heading("4. Pre-run checks");
  if (!o.checks.length)
    L.para(
      o.study?.type === "storm"
        ? "All study checks passed: location, DEM on this computer, coordinate system and coverage, Atlas 14 rainfall at the dam, the DEM against the drainage area, losses and land cover."
        : o.study?.type === "river"
          ? "All study checks passed: location, DEM on this computer, coordinate system and coverage, a peak flow."
          : "All study checks passed: location, dam point on the dam line, DEM coordinate system and coverage, cell size against the breach, domain size, failure mode.",
    );
  else L.bullets(o.checks.map((c) => `${c.tone === "red" ? "NOT PASSED" : c.tone === "amber" ? "Warning" : "Passed"}: ${c.text}`));
  const flags = [...(result.datum.flags ?? []), ...(result.flood.flags ?? [])].map((f) => `${f.code}: ${f.text}`);
  if (flags.length) {
    L.para("Desk review flags:", 9.5);
    L.bullets(flags.slice(0, 12), 8.5);
  }

  // 5 Map.
  if (o.map) {
    const w = BODY_W;
    const h = Math.min(330, (w * o.map.height) / o.map.width);
    const ww = (h * o.map.width) / o.map.height;
    L.need(h + 60);
    L.heading("5. Map");
    L.image({ jpeg: o.map.jpeg, width: o.map.width, height: o.map.height, x: M, y: L.y + 6, w: ww, h });
    L.y += h + 8;
    if (o.map.note) L.para(o.map.note, 8, 0.35);
  } else {
    L.heading("5. Map");
    L.para("No map: none was on screen and the record has no mapped structures or downstream area to sketch. Open the Workflow map, then make the report again to include it.", 9, 0.35);
  }

  // 6 Results.
  L.heading("6. Results");
  const s = o.ref?.stats;
  const terrain = s ? null : o.terrain;
  const est = terrain ? "desk estimate, schematic strip" : "desk estimate";
  // No stations: the desk computed no flood (elevations missing), so its zeros are not results.
  const none = !s && !result.flood.stations.length;
  const speed = result.flood.maxVelocityFps;
  const resRows: string[][] = [
    ["Source of record", o.sourceLabel],
    ["Peak breach discharge", n0(b.peakCfs, 0, " cfs")],
    ["Deepest flood (downstream)", s ? n0(s.peakDepthFt, 1, " ft") : none ? "not computed" : `${n0(result.flood.maxDepthFt, 1, " ft")} (${est})`],
    ["Wet area", s ? n0(s.wetAc, 0, " ac") : terrain ? `${n0(terrain.acres, 0, " ac")} (${terrain.label})` : none ? "not computed" : `${n0(result.flood.acres, 0, " ac")} (${est})`],
    // 0 means no speed: a run without a velocity raster, or no wet receptor. Say so, not a false 0.0.
    ["Fastest water", s ? n0(s.maxVelocityFps, 1, " ft/s") : speed ? `${n0(speed, 1, " ft/s")} (${est})` : "not estimated"],
    ["Farthest wet cell", s ? n0(s.farthestKm, 1, " km") : none ? "not computed" : `${n0(result.flood.lengthM / 1000, 1, " km")} (${terrain ? "desk reach, schematic strip" : "desk reach"})`],
  ];
  if (s?.arrivalMaxHr != null) resRows.push(["Latest arrival", n0(s.arrivalMaxHr, 1, " h")]);
  L.table(["Measure", "Value"], [190, BODY_W - 190], resRows);
  if (o.ref?.warnings.length) L.bullets(o.ref.warnings.map((w) => `Run warning: ${w}`), 8.5);

  // 7 Structures and roads.
  L.heading("7. Affected structures and roads");
  const wet = result.flood.receptors.filter((r) => r.flooded && !r.unresolved).sort((a, b2) => b2.depthFt - a.depthFt);
  // No receptor ranked and the screen held at Review (elevations missing, 911 points not looked up): not a dry result.
  if (!result.flood.receptors.length && result.screen.level === "Review") L.para(`Structures and roads were not screened: ${result.screen.label}.`);
  else if (!wet.length) L.para("No structure or road on the record is wet in the source of record.");
  else {
    L.para(`${wet.length.toLocaleString("en-US")} wet (deepest first${wet.length > 40 ? ", first 40 shown" : ""}).`, 9);
    L.table(
      ["Name", "Kind", "km down", "Depth ft", "Speed ft/s", "Arrival h", "Counts as"],
      [150, 50, 52, 52, 56, 52, BODY_W - 412],
      wet.slice(0, 40).map((r) => [
        receptorName(r),
        r.kind,
        n0(r.distanceKm, 1),
        n0(r.depthFt, 1),
        noVelocity(result.flood) ? "-" : n0(r.velocityFps, 1),
        r.arrivalHr == null ? "-" : n0(r.arrivalHr, 1),
        r.ndClass ? `${r.ndClass}${r.zone ? `, TM 11 ${r.zone}` : ""}${r.needsJudgment ? ", needs a call" : ""}` : "does not count",
      ]),
    );
  }
  if (o.hazard?.driving?.length) {
    L.para("What set the suggested class:", 9.5);
    L.bullets(o.hazard.driving.map((d) => `${d.method} ${d.label}: ${d.reason} (${d.receptors} receptor${d.receptors === 1 ? "" : "s"})`), 8.5);
  }
  if (result.screen.judgment.length) {
    L.para("Needs an engineer's call:", 9.5);
    L.bullets(result.screen.judgment, 8.5);
  }

  // 8 Mass balance.
  L.heading("8. Mass balance");
  L.bullets(massBalanceLines(o.ref));

  // 9 Validation.
  L.heading("9. Engine validation summary");
  L.para("Boann, the desk's flood engine, has been checked against published cases. These are checks on benchmark cases, not a guarantee for this dam.", 9);
  L.bullets(VALIDATION_SUMMARY, 9);

  // Footers.
  const total = L.pages.length;
  L.pages.forEach((pg, i) => {
    pg.texts.push({ x: M, y: LETTER_PORTRAIT.h - 34, size: 7.5, gray: 0.4, text: `${dam.name}${dam.nid ? ` (${dam.nid})` : ""} · study report · ${date} · ${o.version}` });
    pg.texts.push({ x: LETTER_PORTRAIT.w - M - 50, y: LETTER_PORTRAIT.h - 34, size: 7.5, gray: 0.4, text: `Page ${i + 1} of ${total}` });
    if (i > 0) pg.texts.push({ x: M, y: LETTER_PORTRAIT.h - 24, size: 7, gray: 0.5, text: "Not an official hazard class. The engineer of record and the regulating agency make the determination." });
  });
  return L.pages;
}

/** The PDF file. */
export function studyReportPdf(o: ReportInput): Uint8Array {
  return buildPdf(studyReportPages(o), LETTER_PORTRAIT, `Study report: ${o.dam.name}`);
}

// ---- location sketch (when no map is on screen) ----------------------------------------------------------------

export type SketchMark = { x: number; y: number; wet: boolean; depthFt: number; label: string | null; kind: string };
export type SketchPlan = {
  w: number;
  h: number;
  dam: { x: number; y: number };
  damLine: { x: number; y: number }[];
  aoi: { x: number; y: number }[];
  marks: SketchMark[];
  /** What the marks' colours mean. */
  key: string;
  /** Scale bar: its length in pixels and what it stands for. */
  bar: { px: number; label: string };
};

/**
 * A plain location sketch in pixels (no basemap): the dam, its drawn line and downstream area, and every structure or
 * road with a mapped point, wet ones by depth with the deepest ten named. null without a dam location.
 */
export function sketchPlan(dam: DamRecord, result: Analysis, w = 1200, h = 750): SketchPlan | null {
  if (dam.lat == null || dam.lon == null || !Number.isFinite(dam.lat) || !Number.isFinite(dam.lon)) return null;
  const byId = new Map(result.flood.receptors.map((r) => [r.id, r]));
  const seeds = dam.receptors.filter((r) => r.lat != null && r.lon != null && Number.isFinite(r.lat) && Number.isFinite(r.lon));
  const ring = (f: unknown): number[][] => {
    const out: number[][] = [];
    const walk = (v: unknown) => {
      if (Array.isArray(v)) {
        if (v.length >= 2 && typeof v[0] === "number" && typeof v[1] === "number") out.push(v as number[]);
        else v.forEach(walk);
      }
    };
    walk(f);
    return out;
  };
  const lineLL = ring(dam.geometry?.damLine?.geometry?.coordinates);
  const aoiLL = ring(dam.geometry?.aoi?.geometry?.coordinates);
  // Nothing to place but the dam: no sketch (the report says there is no map).
  if (!seeds.length && aoiLL.length < 3) return null;
  const all = [[dam.lon, dam.lat], ...seeds.map((s) => [s.lon!, s.lat!]), ...lineLL, ...aoiLL];
  const kx = 111_320 * Math.cos((dam.lat * Math.PI) / 180);
  const ky = 110_574;
  const xs = all.map((p) => (p[0] - dam.lon!) * kx);
  const ys = all.map((p) => (p[1] - dam.lat!) * ky);
  const pad = 60;
  const spanX = Math.max(500, Math.max(...xs) - Math.min(...xs));
  const spanY = Math.max(500, Math.max(...ys) - Math.min(...ys));
  const s = Math.min((w - 2 * pad) / spanX, (h - 2 * pad) / spanY);
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
  const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
  const at = (lon: number, lat: number) => ({ x: w / 2 + ((lon - dam.lon!) * kx - cx) * s, y: h / 2 - ((lat - dam.lat!) * ky - cy) * s });
  const wetSorted = seeds
    .map((sd) => ({ sd, r: byId.get(sd.id) }))
    .filter((v) => v.r?.flooded && !v.r.unresolved)
    .sort((a, b) => b.r!.depthFt - a.r!.depthFt);
  const named = new Set(wetSorted.slice(0, 10).map((v) => v.sd.id));
  const marks: SketchMark[] = seeds.map((sd) => {
    const r = byId.get(sd.id);
    const wet = Boolean(r?.flooded && !r.unresolved);
    return { ...at(sd.lon!, sd.lat!), wet, depthFt: wet ? r!.depthFt : 0, label: named.has(sd.id) ? sd.name : null, kind: sd.kind };
  });
  // A round scale bar near a fifth of the width.
  const target = (w / 5) / s;
  const nice = [100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000].find((m) => m >= target) ?? 50000;
  return {
    w,
    h,
    dam: at(dam.lon, dam.lat),
    damLine: lineLL.map((p) => at(p[0], p[1])),
    aoi: aoiLL.map((p) => at(p[0], p[1])),
    marks,
    key: result.flood.receptors.length
      ? "Wet structures and roads: amber < 2 ft, red 2-6 ft, dark red > 6 ft; grey dry. No basemap."
      : "Structures and roads in grey: not screened, so neither wet nor dry. No basemap.",
    bar: { px: nice * s, label: nice >= 1000 ? `${nice / 1000} km` : `${nice} m` },
  };
}
