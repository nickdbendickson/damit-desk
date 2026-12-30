import { Component, lazy, type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";

import { analyze, crestNavdLabel, damLocation, DEM_STOP_FT, INPUT_RANGE, inputRangeWarning, localCrestRule, STEPS } from "@/lib/crest/engine";
import { receptorName, withSampleSeeds } from "@/lib/crest/samples";
import { demDatumCheck } from "@/lib/crest/datum-suggest";
import { AREA_UNKNOWN_NOTE, areaSources, inUse, knownArea, storageSources, sourcePatch, type SourceField, type SourceValue } from "@/lib/crest/sources";
import { prefetchVertcon } from "@/lib/crest/vertcon";
import { datumFlags, floodFlags, warningKey, type Warning } from "@/lib/crest/warnings";
import { locationProblem } from "@/lib/crest/guided";
import { DEFAULT_ALGORITHMS, ND_ALGORITHMS, handoffDam } from "@/lib/crest/handoff";
import { fillPlan, type Autofill } from "@/lib/crest/handoff-fill";
import {
  BOANN_SOLVERS,
  FLOOD_MODELS,
  SCREEN_ENGINES,
  boannSolverValue,
  defaultCellM,
  floodRoute,
  floodRunSummary,
  runSetting,
  screenEngineValue,
} from "@/lib/crest/flood-engines";
import {
  ANUGA_INSTALL_NOTE,
  DEFAULT_RUN_FIELDS,
  aoiBox,
  aoiPastDem,
  chainAfter,
  damLineRow,
  damRow,
  enginesRow,
  failureFixes,
  fixButton,
  migrationNote,
  modelOptionProblem,
  modelRow,
  newChain,
  outputRow,
  qgisRow,
  runDisabledReason,
  terrainRow,
  unitLabel,
  unitsHint,
  type ChainStep,
  type EngineJob,
  type Fix,
  type ModelState,
  type ReadyRow,
  type RunFields,
  type TerrainChoice,
} from "@/lib/crest/run-setup";
import { runFields, setDemUnits, setForeignRasters, setRunFields, setWork, useRunStore } from "@/lib/crest/run-store";
import { ChainView, DemDownloadDialog, ReadinessList } from "./RunSetup";
import { useDemCheck, useDemSource, useEngines, useWindows, useWorkCheck } from "./use-run-setup";
import { choiceKey, choiceText, classifyReceptors, receptorKey, reportLead } from "@/lib/crest/classify-receptors";
import { crestApiHeaders, hasDesktopServer, serverNotices, workFolderHint } from "@/lib/crest/desktop-server";
import { ClassificationPanel } from "@/components/crest/ClassificationPanel";
import { lookupPads, padPoints, padsToRetry, resetFailedPads, takePads } from "@/lib/crest/nd911-pads";
import { exportDamJson, exportHydrographCsv, generateLisfloodPackage } from "@/lib/crest/export";
import { floodStrip, type FloodStrip } from "@/lib/crest/floodstrip";
import {
  exportFloodStripGeoJsonWithPlss,
  exportFloodStripKmlWithPlss,
  exportPlssCsv,
  fetchPlss,
  PLSS_ATTRIBUTION,
  plssState,
  SLIVER_AC,
  type PlssState,
} from "@/lib/crest/plss";
import {
  exportFloodGeoJson,
  exportFloodKml,
  exportNd911Csv,
  fetchStructures,
  nd911AddPatch,
  nd911AutoPatch,
  nd911Bbox,
  nd911Check,
  nd911LeaveOutPatch,
  nd911LookupPatch,
  nd911Pending,
  pickedDam,
  wantsNd911Lookup,
  ND911_ATTRIBUTION,
  ND911_DROPPED_FIELDS,
  nd911State,
  seedId,
  structureWords,
  type Nd911Row,
  type Nd911State,
} from "@/lib/crest/nd911";
import { NSI_ATTRIBUTION } from "@/lib/crest/nsi";
import {
  currentTerrain,
  DEM_ATTRIBUTION,
  DEM_ATTRIBUTION_SHORT,
  labelWithTerrain,
  layerLabel,
  lookupArea,
  OUTLINE_LABEL,
  stampTerrain,
  terrainInfo,
  outlineAcresNote,
  traceStartNote,
  deepCellsNote,
  pitsExcludedNote,
  channelPitsNote,
  volumeLimitNote,
  SMALL_RELEASE_ACFT,
  fetchDem,
  outlineInputs,
  outlineState,
  type OutlineState,
} from "@/lib/crest/outline";
import { ROUTED_LABEL, volumeCheck } from "@/lib/crest/inundation";
import { buildInundationInWorker, CANCELLED } from "@/lib/crest/inundation-client";
import { layerOfRecord, terrainAreaOfRecord } from "@/lib/crest/layer-of-record";
import { withHomesGap } from "@/lib/crest/screen-holds";
import { CONFIDENCE_LABEL, triageDam } from "@/lib/crest/triage";
import { num } from "@/lib/crest/format";
import { saveText } from "@/lib/crest/save";
import { demTieOffer, isSampleRecord, needsDemTie, unlinkPatch } from "@/lib/crest/nid-dams";
import { onOutlineSaveChange, outlineSaveError } from "@/lib/crest/outline-store";
import { type Asked, askedOf, landsOn, siteOf } from "@/lib/crest/refill";
import { fillOf } from "@/lib/crest/results-store";
import { activeDam, hydrateDesk, useDesk, useSaveStatus } from "@/lib/crest/store";
import { DeskFiles } from "./DeskFiles";
import type {
  BreachMethod,
  DamGeometry,
  DamRecord,
  DatumName,
  EngineName,
  FailureMode,
  ScreenLevel,
  StepId,
} from "@/lib/crest/types";
import { damChoice, screenAgainstChoice } from "@/lib/crest/jurisdiction";
import { HydroChart, ValleyMap } from "./charts";
import { useOnline } from "./use-online";
import { AboutData, FieldTag, NidDamPicker, NidHazardLine, NidRecordPanel } from "./NidDamPicker";
import { AccuracyDial, NewStudyWizard } from "./NewStudy";
import { RiverSettings } from "./RiverSettings";
import { StormSettings } from "./StormSettings";
import { RunEstimateLine, StudyInputs } from "./StudyInputs";
import { StudyReportButton } from "./StudyReport";
import { accuracyOf, accuracyPatch, DEFAULT_RIVER, DEFAULT_STORM, riverText, stormText, studyRow, type Accuracy } from "@/lib/crest/study";
import { useNidData } from "@/lib/crest/use-nid-data";
import { NdDamPicker, NidRecordPanel as NdRecordPanel } from "./NdDamPicker";
import { useDwrJoined } from "@/lib/crest/use-nd-data";
import { useProfile, type DeskProfile } from "@/lib/crest/profile";
import { useClassifyAlg } from "./use-classify-alg";
import { ResultsStep } from "./ResultsStep";
import { importRun, useAnalysisOfRecord, useResultsSync, useStripOfRecord } from "./results-flow";
import { PaperReport } from "./PaperReport";
import { Dashboard } from "./Dashboard";
import { HybridSetup } from "./HybridSetup";
import { ViewExport } from "./ViewExport";
import { ClientOnly } from "./ClientOnly";
import { TerrainSource } from "./TerrainSource";
import { ServerFilePicker } from "./ServerFilePicker";
import { canPickPath, getServer, hasDeskServer, pickOnServer, pickPath, type PickMode, postServer } from "@/lib/crest/server-picker";
import { isDesktop } from "@/lib/crest/save";
import { currentDemSource, ensureDemSource } from "@/lib/crest/dem-source";
import type { DrawShape, PointRole } from "./MapDraw";
import { GuidedDamLine, UseDwrLineButton } from "./DamLineTools";
import { useDwrLine, usePlaceLine } from "./use-dam-line";
import { CREST_SNAP_M, deriveFromDem, nearRequest } from "@/lib/crest/batch";
import { assumptions } from "@/lib/crest/settings";
import { loadSettings, sharedNow } from "@/lib/crest/settings-store";
import { CREST_VERSION } from "@/lib/crest/version";
import { BreachAdvanced } from "./BreachAdvanced";
import { SettingsPanel } from "./SettingsPanel";
import { CommandPalette, type Command } from "./CommandPalette";
import { ABOUT, DeskHeader, DeskStatusBar, StepLine } from "./DeskChrome";
import { Dialog } from "./Dialog";
import { showPage, showReportPart, showView, usePageStore } from "./page-store";
import { WorkflowMap } from "./WorkflowMap";
import { neighbours, PAGE_DONE, pageChecklist, pageDoneRule, PAGES, partForFix, viewFor, type Page, type PageId, type PageView, type ReportPart } from "@/lib/crest/pages";
import { parseRuling } from "@/lib/crest/classify-list";
import { classifyActionLabel, DESK_ACTIONS, isPaletteShortcut, shortcutLabel } from "@/lib/crest/commands";
import { JOB_LABEL, checkProblem, engineText, jobFinished, jobNoServer, jobStarted, requestJob, setJobStarter, useJobStatus } from "@/lib/crest/job-status";
import { giveUpLine, pollFailure } from "@/lib/crest/job-poll";
import { type JobEstimate, type JobProgress, estimateText, parseJobEstimate, parseJobProgress, progressText, quietText, stepLeftText } from "@/lib/crest/job-progress";
import { screeningHold, screeningOutcome } from "@/lib/crest/pipeline";
import { saveDeskFile } from "@/lib/crest/desk-save";
import { parseHits } from "@/lib/crest/review-summary";
import { nextBlockers, nidIdProblem, stepChecklist, type CheckItem } from "@/lib/crest/checklist";
import { ReviewSummary } from "./ReviewSummary";
import { ClassifyReceptorsPanel } from "./ClassifyReceptors";
import { StructureReview } from "./StructureReview";
import { clearReviewDrafts, parseOutcome, takePendingReview, useReviewOutcome } from "@/lib/crest/structure-review";
import { useRulingBackfill } from "./use-classify-receptors";
import { ClassBanner } from "./ClassBanner";
import { useRationaleExport } from "./use-rationale-export";
import { parseDriving } from "@/lib/crest/class-drivers";
import { explainFailure, type Failure } from "@/lib/crest/job-errors";
import { clearPatch, damFolderKeys, flagOf, foreignRasters, foreignText, KIND_PATH, parseJobs, rastersRow, reattachJob, runTimeKey, unansweredRasters } from "@/lib/crest/run-jobs";

// Leaflet touches `window` when it loads, so the map is a client-only chunk.
const MapDraw = lazy(() => import("./MapDraw").then((m) => ({ default: m.MapDraw })));
// The batch screen loads the structure lists (about 2 MB), so it is its own chunk, fetched only when opened.
const LocationPicker = lazy(() => import("./LocationPicker").then((m) => ({ default: m.LocationPicker })));
const BatchScreen = lazy(() => import("./BatchScreen").then((m) => ({ default: m.BatchScreen })));

const LEVEL_CLASS: Record<ScreenLevel, string> = {
  High: "bg-amber text-card",
  Medium: "bg-water text-card",
  Low: "bg-ink text-card",
  Review: "bg-sand text-ink",
};
/** A non-colour mark beside the screen level, so the badge reads in grayscale and to a screen reader: a glyph and the
 * level's first letter in a bordered box, the way the paper report's stamp carries its word. */
const LEVEL_MARK: Record<ScreenLevel, { glyph: string; title: string }> = {
  High: { glyph: "▲ H", title: "High: probable loss of life" },
  Medium: { glyph: "■ M", title: "Medium: economic loss, no probable loss of life" },
  Low: { glyph: "● L", title: "Low" },
  Review: { glyph: "? R", title: "Review: the screen is held" },
};

/** The screen level as a badge: colour plus a glyph-and-letter mark and an aria-label, never colour alone. */
function LevelBadge({ level, label }: { level: ScreenLevel; label: string }) {
  const m = LEVEL_MARK[level];
  return (
    <span className={`inline-flex items-center gap-2 rounded-sm px-3 py-1 text-lg ${LEVEL_CLASS[level]}`} aria-label={`${label}. ${m.title}`} data-level={level}>
      <span className="rounded-sm border border-current px-1 text-xs font-semibold tracking-wide" aria-hidden="true">
        {m.glyph}
      </span>
      {label}
    </span>
  );
}

/** A review flag with its catalogue code (warnings.ts) in front, keyed by code and position, never by its text. */
function FlagList({ flags, className, testId }: { flags: Warning[]; className: string; testId?: string }) {
  return (
    <ul className={className} data-testid={testId}>
      {flags.map((w, i) => (
        <li key={warningKey(w, i)}>
          <code
            className="mr-1 rounded-sm border border-current/40 px-1 align-middle text-[0.7rem]"
            title={w.severity === "stop" ? "Holds the screen at Review" : w.severity === "warn" ? "Check before relying on the result" : "For information"}
          >
            {w.code}
          </code>
          {w.text}
        </li>
      ))}
    </ul>
  );
}

const FIELD_MODE_KEY = "damit-desk-field-mode";
const MAP_OPEN_KEY = "damit-desk-workflow-map";

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const v = window.localStorage.getItem(key);
    return v == null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}

function writeFlag(key: string, on: boolean): void {
  try {
    window.localStorage.setItem(key, on ? "1" : "0");
  } catch {
    /* storage full or blocked: the choice lasts for this window only */
  }
}

/** Field mode (the dark palette in styles.css, body.field-mode), kept per browser. */
function useFieldMode(): [boolean, () => void] {
  const [on, setOn] = useState(() => typeof window !== "undefined" && readFlag(FIELD_MODE_KEY, false));
  useEffect(() => {
    document.body.classList.toggle("field-mode", on);
    writeFlag(FIELD_MODE_KEY, on);
  }, [on]);
  return [on, useCallback(() => setOn((v) => !v), [])];
}

/** Whether the Workflow map is shown (Hide map / Show map), kept per browser. */
function useMapOpen(): [boolean, () => void] {
  const [on, setOn] = useState(() => typeof window === "undefined" || readFlag(MAP_OPEN_KEY, true));
  useEffect(() => writeFlag(MAP_OPEN_KEY, on), [on]);
  return [on, useCallback(() => setOn((v) => !v), [])];
}

/** Call `f` with the element once it is on screen (a step that has just been picked renders on the next frames). */
function whenShown(id: string, f: (el: HTMLElement) => void, tries = 60): void {
  const el = document.getElementById(id);
  if (el) f(el);
  else if (tries > 0) window.requestAnimationFrame(() => whenShown(id, f, tries - 1));
}

/**
 * Focus what a checklist item's Fix… points at once its step has rendered: the first visible match of `target`,
 * scrolled into view and briefly outlined; with no target (or none after ~1 s), the step's content panel. It starts a
 * frame late and checks the focus held, because the step it leaves can hold the same field (Guided setup shows the
 * Record form) and unmounts after the switch.
 */
function focusFix(target: string | null, tries = 60): void {
  window.requestAnimationFrame(() => {
    const all = target ? [...document.querySelectorAll<HTMLElement>(target)] : [];
    const el = all.find((e) => e.offsetParent !== null || e.closest("label")?.offsetParent != null);
    // A target folded away (the run panel keeps its rarely used parts under a summary line) is unfolded first.
    if (!el && all.length) for (let d = all[0].closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
    if (!el && target && tries > 0) return focusFix(target, tries - 1);
    const to = el ?? document.getElementById("step-content");
    if (!to) return;
    if (to.tabIndex < 0 && !to.hasAttribute("tabindex")) to.setAttribute("tabindex", "-1");
    const shown = to.closest("label") ?? to;
    shown.scrollIntoView({ block: "center", behavior: "smooth" });
    to.focus({ preventScroll: true });
    window.requestAnimationFrame(() => {
      if (!to.isConnected && tries > 0) return focusFix(target, tries - 1);
      shown.classList.add("fix-flash");
      window.setTimeout(() => shown.classList.remove("fix-flash"), 2000);
    });
  });
}

/** "Open desk file or dam.json…" from the Menu, the palette or the start page: the desk-file chooser's own file input. */
function openDeskFilePicker(): void {
  document.querySelector<HTMLInputElement>('[data-testid="desk-open"]')?.click();
}

export function Desk() {
  const dams = useDesk((s) => s.dams);
  const activeId = useDesk((s) => s.activeId);
  const step = useDesk((s) => s.step);
  const setStep = useDesk((s) => s.setStep);
  const select = useDesk((s) => s.select);
  const add = useDesk((s) => s.add);
  const restore = useDesk((s) => s.restore);
  const profile = useProfile((s) => s.profile);
  const [ready, setReady] = useState(false);
  // A job still running on the desk server after a reload is taken up again (status bar, run panel, Cancel).
  useEffect(() => void reattachRunningJob(), []);
  // Settings, Batch, About and the start page open as dialogs over the page (layout 2026-12-30), one at a time.
  const [dialog, setDialog] = useState<"settings" | "batch" | "about" | "start" | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [studyOpen, setStudyOpen] = useState(false);
  const [field, toggleField] = useFieldMode();
  const [mapOpen, toggleMap] = useMapOpen();
  // What "Open in desk" did (selected an existing record or added one), shown once over the desk.
  const [openNote, setOpenNote] = useState<string | null>(null);
  const saveBlocked = useSaveStatus((s) => s.blocked);
  const staleTab = useSaveStatus((s) => s.stale);

  useEffect(() => {
    void hydrateDesk();
    setReady(true);
    // The desktop's saved local DEM (if any) becomes the terrain for every read on the desk.
    void ensureDemSource();
    // The shared defaults a new record starts from: your defaults file (desktop) or this browser's copy (web).
    void loadSettings();
  }, []);

  // The note stays on the step and dam it was shown on (Absaraka desk test 2026-11-21: "Desk file opened…" stayed on
  // every step until dismissed). Moving to another step or dam clears it.
  const here = `${activeId}|${step}`;
  const hereRef = useRef(here);
  hereRef.current = here;
  const noteAt = useRef<string | null>(null);
  useEffect(() => {
    noteAt.current = openNote ? hereRef.current : null;
  }, [openNote]);
  useEffect(() => {
    if (noteAt.current && noteAt.current !== here) setOpenNote(null);
  }, [here]);

  const dam = activeDam({ dams, activeId });
  useRulingBackfill(dam);
  // Recomputed when the server's VERTCON shift for the dam's point arrives (the engine reads it from the cache).
  const vtick = useVertconPrefetch(dam);
  const analysis = useMemo(() => (void vtick, withSampleSeeds(dam, analyze(dam))), [dam, vtick]);
  // The looked-up structures (911 address points, NSI) this dam's flood reaches that the screen does not have, on
  // every step: the lists are on Flood only.
  const gap = useHomesGap(dam, analysis);
  const result = useMemo(() => withHomesGap(analysis, gap), [analysis, gap]);
  // "Restore samples" adds the missing samples; it never removes or replaces a dam (field test 2026-12-01), so there
  // is nothing to confirm. The note says what was added (desk-file.ts restoreSamples).
  const restoreClick = () => setOpenNote(restore());
  useResultsSync(dam, result);
  const recordAnalysis = useAnalysisOfRecord(dam, result).result;

  // One step line of six pages over the eight steps (pages.ts): the page and its view are read from the record's
  // step and the Report step's part, so the step line cannot disagree with what is on screen.
  const part = usePageStore((s) => s.part);
  const { page, view } = viewFor(step, part);
  useEffect(() => {
    usePageStore.setState((s) => (s.last[page.id] === view.key ? s : { ...s, last: { ...s.last, [page.id]: view.key } }));
  }, [page.id, view.key]);
  const goStep = useCallback(
    (s: StepId) => {
      setDialog(null);
      setStep(s);
    },
    [setStep],
  );
  const goPage = useCallback(
    (p: PageId) => {
      setDialog(null);
      showPage(p, dam);
    },
    [dam],
  );
  // Run…: the Run step, with its first button focused. It starts nothing: screening and the flood model need the
  // panel's work folder, DEM and model fields first. It names the dam and profile, and offers "Back to <step>"
  // (useRunStore.from).
  const openRun = useCallback(() => {
    useRunStore.setState({ from: page.id === "run" ? null : step });
    setDialog(null);
    showReportPart("run");
    whenShown("handoff-panel", (el) => {
      el.scrollIntoView({ block: "start", behavior: "smooth" });
      el.querySelector<HTMLButtonElement>('[data-testid="run-all"]:not(:disabled), [data-testid="run-readiness"] button:not(:disabled)')?.focus({ preventScroll: true });
    });
  }, [page.id, step]);
  // Fix… in the checks: the item's step, then its field or button focused (or the step itself).
  const fixItem = useCallback(
    (i: CheckItem) => {
      const p = partForFix(i);
      if (p) showReportPart(p);
      goStep(i.step);
      focusFix(i.target);
    },
    [goStep],
  );
  const startJob = useCallback(
    (path: string) => {
      useRunStore.setState({ from: page.id === "run" ? null : step });
      setDialog(null);
      showReportPart("run");
      requestJob(path);
      whenShown("handoff-panel", (el) => el.scrollIntoView({ block: "start", behavior: "smooth" }));
    },
    [page.id, step],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isPaletteShortcut(e)) return;
      e.preventDefault();
      setPaletteOpen((o) => !o);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const jobBusy = useJobStatus((s) => s.busy);
  // The palette names the classify algorithm this profile runs (ndhazard:classify under North Dakota).
  const classifyAlg = useClassifyAlg();
  const [server, setServer] = useState(false);
  useEffect(() => setServer(hasDesktopServer()), []);

  // The start page (layout 2026-12-30): on a desk that holds only the samples, the first thing shown is what to do
  // next, not a sample's record. It is not shown again once the person says so, and Menu > Start page opens it.
  const startShown = useRef(false);
  useEffect(() => {
    if (!ready || startShown.current) return;
    startShown.current = true;
    if (readFlag(START_HIDDEN_KEY, false)) return;
    if (useDesk.getState().dams.every(isSampleRecord)) setDialog("start");
  }, [ready]);
  // The hand-off check runs once by itself on a desk that has never passed it (layout 2026-12-30: the Getting started
  // card asked for a button press to learn what the desk could have said). It runs no dam and writes nothing.
  const checkAsked = useRef(false);
  useEffect(() => {
    if (!ready || !server || checkAsked.current) return;
    checkAsked.current = true;
    if (readFlag(HANDOFF_OK_KEY, false) || readFlag(GETTING_STARTED_KEY, false)) return;
    const t = window.setTimeout(() => void quietCheck(useProfile.getState().profile), 1500);
    return () => window.clearTimeout(t);
  }, [ready, server]);

  const saveDesk = useCallback(() => void saveDeskFile().then((r) => setOpenNote(r.note ?? r.error ?? null)), []);
  const openFile = useCallback(() => {
    setDialog(null);
    openDeskFilePicker();
  }, []);
  const commands = useMemo<Command[]>(() => {
    const noServer = server ? undefined : "needs the desk server (bin/damit-desk)";
    const list: Command[] = [
      ...PAGES.flatMap((p, i) => [
        {
          id: `page-${p.id}`,
          group: "Steps",
          label: `Step ${i + 1}: ${p.label}`,
          hint: p.id === page.id ? "open now" : PAGE_DONE[p.id](dam, recordAnalysis) ? "done" : p.hint,
          keywords: ["go", "step", ...p.views.map((v) => v.label)],
          run: () => goPage(p.id),
        },
        ...(p.views.length > 1
          ? p.views.map((v) => ({ id: `view-${p.id}-${v.key}`, group: "Steps", label: `${p.label}: ${v.label}`, keywords: ["go", "view", STEPS.find((s) => s.id === v.step)?.label ?? ""], run: () => (setDialog(null), showView(v)) }))
          : []),
      ]),
      ...DESK_ACTIONS.map((a): Command => {
        const busyHint = jobBusy ? "a plugin job is running" : a.hint;
        switch (a.id) {
          case "classify":
            return { ...a, label: classifyActionLabel(classifyAlg), hint: noServer ?? busyHint, disabled: !server || jobBusy, run: () => startJob("/api/classify") };
          case "screening":
            return { ...a, hint: noServer ?? busyHint, disabled: !server || jobBusy, run: () => startJob("/api/screen") };
          case "import-run":
            return { ...a, run: () => (goStep("results"), focusFix('[data-testid="import-lisflood-files"]')) };
          case "choose-dem":
            return { ...a, hint: noServer ?? a.hint, disabled: !server, run: () => (goStep("flood"), focusFix('[data-testid="terrain-choose-dem"]')) };
          default:
            return { ...a, run: () => (goStep("flood"), focusFix('[data-testid="outline-build"]')) };
        }
      }),
      { id: "run", group: "Run", label: "Run…", hint: "open the Run step", keywords: ["screening", "flood model", "classify", "pipeline"], run: openRun },
      {
        id: "check",
        group: "Run",
        label: "Check QGIS hand-off",
        hint: noServer ?? (jobBusy ? "a plugin job is running" : "finds qgis_process and the 4 algorithms; runs no dam"),
        keywords: ["engine", "qgis", "algorithms"],
        disabled: !server || jobBusy,
        run: () => startJob("/api/check"),
      },
      {
        id: "handoff",
        group: "Run",
        label: "Write the dam folder (hand-off)",
        hint: noServer ?? (jobBusy ? "a plugin job is running" : "the folder the DamIT plugins read"),
        keywords: ["write", "hand-off", "handoff", "package", "folder"],
        disabled: !server || jobBusy,
        run: () => startJob("/api/folder"),
      },
      { id: "save", group: "Desk", label: "Save desk to file", keywords: ["backup", "export"], run: () => (setDialog(null), saveDesk()) },
      { id: "open", group: "Desk", label: "Open desk file or dam.json…", keywords: ["import", "load"], run: openFile },
      { id: "new-study", group: "Desk", label: "New study…", hint: "dam break: pick the dam, how sure, checks", keywords: ["wizard", "study", "start"], run: () => setStudyOpen(true) },
      { id: "new", group: "Desk", label: "New dam", run: () => (setDialog(null), add()) },
      { id: "batch", group: "Desk", label: "Batch…", hint: "screen many dams", run: () => setDialog("batch") },
      { id: "settings", group: "Desk", label: "Settings…", hint: "shared starting values", keywords: ["defaults", "preferences", "profile"], run: () => setDialog("settings") },
      { id: "field", group: "Desk", label: field ? "Dark mode: turn off" : "Dark mode: turn on", hint: "dark colours for low light", keywords: ["dark", "theme", "night", "field mode"], run: toggleField },
      { id: "start", group: "Desk", label: "Start page…", hint: "new study, a sample, a desk file", keywords: ["welcome", "home", "begin"], run: () => setDialog("start") },
      { id: "about", group: "Desk", label: "About DamIT Desk…", keywords: ["version", "data sources"], run: () => setDialog("about") },
      ...dams.map((d) => ({
        id: `dam-${d.id}`,
        group: "Dams",
        label: `Open dam: ${d.name}`,
        hint: d.id === dam.id ? "open now" : d.nid,
        run: () => (setDialog(null), select(d.id)),
      })),
    ];
    return list;
  }, [server, jobBusy, classifyAlg, goPage, goStep, openRun, startJob, dam, recordAnalysis, page.id, dams, field, toggleField, add, select, saveDesk, openFile]);
  const stepChecks = useMemo(() => stepChecklist(dam, result, recordAnalysis, classifyAlg), [dam, result, recordAnalysis, classifyAlg]);
  const checks = useMemo(() => pageChecklist(stepChecks, dam), [stepChecks, dam]);
  // The form and the flood map sit side by side on the steps that are a form (layout 2026-12-30), the map staying in
  // view while the form scrolls. Guided setup and the quick screen draw on their own maps.
  const [hasMap, setHasMap] = useState(false);
  const formView = view.key === "record" || view.key === "breach";
  const beside = formView && hasMap && mapOpen;
  const blocked = nextBlockers(dam);

  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <ServerFilePicker />
      {staleTab ? (
        <div className="border-b border-line bg-card px-4 py-2 text-sm text-amber" role="alert" data-testid="stale-tab">
          This desk was changed in another tab, so your edits here are no longer being saved. Reload to pick up the
          latest, or your changes in this tab will be lost.
        </div>
      ) : saveBlocked ? (
        <div className="border-b border-line bg-card px-4 py-2 text-sm text-amber" role="alert" data-testid="save-blocked">
          This desk is over your browser&rsquo;s storage limit, so your latest edits are no longer being saved.
          Use &ldquo;Save desk to file&rdquo; (in the Menu) to keep your work, then reload, or remove a
          dam&rsquo;s terrain layer to free space.
        </div>
      ) : null}
      <DeskHeader
        version={CREST_VERSION}
        shortcut={shortcutLabel(typeof navigator === "undefined" ? "" : navigator.platform || navigator.userAgent)}
        onPalette={() => setPaletteOpen(true)}
        onRun={openRun}
        onNewStudy={() => setStudyOpen(true)}
        dams={dams}
        activeId={dam.id}
        onSelect={(id) => (setDialog(null), select(id))}
        onNewDam={() => (setDialog(null), add())}
        menu={{
          onSettings: () => setDialog("settings"),
          onBatch: () => setDialog("batch"),
          onAbout: () => setDialog("about"),
          onStart: () => setDialog("start"),
          onSave: saveDesk,
          onOpenFile: openFile,
          onRestore: restoreClick,
          dark: field,
          onDark: toggleField,
        }}
      />
      <StepLine current={page.id} onPage={goPage} dam={dam} analysis={recordAnalysis} checks={checks} />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />
      {/* The desk file chooser has no buttons of its own now (they are in the Menu); its questions open as a dialog. */}
      <DeskFiles onNote={setOpenNote} bare />
      {studyOpen ? (
        <NewStudyWizard
          onClose={() => setStudyOpen(false)}
          onDone={() => {
            setStudyOpen(false);
            openRun();
          }}
        />
      ) : null}
      {dialog === "settings" ? <SettingsPanel onClose={() => setDialog(null)} /> : null}
      {dialog === "about" ? <AboutDialog onClose={() => setDialog(null)} /> : null}
      {dialog === "start" ? (
        <StartPage
          dams={dams}
          dam={dam}
          server={server}
          onClose={() => setDialog(null)}
          onNewStudy={() => (setDialog(null), setStudyOpen(true))}
          onSample={(id) => (setDialog(null), select(id))}
          onOpenFile={openFile}
          onCheck={() => void quietCheck(profile)}
        />
      ) : null}
      {dialog === "batch" ? (
        <Dialog title="Batch: screen many dams" size="full" onClose={() => setDialog(null)} testId="batch-dialog" closeTestId="batch-close">
          <Suspense fallback={<p className="text-sm text-muted">Opening the batch screen…</p>}>
            <BatchScreen
              onOpen={(note) => {
                setOpenNote(note ?? null);
                setDialog(null);
              }}
            />
          </Suspense>
        </Dialog>
      ) : null}

      <main className="mx-auto w-full max-w-[1600px] min-w-0 flex-1 px-4 py-3" data-page={page.id} data-view={view.key}>
        {!ready ? <p className="text-sm text-muted">Opening the desk…</p> : null}
        {openNote ? (
          <p className="mb-3 flex items-start gap-2 rounded-sm border border-line bg-sand px-3 py-2 text-sm" role="status" data-testid="open-in-desk-note">
            <span className="min-w-0 flex-1">{openNote}</span>
            <button type="button" className="shrink-0 text-muted underline" onClick={() => setOpenNote(null)} aria-label="Dismiss">
              Dismiss
            </button>
          </p>
        ) : null}
        <GettingStarted server={server} onCheck={() => void quietCheck(profile)} />
        {/* The class for the chosen jurisdiction with its caveats, one line on every step (ClassBanner.tsx). The
            Results step's class view and the Report show it in full with the same caveats, so the line is left out
            there: the class is on screen once, not three times. */}
        {view.key === "class" || view.key === "report" ? null : <ClassBanner dam={dam} result={recordAnalysis} />}
        <PageViews page={page} view={view} />
        <div className="min-w-0" id="step-content" tabIndex={-1}>
          {formView && !mapOpen ? (
            <div className={hasMap ? "mb-4" : ""}>
              <WorkflowMap dam={dam} deskResult={result} open={false} onToggle={toggleMap} onHas={setHasMap} />
            </div>
          ) : null}
          <div className={"grid min-w-0 gap-4 " + (beside ? "lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" : "")}>
            <div className="flex min-w-0 flex-col gap-4">
              {step === "setup" ? (
                <HybridSetup
                  dam={dam}
                  result={result}
                  blocked={blocked}
                  renderStep={(k, onStatus) =>
                    k === "record" ? (
                      <RecordStep dam={dam} result={result} />
                    ) : k === "breach" ? (
                      <BreachStep dam={dam} result={result} />
                    ) : (
                      <TerrainStep dam={dam} result={result} onStatus={onStatus} />
                    )
                  }
                />
              ) : null}
              {step === "record" ? <RecordStep dam={dam} result={result} /> : null}
              {step === "breach" ? <BreachStep dam={dam} result={result} /> : null}
              {step === "flood" ? <FloodStep dam={dam} result={result} /> : null}
              {step === "results" ? <ResultsStep dam={dam} result={result} /> : null}
              {step === "dashboard" ? <Dashboard dam={dam} result={result} /> : null}
              {step === "screen" ? <ScreenStep dam={dam} result={result} /> : null}
              {step === "report" ? <ReportStep dam={dam} result={result} part={part} /> : null}
            </div>
            {formView && mapOpen ? (
              <div className={"min-w-0 lg:sticky lg:top-2 lg:self-start" + (hasMap ? "" : " hidden")} data-testid="map-beside">
                <WorkflowMap dam={dam} deskResult={result} open onToggle={toggleMap} onHas={setHasMap} />
              </div>
            ) : null}
          </div>
          {/* One rule on every step: Next waits for the missing inputs (checklist.ts nextBlockers). Guided setup has its own Back / Next. */}
          {step !== "setup" ? <StepNav page={page.id} onPage={goPage} blocked={blocked} /> : null}
        </div>
        <AboutData />
      </main>
      <div className="sticky bottom-0 z-[1100]">
        <ChecksLine dam={dam} result={result} step={step} page={page.id} checks={checks} onFix={fixItem} />
        <DeskStatusBar dam={dam} analysis={recordAnalysis} />
      </div>
      <footer className="border-t border-line bg-card">
        <div className="mx-auto max-w-[1600px] px-4 py-2 text-xs text-muted">
          <p>
            Data: {PLSS_ATTRIBUTION.split(" Public data")[0]}; {ND911_ATTRIBUTION.split(" Public data")[0]}; {currentTerrain().local ? `${DEM_ATTRIBUTION_SHORT} or ${currentTerrain().label}` : DEM_ATTRIBUTION_SHORT}.{" "}
            <button type="button" className="underline" onClick={() => setDialog("about")} data-testid="about-footer">
              About DamIT Desk and its data sources
            </button>
          </p>
        </div>
      </footer>
    </div>
  );
}

const START_HIDDEN_KEY = "damit-desk-start-hidden";
const HANDOFF_OK_KEY = "damit-desk-handoff-ok";

/** About, as a dialog (it was a banner that stayed open over every step): what the desk is, and its data sources. */
function AboutDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="About DamIT Desk" onClose={onClose} testId="desk-about" closeTestId="about-close" backdropCloses>
      <p className="text-sm">{ABOUT}</p>
      <p className="mt-2 font-mono text-xs text-muted">DamIT Desk {CREST_VERSION}</p>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted">
        <li>
          DamIT Desk is a multi-jurisdiction desk screen for dam breach and hazard studies, adapted from Crest. Its own screen is not a flood model: Boann
          (or LISFLOOD-FP, ANUGA or HEC-RAS) runs through the DamIT plugins from the Run step. It does not assign an official hazard class:
          classification is consequence-based and the engineer of record and the regulating agency make the determination.
        </li>
        <li>Basemaps: USGS The National Map, or OpenStreetMap contributors (as credited on the map).</li>
        <li data-testid="plss-attribution">{PLSS_ATTRIBUTION}</li>
        <li data-testid="nd911-attribution">{ND911_ATTRIBUTION}</li>
        <li data-testid="dem-attribution">{DEM_ATTRIBUTION}</li>
      </ul>
    </Dialog>
  );
}

/**
 * The start page (layout 2026-12-30): what a first open should offer before a sample dam's record. Three ways in (a
 * new study, a sample, a desk file) and one line on whether QGIS and the plugins were found.
 */
function StartPage({
  dams,
  dam,
  server,
  onClose,
  onNewStudy,
  onSample,
  onOpenFile,
  onCheck,
}: {
  dams: readonly DamRecord[];
  dam: DamRecord;
  server: boolean;
  onClose: () => void;
  onNewStudy: () => void;
  onSample: (id: string) => void;
  onOpenFile: () => void;
  onCheck: () => void;
}) {
  const job = useJobStatus();
  const engine = engineText(job, server);
  const [hide, setHide] = useState(() => readFlag(START_HIDDEN_KEY, false));
  const samples = dams.filter(isSampleRecord);
  const yours = dams.filter((d) => !isSampleRecord(d));
  const card = "flex min-w-0 flex-col gap-2 rounded-md border border-line bg-paper p-4";
  const primary = "inline-flex h-10 items-center justify-center rounded-sm border border-water bg-water px-4 text-sm font-semibold text-card";
  const row = "flex w-full items-baseline gap-2 rounded-sm border border-line bg-card px-3 py-2 text-left text-sm hover:bg-sand";
  const tone = { ok: "text-flag-green", warn: "text-flag-amber", muted: "text-muted" }[engine.tone];
  return (
    <Dialog title="Start" onClose={onClose} testId="start-page" closeTestId="start-close" backdropCloses>
      <p className="text-sm text-muted">
        DamIT Desk screens a dam, runs the flood model through QGIS and suggests a hazard class. Pick where to begin; everything here is also in the
        top bar and the Menu.
      </p>
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <section className={card} aria-label="New study">
          <h3 className="text-base font-semibold">Start a new study</h3>
          <p className="flex-1 text-sm text-muted">Pick the dam from the inventory and how sure the answer must be. The desk fills the record and sets up the run.</p>
          <button type="button" className={primary} onClick={onNewStudy} data-testid="start-new-study">
            New study…
          </button>
        </section>
        <section className={card} aria-label="Samples">
          <h3 className="text-base font-semibold">Look at a sample</h3>
          <p className="text-sm text-muted">A filled-in dam to click through. Nothing you do to a sample touches your own dams.</p>
          <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto">
            {samples.map((d) => (
              <li key={d.id}>
                <button type="button" className={row} onClick={() => onSample(d.id)} data-testid="start-sample">
                  <span className="min-w-0 flex-1 truncate font-medium">{d.name}</span>
                  <span className="shrink-0 font-mono text-xs text-muted">{d.nid}</span>
                </button>
              </li>
            ))}
            {samples.length === 0 ? <li className="text-sm text-muted">No samples on this desk. Menu, Restore samples adds them.</li> : null}
          </ul>
        </section>
        <section className={card} aria-label="Your work">
          <h3 className="text-base font-semibold">Carry on</h3>
          <p className="text-sm text-muted">Open a desk file or a dam.json saved earlier, or go back to a dam on this desk.</p>
          <button type="button" className={row + " justify-center font-medium text-water"} onClick={onOpenFile} data-testid="start-open-file">
            Open desk file or dam.json…
          </button>
          <ul className="flex max-h-32 flex-col gap-1 overflow-y-auto">
            {yours.slice(0, 20).map((d) => (
              <li key={d.id}>
                <button type="button" className={row} onClick={() => onSample(d.id)}>
                  <span className="min-w-0 flex-1 truncate font-medium">{d.name}</span>
                  <span className="shrink-0 font-mono text-xs text-muted">{d.id === dam.id ? "open now" : d.nid}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm border border-line bg-sand px-3 py-2 text-sm" data-testid="start-qgis">
        <span className={tone}>{job.busy && job.label === JOB_LABEL["/api/check"] ? "Checking that QGIS and the plugins are found…" : engine.text}</span>
        {server ? (
          <button type="button" className="rounded-sm border border-line bg-card px-2 py-0.5 text-xs text-ink disabled:opacity-50" disabled={job.busy} onClick={onCheck} data-testid="start-check">
            Check now
          </button>
        ) : (
          <span className="text-xs text-muted">This is a browser page: the flood model and Classify need the desktop app.</span>
        )}
      </p>
      <label className="mt-3 flex items-center gap-2 text-sm text-muted">
        <input
          type="checkbox"
          checked={hide}
          onChange={(e) => {
            setHide(e.target.checked);
            writeFlag(START_HIDDEN_KEY, e.target.checked);
          }}
          data-testid="start-hide"
        />
        Do not show this when the desk opens
      </label>
    </Dialog>
  );
}

/** The views of a page with more than one (Dam: step by step or all fields), as a small switch above the work. */
function PageViews({ page, view }: { page: Page; view: PageView }) {
  if (page.views.length < 2) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
      <div role="group" aria-label={`${page.label}: views`} className="inline-flex rounded-sm border border-line bg-card p-0.5" data-testid="page-views">
        {page.views.map((v) => {
          const on = v.key === view.key;
          return (
            <button
              key={v.key}
              type="button"
              aria-pressed={on}
              onClick={() => showView(v)}
              className={"h-8 rounded-[3px] px-3 text-sm " + (on ? "bg-water font-semibold text-card" : "text-ink hover:bg-sand")}
              data-testid={`view-${v.key}`}
            >
              {v.label}
            </button>
          );
        })}
      </div>
      <span className="text-xs text-muted">{page.hint}</span>
    </div>
  );
}

/** The flood the lists are read against: the run of record's own, else the terrain layer, else the schematic strip. */
function useFloodArea(dam: DamRecord, result: ReturnType<typeof analyze>) {
  const online = useOnline();
  // The strip of record: an imported run's raster strip when it is the source of record and loaded, else the desk strip.
  const strip = useStripOfRecord(dam, result);
  const outline = useMemo(() => outlineState(dam, result, online), [dam, result, online]);
  const ol = outline.state === "ready" ? outline.outline : null;
  // An imported run of record is the layer of record whatever the gate picks (layer-of-record.ts): once its raster
  // strip is built, the PLSS and 911 lists run against it, not against the terrain layer. Only the strip of the run
  // the record names is its flood (useStripOfRecord fromRun): with another run loaded over it the lists read the
  // terrain layer or the desk strip, as in a session without the rasters.
  const run = strip.fromRun && dam.resultsOfRecord ? dam.resultsOfRecord.label : null;
  const against = run ? `${run} run` : ol ? (outline.state === "ready" && outline.layer === "routed" ? "routed flood" : "terrain outline") : "flood strip";
  const area = run ? strip.strip : (ol ?? strip.strip);
  return { online, strip, outline, ol, run, against, area };
}

/**
 * What nd911Gap finds against the flood shown now, and the record's checked-run mark kept as that check leaves it:
 * set once the run of record's own flood was tested and nothing is missing, taken back when it was tested and
 * structures are missing (nd911.ts nd911Check, which decides both). For a picked dam after its first lookup: 911
 * address points in North Dakota, NSI structures elsewhere.
 */
function useHomesGap(dam: DamRecord, result: ReturnType<typeof analyze>) {
  const update = useDesk((s) => s.update);
  const { online, against, area, strip } = useFloodArea(dam, result);
  // fromRun: the flood shown is the run of record's own (useStripOfRecord); flood: why not, for the hold's words.
  const { fromRun, flood } = strip;
  const { gap, runKey } = useMemo(() => nd911Check(dam, area, online, against, fromRun, flood), [dam, area, online, against, fromRun, flood]);
  useEffect(() => {
    if (dam.nd911RunKey !== runKey) update({ nd911RunKey: runKey });
  }, [runKey, dam.nd911RunKey, update]);
  return gap;
}

/**
 * The flood areas of one dam: the schematic strip, the terrain outline when it is built, and the PLSS and 911 lists
 * against the outline when there is one (else the strip). Lookups cover the strip and the outline together, so one
 * saved lookup serves both.
 */
function useFloodAreas(dam: DamRecord, result: ReturnType<typeof analyze>) {
  const { online, strip, outline, ol, run, against, area } = useFloodArea(dam, result);
  const basis = strip.basis;
  const lookup = useMemo(() => (strip.strip ? (run ? strip.strip : lookupArea(strip.strip, ol)) : null), [strip.strip, ol, run]);
  const plss = useMemo<PlssState>(() => plssState(dam, area, online, against), [dam, area, online, against]);
  const nd911 = useMemo<Nd911State>(() => nd911State(dam, area, online, against), [dam, area, online, against]);
  return { online, strip, outline, ol, area, against, lookup, plss, nd911, basis };
}

/**
 * The VERTCON shift at the dam from the desk server (lower 48 states, its bundled grid), fetched once the dam has a location: the engine's
 * synchronous path reads it from the cache (vertcon.ts cachedVertconShiftFt), else the bundled ND grid. Returns a
 * counter that moves when a fetch lands, so the analysis is recomputed with the server's shift.
 */
function useVertconPrefetch(dam: DamRecord): number {
  const [tick, setTick] = useState(0);
  const loc = damLocation(dam);
  const lon = loc?.lon;
  const lat = loc?.lat;
  useEffect(() => {
    if (lon == null || lat == null || !hasDesktopServer()) return;
    let live = true;
    void prefetchVertcon(lon, lat).then(() => live && setTick((t) => t + 1));
    return () => {
      live = false;
    };
  }, [lon, lat]);
  return tick;
}

function DemTiePanel({ dam }: { dam: DamRecord }) {
  const update = useDesk((s) => s.update);
  const [checked, setChecked] = useState(false);
  useEffect(() => setChecked(false), [dam.id, dam.crestFt, dam.demCrestFt]);
  // A crest that is not a local 0–300 ft value is matched to a datum by the DEM crest widget's suggestion instead.
  if (!needsDemTie(dam) || !localCrestRule(dam)) return null;
  const offer = demTieOffer(dam, undefined, checked);
  return (
    <div className="mt-2 rounded-md border border-line bg-sand p-3 text-sm" data-testid="dem-tie">
      <p>
        Datum is {dam.statedDatum === "" ? "blank" : "local"}: tie the elevations to the DEM crest (NAVD 88). Crest 0–300 ft counts as local and
        is shifted by the DEM mid-crest offset (crest, streambed, spillway, normal pool and an entered starting pool); a mismatch over 5 ft
        waits for your check, over 100 ft is flagged for review.
      </p>
      {offer.review ? <p className="mt-1 font-semibold text-red-700">{offer.review}</p> : <p className="mt-1 text-muted">{offer.note}</p>}
      {offer.needsConfirm || checked ? (
        <div className="mt-1">
          {offer.needsConfirm ? <p className="font-semibold text-amber">{offer.needsConfirm}</p> : null}
          <label className="mt-1 flex items-center gap-2">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} data-testid="dem-tie-confirm" />
            I checked: keep my value and tie it
          </label>
        </div>
      ) : null}
      {offer.patch ? (
        <button type="button" className="mt-2 rounded border border-line bg-card px-3 py-1" onClick={() => update(offer.patch!)}>
          Tie to DEM crest{offer.offsetFt ? ` (${offer.offsetFt > 0 ? "+" : ""}${offer.offsetFt} ft)` : ""}
        </button>
      ) : null}
    </div>
  );
}

/**
 * Record step: set the dam's latitude and longitude by clicking a map (a new dam with no inventory point). The ground
 * there is read into the DEM crest field by the DEM crest widget (DemCrestField).
 */
function LocationPanel({ dam }: { dam: DamRecord }) {
  const update = useDesk((s) => s.update);
  const [open, setOpen] = useState(false);
  const has = Number.isFinite(dam.lat) && Number.isFinite(dam.lon);
  const btn = "inline-flex h-11 items-center rounded-sm border border-line bg-paper px-3 text-sm text-ink disabled:opacity-50";
  return (
    <div className="mt-4" data-testid="location-panel">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btn} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Close the map" : has ? "Move the dam on the map" : "Pick the dam's location on the map"}
        </button>
      </div>
      {open ? (
        <div className="mt-2">
          <p className="mb-2 text-sm text-muted">Click the dam (the embankment top, near the old channel). Latitude and longitude update as you click.</p>
          <ClientOnly fallback={<p className="text-sm text-muted">Loading the map…</p>}>
            <Suspense fallback={<p className="text-sm text-muted">Loading the map…</p>}>
              <LocationPicker lat={dam.lat} lon={dam.lon} onPick={(lat, lon) => update({ lat, lon })} />
            </Suspense>
          </ClientOnly>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The one DEM crest widget (field test 2026-12-01; it was a Record field, a "Read the ground here" button under the
 * location, and a separate "Crest typed from a DEM" box): the DEM crest, the button that reads it from the terrain at
 * the dam's location, the local-datum tie, and what the DEM crest says about the crest's datum, with a one-click
 * "Use NAVD88" / "Use NGVD29", or a warning (a stop over 5 ft until "I checked: keep my value").
 */
function DemCrestField({ dam }: { dam: DamRecord }) {
  const update = useDesk((s) => s.update);
  const [ground, setGround] = useState<{ busy: boolean; msg: string | null }>({ busy: false, msg: null });
  const has = Number.isFinite(dam.lat) && Number.isFinite(dam.lon);
  const readGround = async () => {
    setGround({ busy: true, msg: null });
    const id = dam.id;
    // The terrain is read at this dam's point. Its answer is this record's only while the record is still this dam
    // there: after "Apply to this record" with another dam (the picker is on this step), or a moved location, it
    // would set the DEM crest the fill just cleared to the first dam's ground (refill.ts siteOf).
    const site = siteOf(dam);
    try {
      const g = await fetchDem(nearRequest(dam.lon!, dam.lat!, 0.3, 5));
      const d = deriveFromDem(g, dam.lon!, dam.lat!);
      if (!d) throw new Error("No terrain at this point.");
      if (useDesk.getState().activeId !== id) return setGround({ busy: false, msg: null });
      if (siteOf(useDesk.getState().dams.find((r) => r.id === id)) !== site)
        return setGround({ busy: false, msg: "The dam or its location changed while the terrain was read, so the DEM crest was not set. Read the ground again." });
      update({ demCrestFt: Math.round(d.crestFt * 100) / 100 });
      setGround({ busy: false, msg: `DEM crest set to ${d.crestFt.toFixed(2)} ft NAVD 88: the highest ground within ${CREST_SNAP_M} m of the point. It is the crest only if the point is on the embankment top.` });
    } catch (e) {
      setGround({ busy: false, msg: (e as Error).message });
    }
  };
  const check = demDatumCheck(dam);
  const btn = "inline-flex h-11 items-center rounded-sm border border-line bg-card px-3 text-sm text-ink disabled:opacity-50";
  return (
    <div className="rounded-md border border-line bg-paper p-3 sm:col-span-2" data-testid="dem-crest">
      <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
        <NumField label="DEM crest" fix="demCrestFt" suffix="ft NAVD88, read from the terrain or typed" value={dam.demCrestFt} step={0.01} onChange={(demCrestFt) => update({ demCrestFt })} />
        {has ? (
          <button type="button" className={btn} disabled={ground.busy} onClick={() => void readGround()} data-testid="read-dem-crest">
            {ground.busy ? "Reading the terrain…" : "Read the ground here (DEM crest)"}
          </button>
        ) : (
          <span className="pb-3 text-xs text-muted">Set the dam&rsquo;s location to read the DEM crest.</span>
        )}
      </div>
      {ground.msg ? <p className="mt-2 text-sm text-muted">{ground.msg}</p> : null}
      {check.kind === "navd88" || check.kind === "ngvd29" ? (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-flag-green" data-testid="datum-suggestion" role="status">
          <span>{check.text}</span>
          {check.apply ? (
            <button type="button" className="rounded-sm border border-water bg-water px-2 py-1 text-xs text-card" onClick={() => update({ statedDatum: check.datum })}>
              Use {check.datum}
            </button>
          ) : (
            <span className="text-muted">(the stated datum agrees)</span>
          )}
        </p>
      ) : null}
      {check.kind === "mismatch" ? (
        <div className={"mt-2 text-sm " + (check.stop ? "text-flag-red" : "text-amber")} data-testid="datum-suggestion" role="status">
          <p>
            {check.stop ? "Stop: " : ""}
            {check.text}.
          </p>
          {Math.abs(check.deltaFt) > DEM_STOP_FT ? (
            <label className="mt-1 flex items-center gap-2 text-ink">
              <input type="checkbox" checked={dam.demCheckedKeep === true} onChange={(e) => update({ demCheckedKeep: e.target.checked || undefined })} data-testid="dem-keep" />
              I checked: keep my value
            </label>
          ) : null}
        </div>
      ) : null}
      {check.kind === "local" ? <p className="mt-2 text-sm text-muted">{check.text}</p> : null}
      <DemTiePanel dam={dam} />
    </div>
  );
}

/** Every source's value under a field, side by side, with a one-click "use" and the one in use marked (sources.ts). */
function SourceChoices({ dam, field, sources }: { dam: DamRecord; field: SourceField; sources: SourceValue[] }) {
  const update = useDesk((s) => s.update);
  if (sources.length < 2 && !(sources.length === 1 && !inUse(sources[0], dam, field))) return null;
  const asOf = new Date().toISOString().slice(0, 10);
  return (
    <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted" data-testid={`sources-${field}`}>
      {sources.map((s) => (
        <span key={s.key} title={s.note}>
          {s.label} {s.value.toLocaleString("en-US")}
          {s.note ? "*" : ""}{" "}
          {inUse(s, dam, field) ? (
            <b className="text-ink">in use</b>
          ) : (
            <button type="button" className="underline" onClick={() => update(sourcePatch(dam, field, s, asOf))}>
              use
            </button>
          )}
        </span>
      ))}
    </span>
  );
}

/** The NID field once the record is linked to an NID dam: read-only, with Unlink. */
function NidLinked({ dam }: { dam: DamRecord }) {
  const update = useDesk((s) => s.update);
  return (
    <div className="block text-sm">
      <span className="text-muted">NID</span>
      <div className="mt-1 flex h-11 items-center gap-2 rounded-sm border border-line bg-sand px-3" data-fix="nid" tabIndex={-1}>
        <span className="font-mono">{dam.nid}</span>
        <span className="text-xs text-muted">linked to the NID</span>
        <button type="button" className="ml-auto text-xs underline" onClick={() => update(unlinkPatch())} data-testid="nid-unlink">
          Unlink
        </button>
      </div>
      <FieldTag dam={dam} field="nid" />
    </div>
  );
}

function RecordStep({ dam, result }: { dam: DamRecord; result: ReturnType<typeof analyze> }) {
  const classifyAlg = useClassifyAlg();
  const update = useDesk((s) => s.update);
  const profile = useProfile((s) => s.profile);
  const joined = useDwrJoined(profile === "nd" ? dam.nidId : undefined);
  const dwrSrc = joined ? { ...joined.dwr, number: joined.number } : null;
  const nidProblem = nidIdProblem(dam);
  const area = knownArea(dam.surfaceAreaAc);
  return (
    // Laid out by its own width (a container query): beside the Guided setup cards the NAVD88 box goes under the form.
    <section className="@container">
      <div className="grid gap-4 @3xl:grid-cols-[1fr_280px]">
      <div className="rounded-md border border-line bg-card p-4">
        <h2 className="text-xl">Dam record</h2>
        <div className="mt-3">{profile === "nd" ? <NdDamPicker dam={dam} /> : <NidDamPicker dam={dam} />}</div>
        <NidHazardLine dam={dam} />
        <p className="mt-2 text-sm text-muted">{result.datum.rule}</p>
        {dam.nidId ? <div className="mt-3">{profile === "nd" ? <NdRecordPanel dam={dam} /> : <NidRecordPanel dam={dam} />}</div> : null}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <TextField label="Name" className="sm:col-span-2" value={dam.name} onChange={(name) => update({ name })} tag={<FieldTag dam={dam} field="name" />} />
          {dam.nidId ? (
            <NidLinked dam={dam} />
          ) : (
            <TextField label="NID" fix="nid" value={dam.nid} warning={nidProblem} onChange={(nid) => update({ nid })} tag={<FieldTag dam={dam} field="nid" />} />
          )}
          <TextField label="County" value={dam.county} onChange={(county) => update({ county })} tag={<FieldTag dam={dam} field="county" />} />
          <NumField label="Year" value={dam.year} onChange={(year) => update({ year })} tag={<FieldTag dam={dam} field="year" />} />
          <NumField label="Height" suffix="ft" fix="heightFt" value={dam.heightFt} step={0.1} {...inputRange("heightFt", dam.heightFt)} onChange={(heightFt) => update({ heightFt })} tag={<FieldTag dam={dam} field="heightFt" />} />
          <NumField label="Length" suffix="ft" fix="lengthFt" value={dam.lengthFt} {...inputRange("lengthFt", dam.lengthFt)} onChange={(lengthFt) => update({ lengthFt })} tag={<FieldTag dam={dam} field="lengthFt" />} />
          <NumField label="Crest (top of dam)" suffix="ft" fix="crestFt" value={dam.crestFt} step={0.01} onChange={(crestFt) => update({ crestFt })} tag={
            <>
              <FieldTag dam={dam} field="crestFt" />
              {crestNavdLabel(dam, result.datum).includes("converted") ? (
                <span className="mt-1 block text-xs text-muted" data-testid="crest-converted">
                  {crestNavdLabel(dam, result.datum)}
                </span>
              ) : null}
            </>
          } />
          <NumField label="Streambed (breach bottom)" fix="streambedFt" suffix="ft" value={dam.streambedFt} step={0.01} onChange={(streambedFt) => update({ streambedFt })} tag={<FieldTag dam={dam} field="streambedFt" />} />
          <SelectField
            label="Stated datum" fix="statedDatum"
            value={dam.statedDatum}
            options={[...(dam.statedDatum === "" ? [["", "— choose —"] as [string, string]] : []), "NAVD88", "NGVD29", "Local"]}
            onChange={(statedDatum) => update({ statedDatum: statedDatum as DatumName })}
          />
          {dam.statedDatum === "NGVD29" ? (
            <NumField
              label="NGVD29 → NAVD88 offset" fix="datumOffsetFt"
              suffix="ft, blank = VERTCON"
              // Blank means the VERTCON shift (stored as 0, which older records use for the same thing).
              value={dam.datumOffsetFt ? dam.datumOffsetFt : Number.NaN}
              step={0.01}
              onChange={(v) => update({ datumOffsetFt: Number.isFinite(v) ? v : 0 })}
            />
          ) : (
            <span className="hidden sm:block" />
          )}
          <DemCrestField dam={dam} />
          <NumField label="Spillway" suffix="ft" value={dam.spillwayFt} step={0.1} onChange={(spillwayFt) => update({ spillwayFt })} />
          <NumField label="Normal pool" suffix="ft" value={dam.normalPoolFt} step={0.1} onChange={(normalPoolFt) => update({ normalPoolFt })} />
          <NumField label="Storage" suffix="ac-ft" fix="storageAcFt" value={dam.storageAcFt} {...inputRange("storageAcFt", dam.storageAcFt)} onChange={(storageAcFt) => update({ storageAcFt })} tag={
            <>
              <FieldTag dam={dam} field="storageAcFt" />
              <SourceChoices dam={dam} field="storageAcFt" sources={storageSources(dam, dwrSrc)} />
            </>
          } />
          <NumField
            label="Surface area at top of dam"
            suffix="ac, blank = unknown"
            fix="surfaceAreaAc"
            value={area ?? Number.NaN}
            step={0.1}
            onChange={(v) => update({ surfaceAreaAc: knownArea(v) })}
            tag={
              <>
                <FieldTag dam={dam} field="surfaceAreaAc" />
                {area == null ? (
                  <span className="mt-1 block text-xs text-muted" data-testid="area-unknown">
                    Surface area {AREA_UNKNOWN_NOTE}.
                  </span>
                ) : null}
                <SourceChoices dam={dam} field="surfaceAreaAc" sources={areaSources(dam, dwrSrc)} />
              </>
            }
          />
          <NumField label="Drainage" suffix="mi²" value={dam.drainageMi2} step={0.1} onChange={(drainageMi2) => update({ drainageMi2 })} tag={<FieldTag dam={dam} field="drainageMi2" />} />
          <span className="hidden sm:block" />
          <NumField label="Latitude" suffix="°" fix="lat" value={dam.lat ?? NaN} step={0.00001} min={-90} max={90} warning={latLonWarning(dam, "lat")} onChange={(lat) => update({ lat })} tag={<FieldTag dam={dam} field="lat" />} />
          <NumField label="Longitude" suffix="°" fix="lon" value={dam.lon ?? NaN} step={0.00001} min={-180} max={180} warning={latLonWarning(dam, "lon")} onChange={(lon) => update({ lon })} tag={<FieldTag dam={dam} field="lon" />} />
        </div>
        <label className="mt-3 flex items-start gap-2 text-sm" data-testid="new-dam">
          <input
            type="checkbox"
            className="mt-1"
            checked={dam.isNew === true}
            onChange={(e) => update({ isNew: e.target.checked })}
          />
          <span>
            New dam (proposed or not yet built)
            <span className="block text-xs text-muted">
              {classifyAlg === "damit:classify"
                ? "Tick only for a dam that is proposed or not yet built. New dams start one class higher and are judged more strictly near homes. Leaving it unticked treats the dam as existing. A dam with no class of record is not automatically new."
                : "Tick only for a dam that is proposed or not yet built. Leaving it unticked treats the dam as existing. A dam with no class of record is not automatically new."}
            </span>
          </span>
        </label>
        <LocationPanel dam={dam} />
      </div>
      <aside className="rounded-md border border-line bg-sand p-4">
        <h3 className="text-lg">Tied to NAVD88</h3>
        <dl className="mt-3 space-y-2 text-sm">
          <Row k="Crest" v={crestNavdLabel(dam, result.datum)} />
          <Row k="Streambed" v={result.datum.streambedNavdFt == null ? "not used" : `${num(result.datum.streambedNavdFt, 1)} ft NAVD88`} />
          <Row k="Spillway" v={result.datum.spillwayNavdFt == null ? "not used" : `${num(result.datum.spillwayNavdFt, 1)} ft NAVD88`} />
          <Row k="Pool" v={result.datum.poolNavdFt == null ? "not used" : `${num(result.datum.poolNavdFt, 1)} ft NAVD88`} />
          <Row k="Offset" v={result.datum.offsetFt == null ? "—" : `${num(result.datum.offsetFt, 2)} ft`} />
        </dl>
        {result.datum.warnings.length > 0 ? (
          <FlagList flags={datumFlags(result)} className="mt-4 space-y-2 text-sm text-amber" testId="datum-flags" />
        ) : (
          <p className="mt-4 text-sm text-muted">No review flags on this record.</p>
        )}
      </aside>
      </div>
    </section>
  );
}

function BreachStep({ dam, result }: { dam: DamRecord; result: ReturnType<typeof analyze> }) {
  const update = useDesk((s) => s.update);
  return (
    <section className="space-y-4">
      <div className="rounded-md border border-line bg-card p-4">
        <h2 className="text-xl">Breach</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <SelectField
            label="Breach method"
            fix="method"
            value={dam.method}
            options={[
              ["froehlich", "Froehlich 2008"],
              ["macdonald", "MacDonald"],
              ["tr60", "Height-multiple width (screening)"],
            ]}
            onChange={(method) => update({ method: method as BreachMethod })}
          />
          <SelectField
            label="Failure mode"
            value={dam.failureMode}
            options={[
              ["piping", "Piping (default)"],
              ["overtopping", "Overtopping"],
            ]}
            onChange={(failureMode) => update({ failureMode: failureMode as FailureMode })}
            fix="failureMode"
          />
          <div className="rounded-sm bg-sand px-3 py-2">
            <p className="text-xs tracking-wide text-muted uppercase">Formation</p>
            <p className="font-medium tabular-nums">{num(result.breach.timeHr, 2)} hr</p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-sm bg-line sm:grid-cols-4">
          <Stat k="Average width" v={`${num(result.breach.widthFt, 0)} ft`} />
          <Stat k="Head on breach" v={`${num(result.breach.headFt, 1)} ft`} />
          <Stat k="Routed peak" v={`${num(result.breach.peakCfs, 0)} cfs`} />
          <Stat k="Froehlich 1995 check" v={`${num(result.breach.empiricalPeakCfs, 0)} cfs`} />
          <Stat k="Time to peak" v={`${num(result.breach.timeToPeakHr, 2)} hr`} />
          <Stat k="Duration (pool drained)" v={`${num(result.breach.durationHr, 2)} hr`} />
          <Stat k="Bottom width" v={`${num(result.breach.bottomWidthFt, 0)} ft`} />
          <Stat k="Released volume" v={`${num(result.breach.volumeAcFt, 0)} ac-ft`} />
        </div>
      </div>
      <BreachAdvanced dam={dam} result={result} />
      <div className="rounded-md border border-line bg-card p-4">
        <h3 className="text-lg">Outflow</h3>
        <HydroChart series={result.breach.series} />
        <ul className="mt-2 space-y-1 text-sm text-muted">
          {result.breach.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}

class MapPanelBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : "The map could not be loaded." };
  }
  render() {
    if (this.state.error) {
      return (
        <p className="text-sm text-amber" role="alert">
          The map could not be loaded ({this.state.error}). The rest of the desk is still usable. Reload this page to try the map again.
        </p>
      );
    }
    return this.props.children;
  }
}

function FloodStep({ dam, result }: { dam: DamRecord; result: ReturnType<typeof analyze> }) {
  const update = useDesk((s) => s.update);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const onGeometry = useCallback((geometry: DamGeometry) => update({ geometry }), [update]);
  const { strip, outline, ol, against, lookup, plss, nd911, basis } = useFloodAreas(dam, result);
  // No stations: the desk computed no flood (elevations missing), so its zeros are not results.
  const computed = result.flood.stations.length > 0;
  // The saved page's header gives the record's numbers, as the Report's does; the stats on this step stay the strip's.
  const rec = useAnalysisOfRecord(dam, result);
  const view = useRef<HTMLElement>(null);
  const [placing, setPlacing] = useState<PointRole | null>(null);
  const onPlaced = useCallback(() => setPlacing(null), []);
  // "Draw dam line" / "Draw downstream area": start the map's own line or polygon tool (field test 2026-12-01: the
  // drawing tools were unlabelled icons). `drawNote` says when a new dam line replaced the one there was.
  const [drawing, setDrawing] = useState<DrawShape | null>(null);
  const onDrawn = useCallback(() => setDrawing(null), []);
  const [drawNote, setDrawNote] = useState<string | null>(null);
  // Bumped when geometry is set from outside the map (pick automatically), so the map reloads it.
  const [mapRev, setMapRev] = useState(0);
  const auto = usePlaceLine(dam, () => setMapRev((v) => v + 1));
  const dwrLine = useDwrLine(dam);
  const pointBtn = "inline-flex h-11 items-center rounded-sm border px-3 text-sm disabled:opacity-50";
  // The terrain choice's DEM read at the dam (GET /api/dem/check): its extent goes on the map as an outline, with a
  // warning when the drawn downstream area reaches past it (run setup 2026-12-01).
  const demState = useDemSource();
  const demPath = demState?.kind === "local" ? demState.path : null;
  const at = damLocation(dam);
  const crestFt = Number.isFinite(result.datum.crestNavdFt) ? result.datum.crestNavdFt : null;
  const demCheck = useDemCheck(demPath, at?.lat, at?.lon, crestFt);
  const demUnits = useRunStore((s) => s.demUnits);
  const [dlOpen, setDlOpen] = useState(false);
  const aoi = useMemo(() => aoiBox(dam), [dam]);
  const pastDem = aoiPastDem(aoi, demCheck?.extent_lonlat);
  const extents = useMemo(
    () => (demCheck?.extent_lonlat ? [{ key: `dem-${demCheck.path}`, bbox: demCheck.extent_lonlat, label: "DEM extent" }] : []),
    [demCheck],
  );
  const hint = demUnits === "auto" ? unitsHint(demCheck, crestFt) : null;
  const demStatus = demPath ? (
    <p className={`mt-1 text-xs ${demCheck && !demCheck.ok ? "text-red-700" : "text-muted"}`} data-testid="terrain-dem-check">
      {!demCheck
        ? "Reading the DEM at the dam…"
        : !demCheck.ok
          ? `DEM: ${demCheck.problem}`
          : demCheck.units
            ? `Ground at the dam ${demCheck.value_m?.toFixed(2)} m (the DEM says ${unitLabel(demCheck.units).toLowerCase()}).`
            : hint
              ? `The DEM carries no unit: ${hint.text}.`
              : `Value at the dam ${demCheck.value} (${unitLabel(demUnits)}).`}{" "}
      {hint?.units ? (
        <button type="button" className="rounded-sm border border-line bg-paper px-1.5 text-ink" onClick={() => setDemUnits(hint.units!)}>
          Use {unitLabel(hint.units)}
        </button>
      ) : null}
    </p>
  ) : null;
  return (
    <section ref={view} className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl">Layout & schematic flood</h2>
          <p className="text-sm text-muted">Draw the dam line, the reservoir point, the breach point and the downstream area, then build the terrain layer below.</p>
          {/* Layout 2026-12-30: the method's caveats (about 110 words) led the step; they are one click away now. */}
          <details className="mt-1 text-sm text-muted" data-testid="flood-method">
            <summary className="cursor-pointer text-water">About this method</summary>
            <p className="mt-1">
              The drawing follows DSS-WISE. The schematic flood: {result.flood.engineLabel}. Receptors are seeds on this valley, not an inventory. Desk
              reach {computed ? `${num(result.flood.lengthM / 1000, 1)} km` : "—"}
              {!computed
                ? " (not computed)"
                : result.flood.reachSource === "user"
                  ? " (set by you)"
                  : result.flood.reachSource === "aoi"
                    ? " (to where the valley leaves the downstream area)"
                    : " (to the 0.1 ft wet limit)"}
              ; receptors past it{result.flood.aoi?.applied ? " or outside the downstream area" : ""} are unresolved.
            </p>
            <p className="text-xs">Velocity: {result.flood.velocityBasis}</p>
            <p className="mt-1 text-xs">
              The schematic flood is a dated screening aid, not an inundation map. Build the terrain inundation layer below
              (3DEP terrain) for the layer of record; the schematic strip stays only as the last-resort fallback.
            </p>
          </details>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <SelectField
            label="Desk decay curve"
            value={dam.engine}
            options={[
              ["lisflood", "Slow decay (schematic)"],
              ["anuga", "Medium decay (schematic)"],
              ["routing", "Fast decay (schematic)"],
            ]}
            onChange={(engine) => update({ engine: engine as EngineName })}
          />
          <NumField
            label="Reach"
            suffix="km, blank = auto"
            // Blank means auto (stored as 0, as older records have it).
            value={dam.reachKm ? dam.reachKm : Number.NaN}
            step={0.5}
            onChange={(v) => update({ reachKm: Number.isFinite(v) ? v : 0 })}
          />
          <ViewExport
            target={view}
            kind="flood"
            dam={dam}
            result={rec.result}
            terrain={terrainAreaOfRecord(layerOfRecord(dam, result, outline), outline)}
            run={rec.ref ? rec.label : null}
            mapStrip={strip.strip ? (strip.fromRun ? "run" : "desk") : null}
          />
        </div>
      </div>
      <div className="rounded-md border border-line bg-card p-4">
        <h3 className="text-lg">Dam line, points, and downstream area</h3>
        <Help className="mt-1 text-sm text-muted" line="Draw the dam line and the downstream area, and place the breach and reservoir points (a button, then the spot on the map).">
          Or let DamIT Desk pick the breach point from the terrain (where the ground at the downstream toe is lowest along
          the dam line, the old channel crossing; with no dam line drawn, one is laid across the downhill slope at the
          record&apos;s point). Markers drawn with the map&apos;s own marker tool still count in order (first = reservoir,
          second = breach). They are saved on this dam record. A downstream area limits the schematic flood: the valley runs
          downstream from the breach (across the dam at the breach, away from the reservoir; a curved dam uses the segment
          nearest the breach), the reach stops where it leaves the downstream area, the wet area is clipped to it, and
          receptors outside it are unresolved (a house that would rank higher is still named). The strip is straight down
          that valley. With no dam line or reservoir point, a downstream area around the breach is cut at its nearest edge,
          and one that does not contain the breach is not applied.
        </Help>
        <div className="mt-3 flex scroll-mt-4 flex-wrap items-center gap-2" data-testid="breach-point-tools" data-fix="damLine">
          <button type="button" className={`${pointBtn} border-water bg-water text-card`} disabled={auto.busy} onClick={() => void auto.place(null)}>
            {auto.busy ? "Reading the terrain…" : "Pick breach point automatically"}
          </button>
          <UseDwrLineButton dam={dam} line={dwrLine} busy={auto.busy} onUse={(l) => void auto.place(l)} />
          {(["damLine", "aoi"] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={drawing === k}
              className={`${pointBtn} ${drawing === k ? "border-amber bg-amber text-card" : "border-line bg-card text-ink"}`}
              onClick={() => {
                setPlacing(null);
                setDrawing(drawing === k ? null : k);
              }}
              data-testid={`draw-${k}`}
            >
              {drawing === k
                ? k === "damLine"
                  ? "Drawing the dam line: click along the crest, then the last point again to finish (cancel)"
                  : "Drawing the downstream area: click its corners, click the first to close (cancel)"
                : k === "damLine"
                  ? dam.geometry?.damLine
                    ? "Redraw dam line"
                    : "Draw dam line"
                  : dam.geometry?.aoi
                    ? "Redraw downstream area"
                    : "Draw downstream area"}
            </button>
          ))}
          {(["breach", "reservoir"] as const).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={placing === r}
              className={`${pointBtn} ${placing === r ? "border-amber bg-amber text-card" : "border-line bg-card text-ink"}`}
              onClick={() => {
                setDrawing(null);
                setPlacing(placing === r ? null : r);
              }}
            >
              {placing === r ? `Click the map to place the ${r} point (cancel)` : `Click to place ${r} point`}
            </button>
          ))}
        </div>
        {drawNote ? (
          <p className="mt-2 text-sm text-amber" role="status" data-testid="draw-note">
            {drawNote}
          </p>
        ) : null}
        {auto.note ? <p className="mt-2 text-sm text-muted">{auto.note}</p> : null}
        <TerrainSource onDownload={hasDesktopServer() ? () => setDlOpen(true) : undefined} status={demStatus} />
        {pastDem ? (
          <p className="mt-2 text-sm text-amber" role="alert" data-testid="aoi-past-dem">
            The drawn downstream area extends past the DEM (dashed outline): the model stops at the DEM&apos;s edge. Download a
            larger DEM or redraw the area.
          </p>
        ) : null}
        {dlOpen ? <DemDownloadDialog dam={dam} onClose={() => setDlOpen(false)} /> : null}
        {auto.error ? <p className="mt-2 text-sm text-red-700">{auto.error}</p> : null}
        <div className="mt-3 scroll-mt-4" data-fix="map">
          {mounted ? (
            <MapPanelBoundary>
              <Suspense fallback={<p className="text-sm text-muted">Loading the map…</p>}>
                <MapDraw
                  key={`${dam.id}-${mapRev}`}
                  placing={placing}
                  onPlaced={onPlaced}
                  drawing={drawing}
                  onDrawn={onDrawn}
                  onNotice={setDrawNote}
                  geometry={dam.geometry}
                  lat={dam.lat}
                  lon={dam.lon}
                  onChange={onGeometry}
                  strip={strip.strip}
                  stripRun={strip.fromRun ? rec.label : null}
                  stripMessage={strip.reason}
                  plss={plss.state === "ready" ? plss.table.rows : null}
                  plssMessage={plss.state === "ready" ? null : plss.message}
                  nd911={nd911.state === "ready" ? { inside: nd911.table.rows, outside: nd911.table.outside } : null}
                  nd911Message={nd911.state === "ready" ? null : nd911.message}
                  outline={ol}
                  outlineMessage={outline.state === "ready" ? null : outline.message}
                  extents={extents}
                />
              </Suspense>
            </MapPanelBoundary>
          ) : (
            <p className="text-sm text-muted">Loading the map…</p>
          )}
        </div>
      </div>
      <OutlinePanel dam={dam} result={result} outline={outline} />
      <PlssPanel lookup={lookup} plss={plss} against={against} basis={basis} />
      <Nd911Panel dam={dam} result={result} lookup={lookup} nd911={nd911} />
      <div className="overflow-hidden rounded-md border border-line">
        <ValleyMap flood={result.flood} />
      </div>
      <div className="grid grid-cols-3 gap-px overflow-hidden rounded-sm bg-line">
        <Stat k="Schematic max depth" v={computed ? `${num(result.flood.maxDepthFt, 1)} ft` : "—"} />
        <Stat k="Schematic wet area" v={computed ? `${num(result.flood.acres, 0)} ac` : "—"} />
        {/* 0 means no receptor velocity was estimated (none entered, or none flooded) — show "—", not a false 0.0. */}
        <Stat k="Fastest seed (est.)" v={result.flood.maxVelocityFps ? `${num(result.flood.maxVelocityFps, 1)} ft/s` : "—"} />
      </div>
      <AoiNote flood={result.flood} />
    </section>
  );
}

/** The guided setup's terrain step: the Flood step's terrain build panel, reporting its progress to the step rail. */
function TerrainStep({
  dam,
  result,
  onStatus,
}: {
  dam: DamRecord;
  result: ReturnType<typeof analyze>;
  onStatus: (s: { busy: string | null; error: string | null }) => void;
}) {
  const online = useOnline();
  const outline = useMemo(() => outlineState(dam, result, online), [dam, result, online]);
  const setStep = useDesk((s) => s.setStep);
  // The page asks for the dam line, so the ways to give it are on it (PierreD, 2026-12-30: it had none).
  const line = (
    <GuidedDamLine
      key={dam.id}
      dam={dam}
      onDraw={() => {
        setStep("flood");
        focusFix('[data-fix="damLine"]');
      }}
    />
  );
  return outline.state === "none" ? (
    <>
      {line}
      <div className="rounded-md border border-line bg-card p-4">
        <h3 className="text-lg">Terrain inundation (approximate)</h3>
        <p className="mt-1 text-sm text-muted">{outline.message}</p>
      </div>
    </>
  ) : (
    <>
      {line}
      <OutlinePanel dam={dam} result={result} outline={outline} onStatus={onStatus} />
    </>
  );
}

const breathe = () => new Promise<void>((r) => setTimeout(r, 0));

/** The IndexedDB error of this dam's last layer save, or null (outline-store.ts). Starts null, so SSR and the first client render agree. */
function useOutlineSaveError(id: string): string | null {
  return useSyncExternalStore(
    onOutlineSaveChange,
    () => outlineSaveError(id),
    () => null,
  );
}

/** "and saved with this dam", or the storage error when IndexedDB refused the layer. */
function SavedNote({ id }: { id: string }) {
  const err = useOutlineSaveError(id);
  if (!err)
    return <>and saved with this dam (the terrain itself is not kept).</>;
  return (
    <>
      but <span className="text-amber" data-testid="outline-not-saved">layer not saved (storage error: {err}). It stays on the desk for this visit only; the browser may be out of storage or in a private window.</span>
    </>
  );
}

/**
 * The terrain outline: built on request from one 3DEP terrain request (about 3.5 MB for a 10 km reach), saved on the
 * dam so it shows offline. The build runs in a Web Worker (inundation-client.ts), so the page stays responsive and
 * Cancel stops it; where no worker can be made it runs in-thread in short chunks, as before.
 */
function OutlinePanel({
  dam,
  result,
  outline,
  onStatus,
}: {
  dam: DamRecord;
  result: ReturnType<typeof analyze>;
  outline: OutlineState;
  /** The guided setup's step rail listens here for the build's progress and errors. */
  onStatus?: (s: { busy: string | null; error: string | null }) => void;
}) {
  const update = useDesk((s) => s.update);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const building = useRef<AbortController | null>(null);
  useEffect(() => onStatus?.({ busy, error }), [busy, error, onStatus]);
  // A build keeps running when the user moves to another step meanwhile; its result is still saved on its own dam
  // (landsOn below drops it if another dam is open by then, or the record was filled with another dam: this one would
  // take the place of that dam's own layer). Only Cancel stops it.
  if (outline.state === "none") return null;
  const build = async () => {
    const io = outlineInputs(dam, result);
    if (!io.ok) return setError(io.reason);
    const asked = askedOf(dam);
    setError(null);
    const ctl = new AbortController();
    building.current = ctl;
    try {
      setBusy("Preparing the terrain request…");
      const r = await buildInundationInWorker(dam, result, { yieldFn: breathe, onStatus: setBusy, signal: ctl.signal });
      const at = landsOn(asked, activeDam(useDesk.getState()));
      if (at === "away") return;
      if (at === "moved") return setError("The dam or its location changed while the terrain layer was built, so it was not saved. Build it again.");
      // Stamped with the terrain it was built on (the local DEM in use, else 3DEP): labels and credits read it.
      if (r.ok) update({ outline: stampTerrain(r.cache) });
      else setError(r.reason);
    } catch (e) {
      if ((e as Error).message !== CANCELLED) setError((e as Error).message);
    } finally {
      if (building.current === ctl) building.current = null;
      setBusy(null);
    }
  };
  const cancel = () => building.current?.abort();
  const s = outline.state === "ready" ? outline.stats : null;
  const layer = outline.state === "ready" ? outline.layer : "outline";
  const rec = layerOfRecord(dam, result, outline);
  const triage = triageDam(dam, result, outline);
  const routed = outline.state === "ready" ? outline.routed : undefined;
  // The volume soft limit is the outline's (outline.ts); the routed flood keeps its own volume logic.
  const vol = s
    ? volumeCheck(routed ? routed.fillAcFt : s.laidAcFt, routed ? routed.releasedAcFt : result.breach.volumeAcFt, {
        rawLaidAcFt: routed ? null : s.volumeLimit?.rawLaidAcFt,
      })
    : null;
  const limitNote = s && !routed ? volumeLimitNote(s, result.breach.volumeAcFt) : null;
  const volLine = vol ? (
    <>
      {vol.label ? (
        <p className="mt-1 text-sm font-medium text-amber" role="status" data-testid="outline-volume-label">
          <span className="rounded-sm border border-amber px-1.5 py-0.5">{vol.label}</span>{" "}
          <span className="font-normal">
            Under {SMALL_RELEASE_ACFT} ac-ft released: a terrain layer is a poor guide to so little water. Run this dam in the DamIT Runner (Run the flood model, on Report) and import the run on Results.
          </span>
        </p>
      ) : null}
      <p className={"mt-1 text-sm " + (vol.warn ? "text-amber" : "text-muted")} role={vol.warn ? "alert" : undefined} data-testid="outline-volume-check">
        {vol.text}
      </p>
      {limitNote ? (
        <p className="mt-1 text-xs text-muted" data-testid="outline-volume-limit">
          {limitNote}
        </p>
      ) : null}
    </>
  ) : null;
  const btn = "inline-flex h-10 items-center rounded-sm border border-line bg-paper px-3 text-sm text-ink disabled:opacity-50";
  return (
    <div className="rounded-md border border-line bg-card p-4" data-testid="outline-panel">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg">Terrain inundation (approximate)</h3>
        <div className="flex flex-wrap gap-2">
          {outline.state !== "offline" ? (
            <button type="button" onClick={() => void build()} disabled={busy != null} className={btn} data-testid="outline-build">
              {busy ? "Building…" : s ? "Build again" : "Build the inundation layer"}
            </button>
          ) : null}
          {busy ? (
            <button type="button" onClick={cancel} className={btn} data-testid="outline-cancel">
              Cancel
            </button>
          ) : null}
          {dam.outline ? (
            <button type="button" onClick={() => update({ outline: undefined })} disabled={busy != null} className={btn}>
              Remove layer
            </button>
          ) : null}
        </div>
      </div>
      <p className="mt-1 text-sm font-medium" data-testid="outline-label">
        {outline.state === "ready" ? layerLabel(dam.outline, ROUTED_LABEL) : labelWithTerrain(layer === "routed" ? ROUTED_LABEL : OUTLINE_LABEL, currentTerrain())}.
      </p>
      <p className={"mt-1 text-sm " + (rec.needsRunner ? "text-amber" : "text-muted")} role={rec.needsRunner ? "alert" : undefined} data-testid="inundation-primary-note">
        {rec.note}
      </p>
      {!dam.resultsOfRecord ? (
        <div className="mt-2 rounded-sm border border-line bg-paper p-3" data-testid="triage">
          <p className={"text-sm font-medium " + (triage.recommendation === "needs-runner" ? "text-amber" : "")}>
            Triage: {triage.label} · {CONFIDENCE_LABEL[triage.confidence]}
          </p>
          <ul className="mt-1 list-disc pl-5 text-sm text-muted">
            {triage.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-muted">
            A screening call for ordering the Runner worklist, not a hazard classification: the desk's own screen is a stand-in, never the layer of record.
          </p>
        </div>
      ) : null}
      {outline.message ? (
        <p className="mt-1 text-sm text-muted" role="status">
          {outline.message}
        </p>
      ) : null}
      {busy ? (
        <p className="mt-1 text-sm text-muted" role="status">
          {busy}
        </p>
      ) : null}
      {error ? (
        <p className="mt-1 text-sm text-amber" role="alert">
          {error}
        </p>
      ) : null}
      {s && routed ? (
        <>
          <div className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-sm bg-line sm:grid-cols-4">
            <Stat k="Flooded area (mapped, ≥ 0.1 ft)" v={`${num(s.outlineAc, 0)} ac`} />
            <Stat k="Routed peak out" v={`${num(routed.peakOutCfs, 0)} cfs`} />
            <Stat k="Peak attenuated" v={`${num(routed.routedPeakFellBy * 100, 0)} %`} />
            <Stat k="Channel routed" v={`${num(routed.channelKm, 1)} km`} />
          </div>
          <p className="mt-2 text-sm" data-testid="routed-summary">
            Routed {num(routed.channelKm, 1)} km down the drainage: peak {num(routed.peakInCfs, 0)} → {num(routed.peakOutCfs, 0)} cfs.
          </p>
          <details className="mt-1 text-sm" data-testid="routed-details">
            <summary className="cursor-pointer text-xs text-muted">How it was routed, and the area by depth…</summary>
          <p className="mt-1 text-sm" data-testid="routed-note">
            The routed flood carries the breach hydrograph down the drainage the terrain traces ({num(routed.channelKm, 1)} km),
            attenuating the {num(routed.peakInCfs, 0)} cfs breach peak to {num(routed.peakOutCfs, 0)} cfs,{" "}
            {routed.method === "spread"
              ? `then pours the water each stretch holds at its own peak onto the ground beside it (${num(routed.fillAcFt, 0)} ac-ft laid down for ${num(routed.releasedAcFt, 0)} ac-ft released, ${num(routed.volumeRatio, 1)}×).`
              : "then fills the water surface onto the ground."}{" "}
            {routed.cappedSections > 0
              ? `${routed.cappedSections} of ${routed.sections} cross-sections could not carry the routed peak within the cut height, so their stage is a floor, not a fit.`
              : `All ${routed.sections} cross-sections carried the routed peak.`}
          </p>
          <p className="mt-1 text-xs text-muted">
            By depth band: {s.bands.map((b) => `${b.label} ${num(b.ac, 0)} ac`).join(" · ")}
            {Math.abs(routed.floodedAc - s.outlineAc) >= 1
              ? ` (${num(s.outlineAc, 0)} ac on the map; ${num(routed.floodedAc, 0)} ac counting every wet cell, also water shallower than 0.1 ft)`
              : ""}
            . The PLSS and 911 lists below are
            against this flood; the dated flood strip stays on the map only as the last-resort fallback.
          </p>
          </details>
          {routed.reach?.incomplete ? (
            <p className="mt-1 text-sm text-amber" role="alert" data-testid="routed-incomplete">
              Incomplete downstream: after {routed.reach.rounds} terrain extension{routed.reach.rounds === 1 ? "" : "s"} (+
              {num(routed.reach.extendedKm, 1)} km) the routed wave still reaches the terrain's edge with {num(routed.reach.strandedAcFt, 0)} ac-ft
              to carry. The flood runs further than this layer shows; a Runner run is the layer of record there.
            </p>
          ) : null}
          {deepCellsNote(s) ? (
            <p className="mt-1 text-xs text-amber" role="status" data-testid="outline-deep-cells">
              {deepCellsNote(s)}
            </p>
          ) : null}
          {volLine}
          {routed.notes.length ? (
            <p className="mt-1 text-xs text-amber" data-testid="routed-flags">
              {routed.notes.join(" ")}
            </p>
          ) : null}
          <p className="mt-1 text-xs text-muted" data-testid="outline-dem">
            Terrain: {s.dem.width} × {s.dem.height} cells at {num(s.dem.cellM, 0)} m (NAVD88); depth from Muskingum-Cunge
            routing of the breach hydrograph on DEM cross-sections and {routed.method === "spread" ? "a volume spread" : "a terrain fill"}, not a full 2-D hydraulic model. Built{" "}
            {new Date(outline.state === "ready" ? outline.builtAt : "").toLocaleString()} <SavedNote id={dam.id} /> {terrainInfo(dam.outline?.source).attribution}
          </p>
        </>
      ) : s ? (
        <>
          <div className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-sm bg-line sm:grid-cols-4">
            <Stat k="Outline area" v={`${num(s.outlineAc, 0)} ac`} />
            <Stat k="Engine wet area" v={`${num(s.engineAc, 0)} ac`} />
            <Stat k="Channel traced" v={`${num(s.channelKm, 1)} km`} />
            <Stat k="Bed, top to end" v={`${num(s.bedTopFt, 0)} → ${num(s.bedEndFt, 0)} ft`} />
          </div>
          <p className="mt-2 text-sm" data-testid="outline-acres-note">
            {outlineAcresNote(s)}
          </p>
          {volLine}
          {traceStartNote(s) ? (
            <p className="mt-1 text-sm" data-testid="outline-trace-start">
              {traceStartNote(s)}
            </p>
          ) : null}
          {channelPitsNote(s) ? (
            <p className="mt-1 text-xs text-muted" data-testid="outline-channel-pits">
              {channelPitsNote(s)}
            </p>
          ) : null}
          {pitsExcludedNote(s) ? (
            <p className="mt-1 text-xs text-muted" data-testid="outline-pits-excluded">
              {pitsExcludedNote(s)}
            </p>
          ) : null}
          {deepCellsNote(s) ? (
            <p className="mt-1 text-xs text-amber" role="status" data-testid="outline-deep-cells">
              {deepCellsNote(s)}
            </p>
          ) : null}
          <p className="mt-1 text-xs text-muted">
            By depth band:{" "}
            {s.bands.map((b) => `${b.label} ${num(b.ac, 0)} ac`).join(" · ")}. The PLSS and 911 lists below are against
            this outline; the dated flood strip stays on the map only as the last-resort fallback.
          </p>
          <p className="mt-1 text-xs text-muted" data-testid="outline-dem">
            Terrain: {s.dem.width} × {s.dem.height} cells at {num(s.dem.cellM, 0)} m ({num(s.dem.bytes / 1e6, 1)} MB, NAVD88),
            {s.dem.missing ? ` ${s.dem.missing} cells missing,` : ""} {s.rings} rings after smoothing; {s.droppedPatches}{" "}
            patches under the minimum dropped, {s.filledHoles} holes filled. Water surface = the traced channel bed (pits
            filled) + the desk depth at that distance downstream; ground must be under it and connected to the channel.
            Built {new Date(outline.state === "ready" ? outline.builtAt : "").toLocaleString()} <SavedNote id={dam.id} /> {terrainInfo(dam.outline?.source).attribution}
          </p>
        </>
      ) : null}
    </div>
  );
}

function PlssPanel({ lookup, plss, against, basis }: { lookup: FloodStrip | null; plss: PlssState; against: string; basis: string }) {
  const update = useDesk((s) => s.update);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (plss.state === "none") return null;
  const lookUp = async () => {
    if (!lookup) return;
    setBusy(true);
    setError(null);
    const asked = askedOf(activeDam(useDesk.getState()));
    try {
      const p = await fetchPlss(lookup);
      const at = landsOn(asked, activeDam(useDesk.getState()));
      if (at === "here") update({ plss: p });
      else if (at === "moved") setError("The dam or its location changed while the sections were looked up, so they were not saved. Look them up again.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const t = plss.state === "ready" ? plss.table : null;
  return (
    <div className="rounded-md border border-line bg-card p-4" data-testid="plss-panel">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg">PLSS sections the {against === "flood strip" ? "strip" : against} touches</h3>
        {plss.state !== "offline" ? (
          <button
            type="button"
            onClick={() => void lookUp()}
            disabled={busy}
            className="inline-flex h-10 items-center rounded-sm border border-line bg-paper px-3 text-sm text-ink disabled:opacity-50"
          >
            {busy ? "Looking up…" : t ? "Look up again" : "Look up PLSS sections"}
          </button>
        ) : null}
      </div>
      <p className="mt-1 text-xs text-muted" data-testid="plss-basis">Strip: {basis}.</p>
      {plss.message ? <p className="mt-1 text-sm text-muted" role="status">{plss.message}</p> : null}
      {error ? <p className="mt-1 text-sm text-amber" role="alert">{error}</p> : null}
      {t ? (
        <>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm" data-testid="plss-table">
              <thead className="text-left text-xs tracking-wide text-muted uppercase">
                <tr>
                  <th className="px-2 py-1">#</th>
                  <th className="px-2 py-1">Section</th>
                  <th className="px-2 py-1">Wet ac</th>
                  <th className="px-2 py-1">Deepest band</th>
                  <th className="px-2 py-1">km downstream</th>
                </tr>
              </thead>
              <tbody>
                {t.rows.map((r) => (
                  <tr key={r.id} className="border-t border-line">
                    <td className="px-2 py-1 tabular-nums">{r.order}</td>
                    <td className="px-2 py-1">{r.label}</td>
                    <td className="px-2 py-1 tabular-nums">{num(r.wetAc, 1)}</td>
                    <td className="px-2 py-1">{r.bandLabel}</td>
                    <td className="px-2 py-1 tabular-nums">
                      {num(r.fromKm, 2)}–{num(r.toKm, 2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted">
            {t.rows.length} sections, {num(t.listedAc, 1)} of the {against}&apos;s {num(t.stripAc, 1)} ac. Slivers under {SLIVER_AC} ac
            not listed: {t.sliversIgnored}
            {t.uncoveredAc >= SLIVER_AC ? `; ${num(t.uncoveredAc, 1)} ac of the ${against} lies outside every fetched section` : ""}.
            {against === "routed flood"
              ? ` ${(lookup?.properties as { disclaimer?: string } | undefined)?.disclaimer ?? ROUTED_LABEL}.`
              : against !== "flood strip"
                ? ` ${(lookup?.properties as { disclaimer?: string } | undefined)?.disclaimer ?? OUTLINE_LABEL}.`
                : basis.startsWith("the schematic")
                  ? " Approximate, and a dated last resort: the strip is the schematic desk valley, not a mapped flood extent — build the terrain inundation layer for the current method."
                  : ` Strip from ${basis}.`}{" "}
            Looked up{" "}
            {new Date(t.fetchedAt).toLocaleString()} and saved with this dam.
          </p>
          <p className="mt-1 text-xs text-muted">{PLSS_ATTRIBUTION}</p>
        </>
      ) : null}
    </div>
  );
}

const HAB_OPTIONS: [string, string][] = [
  ["", "Not classified (counted as habitable)"],
  ["yes", "Habitable"],
  ["no", "Not habitable"],
];

/**
 * Looks the structures up for `lookup` and saves them on the open record while it is still the dam, at the place, they
 * were asked for (refill.ts landsOn, which is returned). A record filled with another dam keeps its id: the first
 * dam's list was saved on it with its source, and a North Dakota dam was then screened on NSI structures.
 */
async function saveStructures(dam: DamRecord, lookup: FloodStrip, update: (p: Partial<DamRecord>) => void) {
  const asked = askedOf(dam);
  const c = await fetchStructures(dam, lookup);
  const now = activeDam(useDesk.getState());
  const at = landsOn(asked, now);
  if (at === "here") update(nd911LookupPatch(now, c));
  return at;
}

/** A home whose ground was asked for: by dam and place too, since two dams' floods can hold the same address. */
const padKey = (a: Asked, id: string) => `${a.id} ${a.site} ${id}`;

/**
 * 911 address points (NSI structures outside North Dakota): looked up on request, listed when inside the flood. On a
 * sample or hand-made dam they never change the screen on their own; "Add for review" makes receptor seeds the user
 * classifies, and "Remove" takes them away again. On a picked dam the ones inside are added here, again when a later
 * flood reaches more (nd911.ts).
 */
function Nd911Panel({
  dam,
  result,
  lookup,
  nd911,
}: {
  dam: DamRecord;
  result: ReturnType<typeof analyze>;
  lookup: FloodStrip | null;
  nd911: Nd911State;
}) {
  const update = useDesk((s) => s.update);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Picked dams: look the points up and add the ones inside the flood without a click (once for each box: a flood
  // that outgrows the saved box asks again, a failed lookup does not).
  const autoTried = useRef("");
  useEffect(() => {
    if (!lookup || busy || !wantsNd911Lookup(dam, nd911)) return;
    const box = `${dam.id} ${nd911Bbox(lookup).join(",")}`;
    if (autoTried.current === box) return;
    autoTried.current = box;
    setBusy(true);
    saveStructures(dam, lookup, update)
      // Not saved on the dam the record is now: asked again for that one, also when its box is the same.
      .then((at) => { if (at === "moved") autoTried.current = ""; })
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(false));
  }, [dam, nd911, lookup, busy, update]);
  useEffect(() => {
    const p = nd911AutoPatch(dam, nd911, result);
    if (p) update(p);
  }, [dam, nd911, result, update]);
  // Pads for the 911 seeds: ground at the point minus the channel bed at its station, from 3DEP (once per seed).
  const padTried = useRef(new Set<string>());
  useEffect(() => {
    const asked = askedOf(dam);
    const todo = padPoints(dam).filter((p) => !padTried.current.has(padKey(asked, p.id)));
    if (todo.length === 0) return;
    todo.forEach((p) => padTried.current.add(padKey(asked, p.id)));
    lookupPads(dam, result)
      .then((receptors) => {
        // Another dam is open, or fills this record: its ground is its own (the first dam's height stayed on a home
        // both floods hold, and that dam read Low). Dropped, and read again when this dam is back.
        const now = activeDam(useDesk.getState());
        if (landsOn(asked, now) !== "here") {
          todo.forEach((p) => padTried.current.delete(padKey(asked, p.id)));
          return;
        }
        if (receptors) update({ receptors: takePads(now.receptors, receptors) });
      })
      .catch((e) => {
        todo.forEach((p) => padTried.current.delete(padKey(asked, p.id)));
        setError((e as Error).message);
      });
  }, [dam, result, update]);
  if (nd911.state === "none") return null;
  const lookUp = async () => {
    if (!lookup) return;
    setBusy(true);
    setError(null);
    try {
      if ((await saveStructures(dam, lookup, update)) === "moved")
        setError("The dam or its location changed while the structures were looked up, so they were not saved. Look them up again.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const t = nd911.state === "ready" ? nd911.table : null;
  const w = structureWords(dam);
  const isNsi = w.short === "NSI";
  const seeds = new Map(dam.receptors.filter((r) => r.source === "nd911").map((r) => [r.id, r]));
  const addRows = (rows: Nd911Row[]) => update(nd911AddPatch(dam, rows, result, t));
  const remove = (ids?: string[]) => update(nd911LeaveOutPatch(dam, ids, t));
  const classify = (id: string, v: string) =>
    update({
      receptors: dam.receptors.map((r) => (r.id === id ? { ...r, habitable: v === "" ? undefined : v === "yes" } : r)),
    });
  const notAdded = t ? t.rows.filter((r) => !r.added) : [];
  const picked = pickedDam(dam);
  // Structures that hold the screen: inside the flood, not on the record, and not left out by the user (nd911Gap).
  const pending = t && picked && dam.nd911AutoAdded ? nd911Pending(dam, t) : [];
  // What the screen makes of them. It holds for them, unless it reads a run of record whose rasters are not loaded:
  // this list is then against the terrain layer or the desk strip, and the run's own flood was checked earlier.
  const pendingSaid = result.homesGap
    ? ", so the screen says so and does not read Low"
    : dam.resultsOfRecord && t
      ? `. The screen reads the ${dam.resultsOfRecord.label} run, whose own flood was checked for missing structures, while this list is against the ${t.against}`
      : "";
  // Pads left estimated because the terrain REQUEST failed (3DEP 502, timeout), as against no terrain at the point.
  const padRetry = padsToRetry(dam.receptors);
  const retryPads = () => {
    padRetry.forEach((r) => padTried.current.delete(padKey(askedOf(dam), r.id)));
    update({ receptors: resetFailedPads(dam.receptors) });
  };
  const btn = "inline-flex h-10 items-center rounded-sm border border-line bg-paper px-3 text-sm text-ink disabled:opacity-50";
  const small = "inline-flex h-9 items-center rounded-sm border border-line bg-paper px-2 text-xs text-ink";
  return (
    <div className="rounded-md border border-line bg-card p-4" data-testid="nd911-panel">
      {padRetry.length ? (
        <p className="mb-2 text-sm text-amber" role="alert" data-testid="nd911-pad-retry">
          The terrain request for {padRetry.length} structure{padRetry.length === 1 ? "'s" : "s'"} ground height failed ({padRetry[0].padNote?.replace(/^pad estimated: terrain request failed \((.*?)\);.*$/, "$1")}), so{" "}
          {padRetry.length === 1 ? "it sits" : "they sit"} on the channel bed (pad 0) and the screen holds at Review. This is not "no terrain at the point".{" "}
          <button type="button" className="underline" onClick={retryPads}>
            Look the pads up again
          </button>
        </p>
      ) : null}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg">{w.noun[0].toUpperCase() + w.noun.slice(1)} {t ? `inside the ${t.against}` : "near the strip"}</h3>
        {nd911.state !== "offline" ? (
          <button type="button" onClick={() => void lookUp()} disabled={busy} className={btn}>
            {busy ? "Looking up…" : t ? "Look up again" : `Look up ${w.noun}`}
          </button>
        ) : null}
      </div>
      {nd911.message ? (
        <p className="mt-1 text-sm text-muted" role="status">
          {nd911.message}
        </p>
      ) : null}
      {error ? (
        <p className="mt-1 text-sm text-amber" role="alert">
          {error}
        </p>
      ) : null}
      {t ? (
        <>
          <p className="mt-1 text-sm" data-testid="nd911-count">
            <span className="font-medium">{t.rows.length}</span> of {t.total} {isNsi ? "structures" : "address points"} in the
            looked-up box are inside the {t.against}.{" "}
            {picked
              ? "On this dam they are the structures the screen reads; one you remove stays out."
              : "They do not change the desk screen unless you add them for review."}
          </p>
          {pending.length > 0 ? (
            <div className="mt-2 text-sm text-amber" role="alert" data-testid="nd911-pending">
              {pending.length} of them {pending.length === 1 ? "is" : "are"} not on this record{pendingSaid}. The desk
              did not keep which structures were removed when this record was saved, so it does not add {pending.length === 1 ? "it" : "them"} by itself: add{" "}
              {pending.length === 1 ? "it" : "them"}, or{" "}
              <button type="button" className="underline" onClick={() => remove(pending.map((r) => seedId(r.nguid, r.lon, r.lat)))}>
                leave {pending.length === 1 ? "it" : `these ${pending.length}`} out
              </button>
              .
            </div>
          ) : null}
          {t.rows.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={btn} disabled={notAdded.length === 0} onClick={() => addRows(notAdded)}>
                Add all {notAdded.length || ""} as structures for review
              </button>
              <button type="button" className={btn} disabled={seeds.size === 0} onClick={() => remove()}>
                Remove {w.short} structures{seeds.size ? ` (${seeds.size})` : ""}
              </button>
            </div>
          ) : null}
          {t.rows.length > 0 ? (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm" data-testid="nd911-table">
                <thead className="text-left text-xs tracking-wide text-muted uppercase">
                  <tr>
                    <th className="px-2 py-1">#</th>
                    <th className="px-2 py-1">{isNsi ? "Structure" : "Address"}</th>
                    <th className="px-2 py-1">Depth band</th>
                    <th className="px-2 py-1">km downstream</th>
                    <th className="px-2 py-1">{isNsi ? "Occupancy" : "Place type"}</th>
                    <th className="px-2 py-1">For review</th>
                  </tr>
                </thead>
                <tbody>
                  {t.rows.map((r) => {
                    const id = seedId(r.nguid, r.lon, r.lat);
                    const seed = seeds.get(id);
                    return (
                      <tr key={id} className="border-t border-line align-top">
                        <td className="px-2 py-1 tabular-nums">{r.order}</td>
                        <td className="px-2 py-1">{r.address}</td>
                        <td className="px-2 py-1">{r.bandLabel}</td>
                        <td className="px-2 py-1 tabular-nums">{num(r.downstreamKm, 2)}</td>
                        <td className="px-2 py-1">{r.placeType || "—"}</td>
                        <td className="px-2 py-1">
                          {seed ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                aria-label={`Classify ${r.address}`}
                                className="h-9 rounded-sm border border-line bg-paper px-2 text-xs"
                                value={seed.habitable == null ? "" : seed.habitable ? "yes" : "no"}
                                onChange={(e) => classify(id, e.target.value)}
                              >
                                {HAB_OPTIONS.map(([v, l]) => (
                                  <option key={v} value={v}>
                                    {l}
                                  </option>
                                ))}
                              </select>
                              <button type="button" className={small} onClick={() => remove([id])}>
                                Remove
                              </button>
                            </div>
                          ) : (
                            <button type="button" className={small} onClick={() => addRows([r])}>
                              Add as structure
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
          <Help className="mt-2 text-xs text-muted" line={`Inside means within the ${t.against}'s depth bands. Looked up ${new Date(t.fetchedAt).toLocaleString()} and saved with this dam.`}>
            {isNsi
              ? "An NSI structure is a modelled record (USACE), not a survey: its occupancy, foundation height and day / night population are estimates to review."
              : "An address point marks an address, not a surveyed structure or floor height."} Added points become home seeds on the channel
            bed (pad 0 ft, the desk&apos;s deepest case) at their distance downstream, listed under &quot;Needs an
            engineer&apos;s call&quot; until you classify them.
          </Help>
          {isNsi ? (
            <p className="mt-1 text-xs text-muted">
              Fields kept: the NSI id, occupancy type and damage category, building type, stories, year built, foundation
              height and type, and the day / night population estimates. The NSI holds no address, owner or occupant name.{" "}
              {NSI_ATTRIBUTION}
            </p>
          ) : (
            <p className="mt-1 text-xs text-muted">
              Fields kept: the published address, unit, community, ZIP, county, place type and placement, and the NG911 site
              id. Not kept: {ND911_DROPPED_FIELDS.slice(0, 3).map((d) => d.field).join(", ")} (free text that can name people
              or businesses) and duplicate or record-keeping fields. {ND911_ATTRIBUTION}
            </p>
          )}
        </>
      ) : null}
      {!t && seeds.size > 0 ? (
        <div className="mt-2">
          <button type="button" className={btn} onClick={() => remove()}>
            Remove {w.short} structures ({seeds.size})
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The last QGIS screening for this dam (Absaraka desk test 2026-11-21): PARTIAL at its time limit, finished with no
 * class (not determined), failed, or finished with a preliminary class. The desk screen below is a separate thing.
 */
function ScreeningState({ dam }: { dam: DamRecord }) {
  const r = dam.screeningResult;
  if (!r) return null;
  const hold = screeningHold(dam);
  const when = new Date(r.at);
  const at = Number.isNaN(when.getTime()) ? "" : ` (${when.toLocaleString()})`;
  const figures = [r.areaAc != null ? `${Math.round(r.areaAc).toLocaleString()} ac wet` : null, r.maxDepthFt != null ? `max ${r.maxDepthFt.toFixed(1)} ft` : null].filter(Boolean).join(", ");
  return (
    <div
      className={"rounded-md border p-3 text-sm " + (hold ? "border-2 border-amber bg-sand" : "border-line bg-card")}
      role={hold ? "status" : undefined}
      data-testid="screening-state"
      data-state={hold ? hold.kind : "done"}
    >
      <p className="text-xs tracking-widest text-muted uppercase">QGIS screening (DamIT Screener){at}</p>
      <p className="mt-1 font-medium">{hold ? hold.text : `QGIS screening finished: preliminary ${r.label}`}</p>
      {figures ? <p className="text-muted">Screening flood so far: {figures}{hold?.kind === "partial" ? " (a lower bound: the flood had not finished spreading)" : ""}.</p> : null}
      {hold ? (
        <>
          <p className="mt-1 text-muted">
            Stays open until a screening finishes with a class. Next: give the screening a longer time limit,{" "}
            {r.reason === "time limit"
              ? "choose Boann as the screening flood engine (Run step, Advanced), "
              : ""}
            or import the model run on the Results step.
          </p>
          <details className="mt-1 text-xs text-muted">
            <summary className="cursor-pointer">Details</summary>
            The time limit is the desk&apos;s DAMIT_SCREENING_TIMEOUT_S setting (seconds), read when the desk starts.
          </details>
        </>
      ) : null}
    </div>
  );
}

function ScreenStep({ dam, result: deskResult }: { dam: DamRecord; result: ReturnType<typeof analyze> }) {
  const update = useDesk((s) => s.update);
  const { result, ref } = useAnalysisOfRecord(dam, deskResult);
  return (
    <section className="space-y-4">
      {/* The classification summary is the Results step's first view now, so it is not repeated above the desk screen. */}
      <ScreeningState dam={dam} />
      <div className="rounded-md border border-line bg-card p-4">
        <p className="text-xs tracking-widest text-muted uppercase" data-testid="screen-source">
          {ref ? `Schematic preview on the source of record: ${ref.label}` : "Desk screen: schematic preview"} (ND / ACER TM 11
          desk rules, not the DamIT classification)
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <LevelBadge level={result.screen.level} label={result.screen.label} />
          <p className="max-w-lg text-sm text-muted">
            ND rules on the ACER TM 11 depth-velocity charts: a home in the high-danger zone reads High; in the judgment
            zone it reads {result.screen.judgmentAsProbable ? "High (flagged; old option)" : "Medium by rule"}; any wet home reads at
            least Medium (economic loss); roads by AADT and class. Barns and sheds do not count.
            {result.screen.acerLevel ? ` Worst TM 11 zone: ${result.screen.acerLevel}.` : ""}
          </p>
        </div>
        <NidHazardLine dam={dam} />
        {result.screen.classOfRecord || dam.sampleNote ? (
          <div className="mt-3 rounded-sm border border-line bg-sand p-3 text-sm">
            {result.screen.classOfRecord ? (
              <p>
                <span className="font-medium">Class of record: {result.screen.classOfRecord}.</span> The desk screen above
                ({result.screen.label}) is not the class of record.
              </p>
            ) : null}
            {dam.sampleNote ? <p className="mt-1 text-muted">{dam.sampleNote}</p> : null}
          </div>
        ) : null}
        <div className="mt-3 max-w-xs">
          <SelectField
            label="Judgment zone"
            value={dam.judgmentAsProbable === true ? "high" : "medium"}
            options={[
              ["medium", "Medium by rule (default)"],
              ["high", "Count as probable loss of life (High, old option)"],
            ]}
            onChange={(v) => update({ judgmentAsProbable: v === "high" })}
          />
        </div>
        <ul className="mt-4 space-y-2 text-sm">
          {result.screen.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        {result.screen.judgment.length > 0 ? (
          <div className="mt-4 rounded-sm bg-sand p-3 text-sm">
            <p className="font-medium">Needs an engineer&apos;s call</p>
            <ul className="mt-1 space-y-1">
              {result.screen.judgment.map((j) => (
                <li key={j}>{j}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      <ReceptorTable result={result} />
    </section>
  );
}

function ReportStep({ dam, result: deskResult, part }: { dam: DamRecord; result: ReturnType<typeof analyze>; part: ReportPart }) {
  const { result, ref, label } = useAnalysisOfRecord(dam, deskResult);
  const online = useOnline();
  const outline = useMemo(() => outlineState(dam, deskResult, online), [dam, deskResult, online]);
  const layer = layerOfRecord(dam, result, outline);
  const terrain = ref ? null : terrainAreaOfRecord(layer, outline);
  const update = useDesk((s) => s.update);
  const view = useRef<HTMLElement>(null);
  // The inventory pull dates for the Report's age line, only for a record that came from the inventories.
  const { data: nd } = useNidData(Boolean(dam.nidId || dam.nidRef));
  const bundles = nd ? { nidFetchedUtc: nd.nidSource.fetchedUtc, state: nd.state } : undefined;
  const classifyAlg = useClassifyAlg();
  // The rule the class is judged by, chosen before Run (layout 2026-12-30: it was the last block of the Report step,
  // 7,000 px below the Run button that uses it). One line, the whole choice under it.
  const rules = (
    <details className="mb-3 rounded-sm border border-line p-3" data-testid="run-rules">
      <summary className="cursor-pointer text-sm font-medium">
        Rules: <span className="font-normal">{classifyAlg === "damit:classify" ? choiceText(damChoice(dam)) : `${classifyAlg}'s own rules (North Dakota REG_05.2026 and ACER TM 11)`}</span>{" "}
        <span className="font-normal text-water underline">Change…</span>
      </summary>
      <div className="mt-3">
        <ClassificationPanel dam={dam} level={result.screen.level} update={update} />
      </div>
    </details>
  );
  return (
    <section ref={view} className="space-y-4" data-part={part}>
      {/* The run panel stays mounted on all three parts of the step, so a job asked for from another part (the
          palette, a Fix…) still starts and the panel keeps its place. Only the Run step shows it. */}
      <div hidden={part !== "run"}>
        <PluginPanel dam={dam} result={result} rules={rules} />
      </div>
      {part === "class" ? (
        <>
          <ReviewSummary dam={dam} result={result} where="report" />
          <ClassifyReceptorsPanel dam={dam} result={result} where="report" />
          <StructureReview dam={dam} result={result} />
        </>
      ) : null}
      {part === "report" ? (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-xs tracking-widest text-muted uppercase">Read from this desk</p>
              <h2 className="text-2xl">
                {dam.name}
                {dam.nid?.trim() ? <span className="text-muted"> ({dam.nid})</span> : null}
              </h2>
              <p className="text-sm text-muted">
                {dam.county ? `${dam.county} · ` : ""}
                {result.breach.label} · {result.flood.engineLabel}
              </p>
              <p className="text-sm" data-testid="report-source">
                Source of record: <span className="font-medium">{label}</span>
                {ref
                  ? ` (imported ${ref.importedAt.slice(0, 10)}; ${ref.files.join(", ")}). ${result.flood.receptors.length ? "Depths, wet area, velocities and the screen are from this run" : "Depth, wet area and velocity are from this run, and no receptor is screened on it"}; breach and hydrograph are the desk's.`
                  : terrain
                    ? ` (${terrain.label}). The schematic strip is the fallback.`
                    : " (schematic valley). Import a model run on the Results step to use it instead."}
              </p>
              {ref?.warnings.length ? (
                <ul className="mt-1 list-disc pl-5 text-xs text-amber">
                  {ref.warnings.map((w, i) => (
                    <li key={`run-${i}`}>{w}</li>
                  ))}
                </ul>
              ) : null}
            </div>
            <div className="flex flex-col items-end gap-2">
              <StudyReportButton dam={dam} result={result} sourceLabel={label} runOfRecord={ref} terrain={terrain} />
              <ViewExport target={view} kind="report" dam={dam} result={result} terrain={terrain} run={ref ? label : null} />
            </div>
          </div>
          <HazardLead dam={dam} result={result} />
          <AoiNote flood={result.flood} />
          <PaperReport
            dam={dam}
            result={result}
            source={label}
            runWarnings={ref?.warnings ?? []}
            bundles={bundles}
            terrain={terrain}
            modelRun={ref != null}
          />
          <ExportPanel dam={dam} result={result} desk={deskResult} />
          {dam.nidId ? <SourcesNote dam={dam} /> : null}
        </>
      ) : null}
    </section>
  );
}

/**
 * The Report's lead: the class damit:classify gave the downstream receptors with the chosen preset or custom methods.
 * The desk screen is shown under it only as a schematic preview (ND / ACER TM 11 desk rules), never as that class.
 */
function HazardLead({ dam, result }: { dam: DamRecord; result: ReturnType<typeof analyze> }) {
  const profile = useProfile((s) => s.profile);
  const classifyAlg = useClassifyAlg(dam.hazardResult);
  const lead = useMemo(() => reportLead(dam, result, profile), [dam, result, profile]);
  const tone = lead.incomplete
    ? "border-2 border-amber bg-sand"
    : lead.kind === "hazard"
      ? "border-water bg-card"
      : lead.kind === "stale"
        ? "border-amber bg-sand"
        : "border-line bg-sand";
  return (
    <div
      className={`rounded-md border p-4 ${tone}`}
      data-testid="hazard-lead"
      data-kind={lead.kind}
      data-incomplete={lead.incomplete ? "true" : undefined}
      role={lead.incomplete ? "alert" : undefined}
    >
      <p className="text-xs tracking-widest text-muted uppercase">Downstream consequences, judged by the chosen jurisdiction</p>
      <h3 className="mt-1 text-xl">{lead.title}</h3>
      <ul className="mt-2 space-y-1 text-sm">
        {lead.lines.map((l) => (
          <li key={l} className="break-words">
            {l}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted">{screenAgainstChoice(result.screen.level, damChoice(dam), classifyAlg)}</p>
    </div>
  );
}


/**
 * The run panel's job state (one job at a time, kept across dam switches and step changes). The fields the user sets
 * are in run-store.ts: the work folder and DEM units for the whole desk, the rest per dam (run setup 2026-12-01).
 */
const handoff = {
  log: "No DamIT plugin has been started.",
  /** What the desk filled in itself (handoff-fill.ts) for this dam, as a one-line note. */
  autoNote: "",
  autoFor: "",
  /** A screening that ended with a partial (time-limited) preliminary result: shown above the log. */
  warning: "",
  busy: false,
  job: "",
  /** The running job's plain label and when it started (ms), for the elapsed-time line. */
  label: "",
  startedAt: 0,
  /** The running job's progress as the server reads it from the plugin's output (desktop/damit_desktop/progress.py). */
  progress: null as JobProgress | null,
  /** What this kind of job took on this computer before (desktop/damit_desktop/jobtimes.py), or null. */
  estimate: null as JobEstimate | null,
  /** The last finished job, for the banner at the top of the panel: null until one finishes. */
  done: null as {
    label: string;
    ok: boolean;
    cancelled: boolean;
    partial: boolean;
    secs: number;
    /** run_model's warnings (a datum the Runner assumes, a typed duration the CLI cannot take, …). */
    warnings: string[];
    /** A flood model stopped on a missing engine: the problem and the job that fixes it (qgis_run run_model). */
    engineProblem: string;
    fix: string;
    /** The job's request path, the dam it ran for (desk id and name), its dam folder and work folder. */
    path: string;
    damId: string;
    damName: string;
    /** How often that record had been filled with another dam when the job ended (results-store.ts fillOf): once it is
     * filled again, this job's run is no longer the record's dam's. */
    fill: number;
    folder: string;
    work: string;
    /** What went wrong in plain words and its fix (job-errors.ts), for a job that did not finish well. */
    failure: Failure | null;
    /** A Re-run from step N: where the earlier outputs went. */
    previous: string;
  } | null,
  /** The Run chain (write folder → screening → flood model → classify) for one dam, while and after it runs. */
  chain: null as { damId: string; steps: ChainStep[]; running: boolean } | null,
};
let handoffTimer = 0;

/** Whichever run panel is on screen: it re-renders and re-checks engines / the work folder when a job ends. No-ops
 * while no panel is mounted (the job keeps polling; its results go to its dam). */
const panelHooks = {
  bump: () => {},
  enginesChanged: () => {},
  workChanged: () => {},
  needsPackage: (_job: EngineJob) => {},
};

/** A classify job's choice and receptor keys, which tie its class to the choice and receptors it ran with. */
type RanCtx = { damId: string; choiceKey: string; receptorKey: string; choiceText: string };

/** The keys for a dam as it is now (a job reattached after a reload has none from its start). */
function ranNow(damId: string): RanCtx | null {
  const d = useDesk.getState().dams.find((x) => x.id === damId);
  if (!d) return null;
  try {
    const receptors = classifyReceptors(d, analyze(d));
    return { damId, choiceKey: choiceKey(damChoice(d)), receptorKey: receptorKey(receptors), choiceText: choiceText(damChoice(d)) };
  } catch {
    return null;
  }
}

type PollCtx = {
  path: JobPath;
  /** The desk's id of the dam the job started for: its results are saved there, whichever dam is open. */
  damId: string;
  damName: string;
  screen: boolean;
  review: ReturnType<typeof takePendingReview>;
  ran: RanCtx | null;
  classify: boolean;
  resolve: (end: JobEnd) => void;
};

function hazardFrom(c: Record<string, unknown>, ran: RanCtx): NonNullable<DamRecord["hazardResult"]> {
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  return {
    suggestedClass: String(c.suggestedClass),
    ordinal: c.ordinal == null ? null : String(c.ordinal),
    genericLabel: str(c.genericLabel),
    report: str(c.report),
    gpkg: str(c.gpkg),
    ranPreset: str(c.ranPreset),
    ranPresetLabel: str(c.ranPresetLabel),
    ranMode: str(c.ranMode),
    driving: parseDriving(c.driving),
    hits: parseHits(c.hits),
    hitsTotal: typeof c.hitsTotal === "number" ? c.hitsTotal : undefined,
    warnings: typeof c.warnings === "number" ? c.warnings : 0,
    layers: (c.layers as Record<string, number>) ?? {},
    impacted: (c.impacted as Record<string, number>) ?? {},
    wetStructures: typeof c.wetStructures === "number" ? c.wetStructures : null,
    skipped: typeof c.skipped === "number" ? c.skipped : 0,
    complete: typeof c.complete === "boolean" ? c.complete : null,
    notChecked: (c.notChecked as Record<string, string>) ?? {},
    layerSources: (c.layerSources as Record<string, string>) ?? {},
    railTrainsLookup: str(c.railTrainsLookup),
    ruling: parseRuling(c.ruling),
    source: str(c.source),
    depthRaster: str(c.depthRaster),
    tm11Class: str(c.tm11Class),
    classifiedAt: new Date().toISOString(),
    choiceKey: ran.choiceKey,
    receptorKey: ran.receptorKey,
    choiceText: ran.choiceText,
  };
}

/**
 * Poll one job until it ends (module level, so it outlives the run panel: switching dams or steps does not stop it).
 * Its results are saved to the dam it started for (the server's job record carries that id), whichever dam is open.
 */
function pollJob(jobId: string, ctx: PollCtx): void {
  const { path } = ctx;
  if (handoffTimer) window.clearInterval(handoffTimer);
  let failures = 0; // polls that failed in a row (job-poll.ts)
  // Stop polling and close the job as failed, `line` (job-poll.giveUpLine) saying why under its log.
  const giveUp = (line: string) => {
    window.clearInterval(handoffTimer);
    handoffTimer = 0;
    handoff.busy = false;
    handoff.job = "";
    handoff.log = `${handoff.log}\n\n${line}`;
    handoff.done = {
      label: handoff.label || (JOB_LABEL[path] ?? path),
      ok: false,
      cancelled: false,
      partial: false,
      secs: Math.round((Date.now() - handoff.startedAt) / 1000),
      warnings: [],
      engineProblem: "",
      fix: "",
      path,
      damId: ctx.damId,
      damName: ctx.damName,
      fill: fillOf(ctx.damId),
      folder: "",
      work: "",
      failure: null,
      previous: "",
    };
    jobFinished(path, null);
    panelHooks.bump();
    ctx.resolve({ ok: false, cancelled: false, partial: false, found: null });
  };
  handoffTimer = window.setInterval(async () => {
    let found;
    try {
      found = await (await fetch(`/api/job?id=${jobId}`, { headers: crestApiHeaders() })).json();
    } catch {
      // One failed poll is not a lost job (#82): the desk server may be busy under the model, or the machine just
      // woke. Keep polling (the job's results are saved from this loop) and give it up only after a run of failures.
      const failed = pollFailure(failures);
      failures = failed.failures;
      if (failed.lost) giveUp(giveUpLine("no-answer"));
      return;
    }
    if (handoff.job !== jobId) return;
    failures = 0;
    try {
      const forDam = typeof found.damId === "string" && found.damId ? found.damId : ctx.damId;
      const save = useDesk.getState().updateDam;
      handoff.log = String(found.log || "");
      handoff.progress = parseJobProgress(found.progress);
      handoff.estimate = parseJobEstimate(found.estimate);
      if (found.done && found.partial && typeof found.warning === "string") handoff.warning = found.warning;
      if (found.done && ctx.screen) save(forDam, { screeningResult: screeningOutcome(found) });
      // A save that wrote nothing leaves no outcome, so the review screen says the save did not finish.
      if (found.done && ctx.review && !found.review) useReviewOutcome.getState().set(null);
      if (found.done && ctx.review && found.review) {
        const outcome = parseOutcome(found.review);
        if (outcome && (outcome.written || outcome.cleared || outcome.judgmentWritten)) clearReviewDrafts(ctx.review.gpkg);
        if (outcome) useReviewOutcome.getState().set({ ...outcome, damId: forDam });
        // The rule a reclassify used stays with the dam, so the next Classify keeps it (handoffDam sends habitableRule).
        if (outcome?.rule && found.ok) save(forDam, { habitableRule: outcome.rule === "reviewed" ? "reviewed" : "legacy" });
      }
      if (found.done && ctx.classify && found.ok && found.classification?.suggestedClass) {
        const ran = ctx.ran ?? ranNow(forDam);
        if (ran) save(ran.damId, { hazardResult: hazardFrom(found.classification as Record<string, unknown>, ran) });
      }
      if (found.done) {
        window.clearInterval(handoffTimer);
        handoffTimer = 0;
        handoff.busy = false;
        handoff.job = "";
        const ok = Boolean(found.ok);
        const cancelled = Boolean(found.cancelled);
        const extra = [found.engineProblem, found.warning].filter((x) => typeof x === "string").join("\n");
        handoff.done = {
          label: handoff.label || (JOB_LABEL[path] ?? path),
          ok,
          cancelled,
          partial: Boolean(found.partial),
          secs: Math.round((Date.now() - handoff.startedAt) / 1000),
          warnings: Array.isArray(found.warnings) ? found.warnings.map(String) : [],
          engineProblem: typeof found.engineProblem === "string" ? found.engineProblem : "",
          fix: typeof found.fix === "string" ? found.fix : "",
          path,
          damId: forDam,
          damName: typeof found.damName === "string" && found.damName ? found.damName : ctx.damName,
          fill: fillOf(forDam),
          folder: typeof found.folder === "string" ? found.folder : "",
          work: typeof found.work === "string" ? found.work : "",
          failure: ok || cancelled ? null : explainFailure(handoff.log, extra),
          previous: typeof found.previous === "string" ? found.previous : "",
        };
        jobFinished(path, found);
        // Engines changed (an Install / Locate, or Check QGIS hand-off tested them again): ask again.
        if (path === "/api/check" || path.startsWith("/api/engines/")) panelHooks.enginesChanged();
        if (found.needs === "package" && path.startsWith("/api/engines/install_")) panelHooks.needsPackage(path.slice("/api/engines/".length) as EngineJob);
        if (path === "/api/folder" || path === "/api/screen" || path === "/api/rerun_from") panelHooks.workChanged();
        panelHooks.bump();
        ctx.resolve({ ok, cancelled, partial: Boolean(found.partial), found });
      }
    } catch (exc) {
      // The server answered; the desk could not take the answer in (a result it cannot read). Not a lost contact, so
      // no retries: re-running this block every second would repeat its saves and then blame a server that answered.
      giveUp(giveUpLine("bad-answer", exc instanceof Error ? exc.message : String(exc)));
    }
  }, 1000);
}

let reattachAsked = false;

/**
 * After a reload: a job still running on the desk server (GET /api/jobs) is taken up again (progress, log, Cancel)
 * instead of being forgotten. The Run chain's later steps do not start by themselves after a reload.
 */
/**
 * Check QGIS hand-off without the run panel on screen (the start page, the Getting started line, and once by itself
 * on a desk that has never passed it). It runs no dam and writes nothing; its result goes where every check's does
 * (job-status.ts, the status bar, the run panel's QGIS row).
 */
async function quietCheck(profile: DeskProfile): Promise<void> {
  if (!hasDesktopServer()) return;
  await reattachRunningJob();
  if (handoff.busy) return;
  const path: JobPath = "/api/check";
  if (handoffTimer) window.clearInterval(handoffTimer);
  handoff.busy = true;
  handoff.log = "Starting…\n";
  handoff.warning = "";
  handoff.label = JOB_LABEL[path] ?? path;
  handoff.startedAt = Date.now();
  handoff.progress = null;
  handoff.estimate = null;
  handoff.done = null;
  jobStarted(path, null);
  panelHooks.bump();
  const failed = (line: string, noServer = false) => {
    handoff.busy = false;
    handoff.log = line;
    if (noServer) jobNoServer();
    else jobFinished(path, { ok: false });
    panelHooks.bump();
  };
  let response: Response;
  try {
    response = await fetch(path, { method: "POST", headers: crestApiHeaders(true), body: JSON.stringify({ profile, work: useRunStore.getState().work }) });
  } catch {
    return failed("This page has no DamIT Desk server, so QGIS was not checked.", true);
  }
  try {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const job = (await response.json()) as { id?: string };
    if (!job.id) throw new Error("no job id");
    handoff.job = job.id;
    pollJob(job.id, { path, damId: "", damName: "", screen: false, review: null, ran: null, classify: false, resolve: () => {} });
  } catch (e) {
    failed(`The DamIT Desk server did not start the check: ${(e as Error).message}`);
  }
}

async function reattachRunningJob(): Promise<void> {
  if (reattachAsked || handoff.busy || !hasDesktopServer()) return;
  reattachAsked = true;
  try {
    const r = await fetch("/api/jobs", { headers: crestApiHeaders() });
    if (!r.ok) return;
    const j = reattachJob(parseJobs(await r.json()));
    if (!j || handoff.busy) return;
    const path = KIND_PATH[j.kind] as JobPath;
    const snap = await (await fetch(`/api/job?id=${j.id}`, { headers: crestApiHeaders() })).json();
    if (snap?.done || handoff.busy) return;
    handoff.busy = true;
    handoff.job = j.id;
    handoff.label = JOB_LABEL[path] ?? j.kind;
    handoff.startedAt = j.startedAt ? j.startedAt * 1000 : Date.now();
    handoff.log = `${String(snap?.log || "")}\n(The desk was reloaded; it took up this ${handoff.label} for ${j.damName || "a dam"} again.)\n`;
    handoff.done = null;
    jobStarted(path, j.damId || null);
    pollJob(j.id, {
      path,
      damId: j.damId,
      damName: j.damName,
      screen: path === "/api/screen" || path === "/api/rerun_from",
      review: null,
      ran: null,
      classify: path === "/api/classify" || path === "/api/review",
      resolve: () => {},
    });
    panelHooks.bump();
  } catch {
    /* no server answer: nothing to take up */
  }
}

type JobPath =
  | "/api/screen"
  | "/api/rerun_from"
  | "/api/model"
  | "/api/storm"
  | "/api/river"
  | "/api/folder"
  | "/api/layers"
  | "/api/classify"
  | "/api/check"
  | "/api/data"
  | "/api/pmp"
  | "/api/finder"
  | "/api/review"
  | `/api/engines/${EngineJob}`;

type JobEnd = { ok: boolean; cancelled: boolean; partial: boolean; found: Record<string, unknown> | null };

/** The algorithm ids the desktop server will call (GET /api/handoff): DamIT defaults or the user's overrides. */
type HandoffInfo = {
  algorithms: Record<string, string>;
  sources: Record<string, string>;
  problems: string[];
  cli: string | null;
  /** The folder a blank Work folder field means (DAMIT_WORK, else ~/DamITDams), from the desk server. */
  work?: string;
  /** One-line notices from the desk server (the first-start copy of the old DamIT Crest settings folder). */
  notices?: string[];
  /** The suite's QGIS launcher for this profile is there: Open in QGIS is offered. */
  qgisLauncher?: boolean;
};
/** The server's answer per desk profile: the ND profile hands off to the DWR DamSafety plugins (profile.py). */
const handoffInfos: Partial<Record<DeskProfile, HandoffInfo>> = {};

/** Shown until the desktop server answers (or in a page with no server): the compiled-in DamIT defaults. */
const DEFAULT_ALGS: Record<DeskProfile, Record<string, string>> = { us: { ...DEFAULT_ALGORITHMS }, nd: { ...ND_ALGORITHMS } };

/** The dam the run panel last showed (typed raster paths are checked when it changes). */
const lastPanelDam = { id: "" };

const PROFILE_TAG: Record<DeskProfile, string> = { nd: "ND · DWR DamSafety plugins", us: "US · DamIT plugins" };

/**
 * Run (run setup, field test 2026-12-01): at the top of the Export & Hand-off tab. The readiness checklist (QGIS &
 * profile, Engines, Dam, Terrain, Model, Output: green / amber / red, each with its Fix), the Model panel, one Run that
 * writes the folder, screens, runs the flood model and classifies in turn, and the single steps and the other plugin
 * tools folded under it.
 */
function PluginPanel({ dam, result, rules }: { dam: DamRecord; result: ReturnType<typeof analyze>; rules: ReactNode }) {
  const [, bump] = useState(0);
  const profile = useProfile((s) => s.profile);
  const handoffInfo = handoffInfos[profile] ?? null;
  const update = useDesk((st) => st.update);
  const setStep = useDesk((st) => st.setStep);
  const work = useRunStore((s) => s.work);
  const demUnits = useRunStore((s) => s.demUnits);
  const legacyDem = useRunStore((s) => s.legacyDem);
  const from = useRunStore((s) => s.from);
  const saved = useRunStore((s) => s.fields[dam.id]);
  const f = saved ?? DEFAULT_RUN_FIELDS;
  // Raster paths from another dam's folder, flagged when this dam became the active one (Keep / Clear; Run clears).
  const flagged = useRunStore((s) => s.foreign[dam.id]);
  const foreign = useMemo(() => unansweredRasters(f, flagged), [f, flagged]);
  const set = useCallback((patch: Partial<RunFields>) => setRunFields(dam.id, patch), [dam.id]);
  const check = useJobStatus((s) => s.check);
  const [server, setServer] = useState(false);
  useEffect(() => setServer(hasDesktopServer()), []);
  const [enginesTick, setEnginesTick] = useState(0);
  const [demTick, setDemTick] = useState(0);
  const [workTick, setWorkTick] = useState(0);
  const engines = useEngines(profile, enginesTick);
  const demState = useDemSource();
  const terrain: TerrainChoice = !demState || demState.kind === "unavailable" ? { kind: "unavailable" } : demState.kind === "local" ? { kind: "local", path: demState.path } : { kind: "3dep" };
  const crestFt = Number.isFinite(result.datum.crestNavdFt) ? result.datum.crestNavdFt : Number.isFinite(dam.crestFt) ? dam.crestFt : null;
  const at = damLocation(dam);
  const demCheck = useDemCheck(terrain.kind === "local" ? terrain.path : null, at?.lat, at?.lon, crestFt, demTick);
  const workCheck = useWorkCheck(work, workTick);
  const windows = useWindows();
  const [dlOpen, setDlOpen] = useState(false);
  /** One line under the result banner: Open folder / Open in QGIS / Import this run outcomes. */
  const [runNote, setRunNote] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  // Install / Locate: the path box (Locate…), the ANUGA confirm with its size, the suite package folder a job asked for.
  const [engineUi, setEngineUi] = useState<{ locate: EngineJob | null; path: string; confirmAnuga: boolean; needsPackage: EngineJob | null; pkg: string }>({
    locate: null,
    path: "",
    confirmAnuga: false,
    needsPackage: null,
    pkg: "",
  });
  useEffect(() => {
    const id = window.setInterval(() => {
      if (handoff.busy) bump((n) => n + 1);
    }, 500);
    return () => window.clearInterval(id);
  }, []);
  // The job poller (module level, it outlives this panel) tells the panel on screen when a job ends.
  useEffect(() => {
    panelHooks.bump = () => bump((n) => n + 1);
    panelHooks.enginesChanged = () => setEnginesTick((n) => n + 1);
    panelHooks.workChanged = () => setWorkTick((n) => n + 1);
    panelHooks.needsPackage = (job) => setEngineUi((u) => ({ ...u, needsPackage: job }));
    void reattachRunningJob();
    return () => {
      panelHooks.bump = () => {};
      panelHooks.enginesChanged = () => {};
      panelHooks.workChanged = () => {};
      panelHooks.needsPackage = () => {};
    };
  }, []);
  // Typed paths do not leak across dams (field test 2026-12-01; gentler 2026-12-01): when the active dam changed since
  // the panel last showed one, this dam's raster paths that are not inside its own dam folder (<work>/dams/<id>) are
  // flagged, not cleared: the panel asks "Depth raster is from another dam (<folder>): Keep / Clear", the Run
  // checklist shows it amber, and Classify clears an unanswered one before it runs.
  useEffect(() => {
    if (lastPanelDam.id === dam.id) return;
    const changed = lastPanelDam.id !== "";
    lastPanelDam.id = dam.id;
    if (!changed) return;
    // Its own folder is never <work>/dams/NEW (run-jobs.ts damFolderKeys): an older desk filed every dam whose NID box
    // said NEW there, so a path in it is asked about too.
    setForeignRasters(dam.id, flagOf(foreignRasters(runFields(dam.id), damFolderKeys({ id: dam.id, nid: dam.nid, nidId: dam.nidId }))));
  }, [dam.id, dam.nid, dam.nidId]);
  useEffect(() => {
    if (handoffInfos[profile] || !hasDesktopServer()) return;
    let live = true;
    fetch(`/api/handoff?profile=${profile}`, { headers: crestApiHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((info: HandoffInfo | null) => {
        if (live && info && info.algorithms) {
          handoffInfos[profile] = info;
          bump((n) => n + 1);
        }
      })
      .catch(() => {
        /* no desktop server: the defaults are shown */
      });
    return () => {
      live = false;
    };
  }, [profile]);
  // Auto-fill (Absaraka desk test 2026-11-21): the imported run's rasters (found by name on this computer by the desk
  // server) and a rail lookup CSV go into this dam's blank fields; typed values are never replaced. The DEM is the
  // desk's terrain choice now, so it is not filled here.
  const runFiles = dam.resultsOfRecord?.files ?? [];
  const runKeyText = runFiles.join("|");
  const runLabel = dam.resultsOfRecord?.label ? `the imported ${dam.resultsOfRecord.label} run` : "the imported run";
  const autofill = useCallback(async () => {
    if (!hasDesktopServer() || handoff.busy) return;
    // The search takes up to half a minute. Its answer is this dam's only while the record is not filled with another
    // dam (it keeps its id) and names the same run: the first dam's depth raster would be classified as the second's.
    const asked = `${dam.id} ${fillOf(dam.id)}`;
    if (handoff.autoFor !== asked) handoff.autoNote = "";
    handoff.autoFor = asked;
    const names = runFiles.map((x) => x.split(/[\\/]/).pop() ?? x).join(",");
    try {
      const r = await fetch(`/api/handoff/autofill?names=${encodeURIComponent(names)}`, { headers: crestApiHeaders() });
      if (!r.ok) return;
      const auto = (await r.json()) as Autofill;
      const now = useDesk.getState().dams.find((d) => d.id === dam.id);
      if (handoff.autoFor !== asked || `${dam.id} ${fillOf(dam.id)}` !== asked || (now?.resultsOfRecord?.files ?? []).join("|") !== runKeyText) return;
      const plan = fillPlan({ ...runFields(dam.id), dem: "terrain choice" }, runFiles, auto, runLabel);
      const { dem: _dem, ...fill } = plan.set;
      void _dem;
      if (Object.keys(fill).length) setRunFields(dam.id, fill);
      const missing = plan.unresolved.length
        ? ` Not found on this computer: ${plan.unresolved.join(", ")} (put the run folder under the work folder or a DEM folder the desk reads, or use Choose…).`
        : "";
      if (plan.note || missing) handoff.autoNote = (plan.note ?? "") + missing;
      bump((n) => n + 1);
    } catch {
      /* no server answer: the fields stay as they are */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runKeyText stands for runFiles
  }, [dam.id, runKeyText, runLabel]);
  useEffect(() => {
    void autofill();
  }, [autofill]);
  const algs = handoffInfo?.algorithms ?? DEFAULT_ALGS[profile];
  const online = useOnline();
  const strip = useMemo(() => floodStrip(dam, result), [dam, result]);
  const plss = useMemo(() => plssState(dam, strip.strip, online), [dam, strip.strip, online]);
  const files = useMemo(() => {
    const out: Record<string, string> = {};
    const root = (dam.nid || dam.id).toLowerCase().replace(/[^a-z0-9]/g, "_").replace(/^_+/, "") || "dam";
    try {
      const pkg = generateLisfloodPackage(dam, result.breach.series, {
        cellSizeM: dam.lisflood?.cellSizeM,
        pointX: dam.lisflood?.pointX,
        pointY: dam.lisflood?.pointY,
      });
      out[`${root}.par`] = pkg.par;
      out[`${root}.bci`] = pkg.bci;
      out[`${root}.bdy`] = pkg.bdy;
    } catch {
      /* the package stays out of the folder when the desk cannot build it */
    }
    if (strip.strip) {
      const table = plss.state === "ready" ? plss.table : null;
      out["flood_strip.geojson"] = exportFloodStripGeoJsonWithPlss(strip.strip, table);
      out["flood_strip.kml"] = exportFloodStripKmlWithPlss(strip.strip, table);
      if (table) out["plss.csv"] = exportPlssCsv(table);
    }
    return out;
  }, [dam, result.breach.series, strip.strip, plss]);

  /** Start one job and resolve when it ends (the Run chain awaits each step). */
  const start = useCallback(
    (path: JobPath, extra?: Record<string, unknown>): Promise<JobEnd> =>
      new Promise<JobEnd>((resolve) => {
        void (async () => {
          // Structure Review's Save and re-run: the decisions the review screen left for this dam (structure-review.ts).
          const review = path === "/api/review" ? takePendingReview(dam.id) : null;
          if (path === "/api/review" && !review) return resolve({ ok: false, cancelled: false, partial: false, found: null });
          // Save and re-run classifies again, with the same rasters and receptors as Classify.
          const classifying = path === "/api/classify" || path === "/api/review";
          // A raster path from another dam that nobody kept is cleared now (the default answer is Clear).
          const unanswered = classifying ? unansweredRasters(runFields(dam.id), useRunStore.getState().foreign[dam.id]) : [];
          if (unanswered.length) {
            setRunFields(dam.id, clearPatch(unanswered));
            setForeignRasters(dam.id, {});
          }
          const fields = runFields(dam.id);
          const runStore = useRunStore.getState();
          if (handoffTimer) window.clearInterval(handoffTimer);
          handoff.busy = true;
          handoff.log = unanswered.length
            ? `Cleared before the run (not kept for this dam): ${unanswered.map((u) => foreignText(u)).join("; ")}.\nStarting…\n`
            : "Starting…\n";
          handoff.warning = "";
          handoff.label = JOB_LABEL[path] ?? path;
          handoff.startedAt = Date.now();
          handoff.progress = null;
          handoff.estimate = null;
          handoff.done = null;
          jobStarted(path, dam.id);
          bump((n) => n + 1);
          // Classify: the downstream receptors (and downstream area) go to damit:classify, so the chosen preset or custom
          // methods judge them. The keys tie the result to this choice and these receptors.
          const receptors = classifying ? classifyReceptors(dam, result) : undefined;
          // The screening's outcome is kept with the dam it ran for (rail, status bar and Screen step).
          const screenFor = path === "/api/screen" || path === "/api/rerun_from" ? dam.id : null;
          const ran = receptors
            ? { damId: dam.id, choiceKey: choiceKey(damChoice(dam)), receptorKey: receptorKey(receptors), choiceText: choiceText(damChoice(dam)) }
            : null;
          const dem = currentDemSource();
          const finish = (end: JobEnd) => resolve(end);
          let response: Response;
          try {
            response = await fetch(path, {
              method: "POST",
              headers: crestApiHeaders(true),
              body: JSON.stringify({
                // The desk profile: "nd" hands off to the DWR DamSafety plugins (desktop/damit_desktop/profile.py).
                profile,
                // The desk's id of this dam: the job record carries it, so the results come back to this dam.
                damId: dam.id,
                // Piping when no failure mode was chosen; the server fills piping as well (handoff.resolved_failure_mode).
                dam: handoffDam(dam),
                // With what this record used of the shared defaults, for the dam.json the hand-off writes.
                analysis: { ...result, assumptions: assumptions(dam, sharedNow(), CREST_VERSION, result.breach.startPool) },
                work: runStore.work,
                // The one terrain choice (Flood step): its local DEM, else blank (the server's own fallbacks).
                dem: dem?.kind === "local" ? dem.path : "",
                demUnits: runStore.demUnits,
                depth: classifying ? fields.depth : undefined,
                velocity: classifying ? fields.velocity : undefined,
                dv: classifying ? fields.dv : undefined,
                wse: classifying ? fields.wse : undefined,
                nonbreach: classifying ? fields.nonbreach : undefined,
                arrival: classifying ? fields.arrival : undefined,
                railLookup: classifying ? fields.railLookup : undefined,
                receptors,
                review: review ?? undefined,
                model: fields.model,
                screenEngine: path === "/api/screen" || path === "/api/rerun_from" ? screenEngineValue(fields.screenEngine) : undefined,
                boannSolver: path === "/api/model" && fields.model === "boann" ? boannSolverValue(fields.boannSolver) : undefined,
                run: path === "/api/model" ? { maxRuns: runSetting(fields.maxRuns), durationMaxHr: runSetting(fields.durationMaxHr) } : undefined,
                source: fields.source,
                files: path === "/api/layers" || path === "/api/check" || path === "/api/storm" || path === "/api/river" || path.startsWith("/api/engines/") ? undefined : files,
                ...extra,
              }),
            });
          } catch {
            // fetch itself rejected: nothing is listening on this origin, so there is no desktop server running.
            handoff.busy = false;
            handoff.log =
              "This page has no DamIT Desk server, so QGIS was not started. Start the desk with bin/damit-desk (or bin\\damit-desk.cmd) and open the address it prints.";
            jobNoServer();
            bump((n) => n + 1);
            return finish({ ok: false, cancelled: false, partial: false, found: null });
          }
          try {
            if (!response.ok) {
              let msg = `The DamIT Desk server rejected the job (HTTP ${response.status}).`;
              try {
                const body = (await response.json()) as { error?: unknown };
                if (typeof body.error === "string" && body.error) msg = body.error;
              } catch {
                /* not JSON: the status line says enough */
              }
              throw new Error(msg);
            }
            const job = (await response.json()) as { id?: string };
            if (!job.id) throw new Error("The DamIT Desk server did not return a job id.");
            handoff.job = job.id;
            pollJob(job.id, {
              path,
              damId: dam.id,
              damName: dam.name,
              screen: Boolean(screenFor),
              review,
              ran,
              classify: classifying,
              resolve: finish,
            });
          } catch (e) {
            // A response came back, so a server is there — surface its real error, not the generic "no server" text.
            // 409: another run is going (one QGIS / CLI job at a time); the server's sentence says for which dam.
            handoff.busy = false;
            handoff.log = response.status === 409 ? (e as Error).message : `The DamIT Desk server returned an error: ${(e as Error).message}`;
            jobFinished(path, { ok: false });
            bump((n) => n + 1);
            finish({ ok: false, cancelled: false, partial: false, found: null });
          }
        })();
      }),
    [dam, result, files, profile],
  );
  // The command palette's "Check QGIS hand-off" and "Write the dam folder" start here, with this panel's fields.
  useEffect(() => setJobStarter((p) => (handoff.busy ? undefined : void start(p as JobPath))), [start]);

  /** Run: write the dam folder → screening → flood model → classify, one job after another; a step that fails stops it. */
  const runAll = useCallback(async () => {
    if (handoff.busy) return;
    handoff.chain = { damId: dam.id, steps: newChain(), running: true };
    bump((n) => n + 1);
    for (let i = 0; i < handoff.chain.steps.length; i++) {
      const chain = handoff.chain;
      chain.steps = chain.steps.map((s, j) => (j === i ? { ...s, status: "running" } : s));
      bump((n) => n + 1);
      const t0 = Date.now();
      const end = await start(chain.steps[i].path);
      const after = chainAfter(chain.steps, i, end, handoff.log, Math.round((Date.now() - t0) / 1000));
      chain.steps = after.steps;
      bump((n) => n + 1);
      if (!after.next) break;
    }
    if (handoff.chain) handoff.chain.running = false;
    bump((n) => n + 1);
  }, [dam.id, start]);

  const cancel = useCallback(async () => {
    if (!handoff.job) return;
    // A stray click should not throw away a long run: confirm once it has gone past two minutes.
    const mins = Math.floor((Date.now() - handoff.startedAt) / 60000);
    if (mins >= 2 && typeof window !== "undefined" && !window.confirm(`Stop ${handoff.label || "this run"}? It has been running for ${mins} minute${mins === 1 ? "" : "s"} and the work so far will be lost.`)) return;
    try {
      await fetch(`/api/cancel?id=${handoff.job}`, { method: "POST", headers: crestApiHeaders() });
    } catch {
      /* the job log shows whether the run stopped */
    }
  }, []);

  const route = floodRoute({ profile, model: f.model, pointX: dam.lisflood?.pointX, pointY: dam.lisflood?.pointY });
  const modelState: ModelState = {
    model: f.model,
    solver: f.boannSolver,
    purpose: f.purpose,
    units: demUnits,
    cellM: dam.lisflood?.cellSizeM,
    maxRuns: runSetting(f.maxRuns),
    maxHr: runSetting(f.durationMaxHr),
    route,
    profile,
  };
  const aoi = useMemo(() => aoiBox(dam), [dam]);
  // A design-storm or river study needs no breach inputs (crest, streambed, datum) and runs Boann itself: QGIS's Python, the
  // work folder and the study's own checks (DEM, Atlas 14 rainfall, location) decide whether it can run.
  const dwrLine = useDwrLine(dam);
  const linePlace = usePlaceLine(dam);
  const stormRows = dam.study?.type === "storm" || dam.study?.type === "river";
  const rows: ReadyRow[] = stormRows
    ? [
        qgisRow({ server, check, profile }),
        outputRow({ work: workCheck, typed: work, windows, server }),
        studyRow({ dam, study: dam.study!, analysis: result, cellM: dam.lisflood?.cellSizeM ?? defaultCellM(profile, route), demCheck, aoi }),
      ]
    : [
        qgisRow({ server, check, profile }),
        enginesRow({ engines, model: f.model, profile, server }),
        damRow(dam),
        damLineRow({ dam, dwr: dwrLine, profile, busy: linePlace.busy, note: linePlace.error ?? linePlace.note }),
        terrainRow({ terrain, check: demCheck, units: demUnits, crestFt, aoi }),
        modelRow({ state: modelState, dam, engines, demCheck, terrain, crestFt }),
        outputRow({ work: workCheck, typed: work, windows, server }),
        ...(rastersRow(foreign) ? [rastersRow(foreign)!] : []),
        // The New study wizard's pre-run checks (study.ts), only on a record made by the wizard.
        ...(dam.study ? [studyRow({ dam, study: dam.study, analysis: result, cellM: dam.lisflood?.cellSizeM ?? defaultCellM(profile, route), demCheck, aoi })] : []),
      ];
  const dial = accuracyOf(f, dam.lisflood?.cellSizeM, defaultCellM(profile, route));
  const [inputsOpen, setInputsOpen] = useState(false);
  /** The dial sets engine, solver, purpose and cell size together, and the study's dial position with them. */
  const setAccuracy = (a: Accuracy) => {
    const p = accuracyPatch(a);
    set(p.fields);
    update({ lisflood: { ...dam.lisflood, cellSizeM: p.cellM }, ...(dam.study ? { study: { ...dam.study, accuracy: a } } : {}) });
  };
  const blockedBy = runDisabledReason(rows);
  const floodProblem = modelOptionProblem({ value: f.model, engines, method: dam.method });
  const note = migrationNote(f);
  const chain = handoff.chain?.damId === dam.id ? handoff.chain : null;
  // A design-storm study (New study, storm type): Run starts the Boann rain-on-grid job instead of the dam-break chain.
  // A river study the same, with the flood hydrograph at the dam.
  const storm = dam.study?.type === "storm" ? (dam.study.storm ?? DEFAULT_STORM) : null;
  const river = dam.study?.type === "river" ? (dam.study.river ?? DEFAULT_RIVER) : null;
  const solverWord = f.boannSolver === "shock" ? "FV1" : "ACC";
  const runStorm = () => {
    if ((!storm && !river) || handoff.busy) return;
    const ext = demCheck?.ok ? demCheck.extent_lonlat : undefined;
    // The DEM's elevation units: the Terrain row's choice, else the file's tag, else the guess from the ground at the dam.
    const units = demUnits !== "auto" ? demUnits : ((demCheck?.ok ? (demCheck.units ?? demCheck.guess) : null) ?? "auto");
    const common = { cell: dam.lisflood?.cellSizeM ?? defaultCellM(profile, route), solver: f.boannSolver === "shock" ? "fv" : "acc", extent: ext ?? undefined };
    if (river) void start("/api/river", { demUnits: units, river: { ...river, ...common } });
    else void start("/api/storm", { demUnits: units, storm: { ...storm, ...common } });
  };
  // "Back to <step>": where Run… was pressed from, named as the step line names it.
  const fromPage = from && from !== "report" ? viewFor(from, "run").page : null;

  const engineJob = (job: EngineJob) => {
    if (job === "install_anuga") return setEngineUi((u) => ({ ...u, confirmAnuga: true, locate: null }));
    if (job === "locate_lisflood" || job === "locate_anuga") return setEngineUi((u) => ({ ...u, locate: job, path: "", confirmAnuga: false }));
    void start(`/api/engines/${job}`, engineUi.pkg ? { package: engineUi.pkg } : undefined);
  };
  const onFix = (fix: Fix) => {
    const a = fix.action;
    switch (a.kind) {
      case "check":
        return void start("/api/check");
      case "engine":
        return engineJob(a.job);
      case "focus":
        setStep(a.step);
        return focusFix(a.target);
      case "dam-line":
        return void linePlace.place(a.how === "dwr" && dwrLine?.ok ? dwrLine : null);
      case "units":
        return setDemUnits(a.units);
      case "download-dem":
        return setDlOpen(true);
      case "change-terrain":
        useRunStore.setState({ from: "report" });
        setStep("flood");
        return focusFix('[data-testid="terrain-source"]');
      case "model":
        return set({ model: a.model, migratedFrom: undefined });
      case "purpose":
        return set({ purpose: a.purpose });
      case "work":
        return focusFix('[data-testid="handoff-work"]');
      case "retry":
        return handoff.done ? void start(handoff.done.path as JobPath) : undefined;
      case "keep-rasters":
        return setForeignRasters(dam.id, {});
      case "clear-rasters":
        setRunFields(dam.id, clearPatch(foreign));
        return setForeignRasters(dam.id, {});
      case "accuracy":
        return setAccuracy(a.accuracy);
      case "cell":
        return update({ lisflood: { ...dam.lisflood, cellSizeM: a.cellM } });
    }
  };
  const doneFix = fixButton(handoff.done?.fix);
  const done = handoff.done;
  const failure = done?.failure ?? null;
  const failFixes = failure && !done?.engineProblem ? failureFixes(failure.fixId) : [];
  const rerunStep = failure?.rerunStep && done && (done.path === "/api/screen" || done.path === "/api/rerun_from") ? failure.rerunStep : null;
  const openFolder = (path: string) =>
    void postServer("/api/open", { path }).catch((e: Error) => setRunNote(`That folder could not be opened: ${e.message}`));
  const openInQgis = (damFolder: string) =>
    void postServer<{ layers?: string[] }>("/api/open_qgis", { damFolder, profile })
      .then((r) => setRunNote(`QGIS is starting with ${r.layers?.length ?? 0} layer${r.layers?.length === 1 ? "" : "s"} from the dam folder.`))
      .catch((e: Error) => setRunNote(`QGIS could not be started: ${e.message}`));
  /** Import this run: the run's Depth / Velocity / WSE / Arrival rasters into the Results step, as "Load a
   * LISFLOOD-FP run…" does with files picked by hand. */
  const importThisRun = async (done: NonNullable<typeof handoff.done>) => {
    const { folder, damId } = done;
    const target = useDesk.getState().dams.find((d) => d.id === damId);
    if (!target) return setRunNote("That dam is no longer on the desk.");
    const gone = () => fillOf(done.damId) !== done.fill;
    const notKept = `This run is for ${done.damName || "the dam this record held before"}. The record has been filled with another dam since, so the run was not imported.`;
    if (gone()) return setRunNote(notKept);
    setImporting(true);
    setRunNote("Reading the run's rasters…");
    try {
      const list = await getServer<{ files: { name: string; path: string }[] }>(`/api/run/files?folder=${encodeURIComponent(folder)}`);
      if (!list.files.length) return setRunNote(`No Depth (Max).tif, Velocity (Max).tif, WSE (Max).tif or Arrival Time.tif in ${folder}.`);
      const files: File[] = [];
      for (const f of list.files) {
        const r = await fetch(`/api/run/file?path=${encodeURIComponent(f.path)}`, { headers: crestApiHeaders() });
        if (!r.ok) throw new Error(`${f.name}: HTTP ${r.status}`);
        files.push(new File([await r.blob()], f.name, { type: "image/tiff" }));
      }
      if (gone()) return setRunNote(notKept);
      const kept = await importRun(target, analyze(target), "lisflood", files, "auto");
      if (!kept) return setRunNote(gone() ? notKept : "This import was not kept: the run was removed, or imported again, while it was read.");
      setRunNote(`Imported ${files.map((f) => f.name).join(", ")} into Results for ${target.name}.`);
      if (useDesk.getState().activeId === damId) setStep("results");
    } catch (e) {
      setRunNote(`The run could not be imported: ${(e as Error).message}`);
    } finally {
      setImporting(false);
    }
  };

  const field = "mt-1 h-10 w-full rounded-sm border border-line bg-paper px-3 text-sm";
  const btn =
    "inline-flex h-10 items-center rounded-sm border border-water bg-water px-3 text-sm text-card disabled:cursor-not-allowed disabled:opacity-50";
  const btn2 = "inline-flex h-10 items-center rounded-sm border border-water bg-paper px-3 text-sm text-water disabled:cursor-not-allowed disabled:opacity-50";
  const pathField = (label: string, key: "depth" | "velocity" | "dv" | "wse" | "nonbreach" | "arrival" | "railLookup", placeholder: string, mode: "dem" | "csv" = "dem") => (
    <label className="text-xs text-muted">
      {label} <ChooseFile what={`the ${label.toLowerCase()}`} mode={mode} onPick={(p) => set({ [key]: p })} />
      <input className={field} value={f[key]} placeholder={placeholder} onChange={(e) => set({ [key]: e.target.value })} />
    </label>
  );
  return (
    <div className="scroll-mt-4 rounded-md border-2 border-water bg-card p-4" id="handoff-panel" data-testid="handoff-panel">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs tracking-widest text-muted uppercase">Run the DamIT plugins in QGIS</p>
          <h3 className="text-lg" data-testid="run-dam">
            Run — {dam.name}
            {dam.nid ? <span className="text-muted"> ({dam.nid})</span> : null}{" "}
            <span className="ml-1 rounded-full border border-line bg-sand px-2 py-0.5 align-middle text-xs font-normal" data-testid="run-profile">
              {PROFILE_TAG[profile]}
            </span>
          </h3>
        </div>
        {fromPage && from ? (
          <button type="button" className="text-sm text-water underline" onClick={() => (useRunStore.setState({ from: null }), setStep(from))}>
            Back to {fromPage.label}
          </button>
        ) : null}
      </div>
      <Help className="mt-1 text-sm text-muted" line="Run writes the dam folder, screens, runs the flood model and classifies. Each row below must not be red.">
        The class it gives is a suggested class, not an official one: the engineer of record and the regulating agency make
        the determination.
      </Help>
      {serverNotices(handoffInfo?.notices).map((n) => (
        <p key={n} className="mt-1 text-xs text-ink [overflow-wrap:anywhere]" role="status" data-testid="storage-notice">
          Settings: {n}
        </p>
      ))}
      <p className="mt-3 text-sm" data-testid="handoff-run-summary">
        {storm
          ? `Design storm · ${stormText(storm, dam.rainfall)} · Boann ${solverWord}, ${dam.lisflood?.cellSizeM ?? defaultCellM(profile, route)} m cells, rain on the whole DEM.`
          : river
            ? `River flood · ${riverText(river)} · Boann ${solverWord}, ${dam.lisflood?.cellSizeM ?? defaultCellM(profile, route)} m cells, in at the dam, no breach.`
            : `${f.purpose === "final" ? "Final" : "Screening"} · ${floodRunSummary({ model: f.model, solver: f.boannSolver, cellM: dam.lisflood?.cellSizeM, maxRuns: runSetting(f.maxRuns), maxHr: runSetting(f.durationMaxHr), route, profile })}.`}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="inline-flex h-11 items-center rounded-sm border border-water bg-water px-6 text-base font-semibold text-card disabled:cursor-not-allowed disabled:opacity-50"
          disabled={handoff.busy || Boolean(blockedBy)}
          title={blockedBy ?? (storm ? "Run the design storm on the DEM with Boann" : river ? "Run the river flood from the dam with Boann" : "Write the dam folder, screen, run the flood model, classify")}
          onClick={() => (storm || river ? runStorm() : void runAll())}
          data-testid="run-all"
          data-fix="classify"
        >
          Run
        </button>
        {handoff.busy && handoff.job ? (
          <button type="button" className="inline-flex h-10 items-center rounded-sm border border-line bg-paper px-3 text-sm" onClick={() => void cancel()}>
            Cancel
          </button>
        ) : null}
        {blockedBy && !handoff.busy ? (
          <span className="text-sm text-flag-red" data-testid="run-blocked">
            {blockedBy}
          </span>
        ) : null}
      </div>
      {chain ? <ChainView steps={chain.steps} /> : null}
      {handoff.busy ? (
        <p className="mt-3 flex items-center gap-2 rounded-sm border border-water bg-water/10 p-2 text-sm text-ink" role="status" data-testid="handoff-running">
          <span className="inline-block size-2 animate-pulse rounded-full bg-water" aria-hidden="true" />
          Running {handoff.label || "a plugin job"} — {elapsedText(handoff.startedAt)} so far. You can switch dams or close this window; the run keeps going in QGIS.
        </p>
      ) : null}
      {handoff.busy ? (
        <JobProgressBar progress={handoff.progress} estimate={handoff.estimate} elapsedSecs={(Date.now() - handoff.startedAt) / 1000} />
      ) : handoff.done ? (
        <div
          className={
            "mt-3 rounded-sm border p-2 text-sm " +
            (handoff.done.cancelled
              ? "border-line bg-sand text-ink"
              : handoff.done.ok || handoff.done.partial
                ? "border-flag-green bg-card text-ink"
                : "border-flag-red bg-red-bg text-ink")
          }
          role="status"
          data-testid="handoff-done"
        >
          <p className="flex items-start justify-between gap-2">
            <span>
              {handoff.done.cancelled
                ? `${handoff.done.label} cancelled after ${elapsedText(0, handoff.done.secs)}.`
                : handoff.done.partial
                  ? `${handoff.done.label} finished with a partial result after ${elapsedText(0, handoff.done.secs)}.`
                  : handoff.done.ok
                    ? `${handoff.done.label} finished in ${elapsedText(0, handoff.done.secs)}.`
                    : `${handoff.done.label} stopped after ${elapsedText(0, handoff.done.secs)}.${failure?.cause ? "" : " See the log below."}`}
              {handoff.done.fill !== fillOf(handoff.done.damId) ? ` (for ${handoff.done.damName || "another dam"}; its record has been filled with another dam since)` : handoff.done.damId && handoff.done.damId !== dam.id ? ` (for ${handoff.done.damName || "another dam"}; its results were saved there)` : ""}
            </span>
            <button type="button" className="shrink-0 text-muted underline" onClick={() => ((handoff.done = null), bump((n) => n + 1))} aria-label="Dismiss">
              Dismiss
            </button>
          </p>
          {handoff.done.engineProblem ? (
            <p className="mt-1 flex flex-wrap items-baseline gap-2" data-testid="handoff-engine-problem">
              <span>{handoff.done.engineProblem}</span>
              {doneFix ? (
                <button type="button" className="rounded-sm border border-water bg-water px-2 py-0.5 text-xs text-card disabled:opacity-50" disabled={handoff.busy} onClick={() => onFix(doneFix)}>
                  {doneFix.label}
                </button>
              ) : null}
            </p>
          ) : null}
          {failure && !handoff.done.engineProblem ? (
            <div className="mt-1" data-testid="handoff-failure">
              {failure.cause ? (
                <p className="flex flex-wrap items-baseline gap-2 font-medium">
                  <span>{failure.cause}</span>
                  {failFixes.map((fx) => (
                    <button
                      key={fx.label}
                      type="button"
                      className="rounded-sm border border-water bg-water px-2 py-0.5 text-xs font-normal text-card disabled:opacity-50"
                      disabled={handoff.busy}
                      onClick={() => onFix(fx)}
                    >
                      {fx.label}
                    </button>
                  ))}
                </p>
              ) : null}
              {failure.firstError ? (
                <p className="mt-1 font-mono text-xs [overflow-wrap:anywhere]" data-testid="handoff-first-error">
                  {failure.firstError}
                </p>
              ) : null}
              {failure.detail ? <p className="mt-1 text-xs">{failure.detail}</p> : null}
              {rerunStep ? (
                <p className="mt-1 flex flex-wrap items-baseline gap-2 text-xs">
                  <button
                    type="button"
                    className="rounded-sm border border-water bg-paper px-2 py-0.5 text-water disabled:opacity-50"
                    disabled={handoff.busy}
                    data-testid="rerun-from"
                    onClick={() => void start("/api/rerun_from", { step: rerunStep })}
                  >
                    Re-run from step {rerunStep}
                  </button>
                  <span className="text-muted">Moves step {rerunStep}&apos;s outputs and later ones into the work folder&apos;s _previous folder (nothing is deleted), then runs the screening again.</span>
                </p>
              ) : null}
            </div>
          ) : null}
          {handoff.done.previous ? <p className="mt-1 text-xs [overflow-wrap:anywhere]">Earlier outputs kept in {handoff.done.previous}.</p> : null}
          {handoff.done.folder || handoff.done.work ? (
            <div className="mt-2 grid gap-1 text-xs" data-testid="handoff-folders">
              {handoff.done.folder ? (
                <p className="flex flex-wrap items-baseline gap-2">
                  <span className="text-muted">Dam folder</span>
                  <code className="[overflow-wrap:anywhere]">{handoff.done.folder}</code>
                  {server ? (
                    <button type="button" className="rounded-sm border border-line bg-paper px-1.5" onClick={() => openFolder(handoff.done!.folder)}>
                      Open folder
                    </button>
                  ) : null}
                </p>
              ) : null}
              {handoff.done.work ? (
                <p className="flex flex-wrap items-baseline gap-2">
                  <span className="text-muted">Work folder</span>
                  <code className="[overflow-wrap:anywhere]">{handoff.done.work}</code>
                  {server ? (
                    <button type="button" className="rounded-sm border border-line bg-paper px-1.5" onClick={() => openFolder(handoff.done!.work)}>
                      Open folder
                    </button>
                  ) : null}
                </p>
              ) : null}
              {server && handoff.done.folder && (handoff.done.path === "/api/model" || handoff.done.path === "/api/storm" || handoff.done.path === "/api/river" || handoff.done.path === "/api/classify") ? (
                <p className="flex flex-wrap gap-2">
                  {(handoff.done.path === "/api/model" || handoff.done.path === "/api/storm" || handoff.done.path === "/api/river") && handoff.done.ok ? (
                    <button type="button" className={btn2} data-testid="import-this-run" disabled={importing} onClick={() => void importThisRun(handoff.done!)}>
                      {importing ? "Importing…" : "Import this run"}
                    </button>
                  ) : null}
                  {handoffInfo?.qgisLauncher ? (
                    <button type="button" className={btn2} data-testid="open-in-qgis" onClick={() => openInQgis(handoff.done!.folder)}>
                      Open in QGIS
                    </button>
                  ) : null}
                </p>
              ) : null}
            </div>
          ) : null}
          {runNote ? (
            <p className="mt-1 text-xs" role="status" data-testid="handoff-run-note">
              {runNote}
            </p>
          ) : null}
          {handoff.done.warnings.length ? (
            <ul className="mt-1 list-disc pl-5 text-xs" data-testid="handoff-warnings">
              {handoff.done.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {handoff.warning ? (
        <p className="mt-2 rounded-sm border border-amber bg-amber/10 p-2 text-sm text-ink" role="status" data-testid="screening-partial">
          {handoff.warning}
        </p>
      ) : null}
      {/* Layout 2026-12-30: Run and its progress lead; what must be ready sits beside the rules and the model choice. */}
      <div className="mt-4 grid gap-x-6 gap-y-4 xl:grid-cols-2" data-testid="run-columns">
        <div className="min-w-0">
          <h4 className="text-sm font-semibold">Ready to run?</h4>
      <ReadinessList rows={rows} onFix={onFix} busy={handoff.busy} />
      {engineUi.confirmAnuga ? (
        <div className="mt-2 rounded-sm border border-amber bg-amber/10 p-2 text-sm" role="alertdialog" data-testid="anuga-confirm">
          <p>{ANUGA_INSTALL_NOTE}</p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className={btn}
              disabled={handoff.busy}
              onClick={() => (setEngineUi((u) => ({ ...u, confirmAnuga: false })), void start("/api/engines/install_anuga", engineUi.pkg ? { package: engineUi.pkg } : undefined))}
            >
              Install ANUGA
            </button>
            <button type="button" className={btn2} onClick={() => setEngineUi((u) => ({ ...u, confirmAnuga: false }))}>
              Not now
            </button>
          </div>
        </div>
      ) : null}
      {engineUi.locate ? (
        <div className="mt-2 rounded-sm border border-line p-2 text-sm" data-testid="engine-locate">
          <label className="text-xs text-muted">
            {engineUi.locate === "locate_lisflood" ? "LISFLOOD-FP program (lisflood.exe)" : "ANUGA's Python (python.exe in the ndanuga environment)"}{" "}
            <ChooseFile what="the program" mode="file" onPick={(p) => setEngineUi((u) => ({ ...u, path: p }))} />
            <input className={field} value={engineUi.path} placeholder="full path" onChange={(e) => setEngineUi((u) => ({ ...u, path: e.target.value }))} />
          </label>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className={btn}
              disabled={handoff.busy || !engineUi.path.trim()}
              onClick={() => {
                const job = engineUi.locate!;
                setEngineUi((u) => ({ ...u, locate: null }));
                void start(`/api/engines/${job}`, { path: engineUi.path.trim() });
              }}
            >
              Locate
            </button>
            <button type="button" className={btn2} onClick={() => setEngineUi((u) => ({ ...u, locate: null }))}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {engineUi.needsPackage ? (
        <div className="mt-2 rounded-sm border border-amber p-2 text-sm" data-testid="engine-package">
          <label className="text-xs text-muted">
            The install needs the suite package folder (the folder the suite installer was run from)
            <ChooseFile what="the suite package folder" mode="folder" onPick={(p) => setEngineUi((u) => ({ ...u, pkg: p }))} />
            <input className={field} value={engineUi.pkg} placeholder="e.g. C:\ds\p" onChange={(e) => setEngineUi((u) => ({ ...u, pkg: e.target.value }))} />
          </label>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className={btn}
              disabled={handoff.busy || !engineUi.pkg.trim()}
              onClick={() => {
                const job = engineUi.needsPackage!;
                setEngineUi((u) => ({ ...u, needsPackage: null }));
                void start(`/api/engines/${job}`, { package: engineUi.pkg.trim() });
              }}
            >
              Install from this folder
            </button>
            <button type="button" className={btn2} onClick={() => setEngineUi((u) => ({ ...u, needsPackage: null }))}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {legacyDem && terrain.kind !== "local" ? (
        <p className="mt-2 flex flex-wrap items-baseline gap-2 text-xs" role="status" data-testid="legacy-dem">
          <span>The run panel&apos;s DEM field is now the Flood step&apos;s terrain choice. Your earlier DEM was {legacyDem}.</span>
          <button
            type="button"
            className="rounded-sm border border-line bg-paper px-1.5"
            onClick={() =>
              void postServer<{ path?: string }>("/api/dem/choose", { path: legacyDem })
                .then(() => (useRunStore.setState({ legacyDem: "" }), ensureDemSource()))
                .catch((e: Error) => window.alert(`That DEM could not be used: ${e.message}`))
            }
          >
            Use it
          </button>
          <button type="button" className="text-muted underline" onClick={() => useRunStore.setState({ legacyDem: "" })}>
            Dismiss
          </button>
        </p>
      ) : null}
        </div>
        <div className="min-w-0">
          {rules}
      <details className="mt-3 rounded-sm border border-line p-3" open data-testid="run-model">
        <summary className="cursor-pointer text-sm font-medium">Model</summary>
        {note ? (
          <p className="mt-2 flex flex-wrap items-baseline gap-2 rounded-sm border border-line bg-sand p-2 text-xs" role="status" data-testid="engine-migrated">
            <span>{note}.</span>
            <button type="button" className="rounded-sm border border-line bg-paper px-1.5" onClick={() => set({ model: f.migratedFrom!, migratedFrom: undefined })}>
              Switch back
            </button>
            <button type="button" className="text-muted underline" onClick={() => set({ migratedFrom: undefined })}>
              Keep Boann
            </button>
          </p>
        ) : null}
        <div className="mt-2">
          <AccuracyDial value={dial} onChange={setAccuracy} name={`accuracy-${dam.id}`} />
        </div>
        <div className="mt-1">
          <RunEstimateLine damKey={runTimeKey(dam)} model={f.model} solver={f.model === "boann" ? f.boannSolver : undefined} cellM={dam.lisflood?.cellSizeM} />
        </div>
        <details className="mt-3" data-testid="run-inputs" onToggle={(e) => setInputsOpen((e.currentTarget as HTMLDetailsElement).open)}>
          <summary className="cursor-pointer text-sm text-water">
            Inputs: terrain, land cover{dam.landcover?.use ? " (on)" : ""}, rainfall
          </summary>
          {inputsOpen ? (
            <div className="mt-2">
              <StudyInputs dam={dam} compact />
            </div>
          ) : null}
        </details>
        {storm ? (
          <div className="mt-3">
            <StormSettings dam={dam} value={storm} onChange={(st) => dam.study && update({ study: { ...dam.study, storm: st } })} />
          </div>
        ) : null}
        {river ? (
          <div className="mt-3">
            <RiverSettings dam={dam} value={river} onChange={(rv) => dam.study && update({ study: { ...dam.study, river: rv } })} />
          </div>
        ) : null}
        <details className="mt-3" data-testid="run-advanced" open={dial === "custom" || f.model !== "boann"}>
          <summary className="cursor-pointer text-sm text-water">Advanced: engine, solver, cell size</summary>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-muted">
            Flood model (engine)
            <select className={field} value={f.model} data-testid="handoff-flood-model" onChange={(e) => set({ model: e.target.value, migratedFrom: undefined })}>
              {FLOOD_MODELS.map((o) => {
                const why = o.value === "hecras" ? modelOptionProblem({ value: o.value, engines, method: "froehlich" }) : null;
                return (
                  <option key={o.value} value={o.value} disabled={Boolean(why) && o.value !== f.model} title={why ?? undefined}>
                    {o.label}
                    {why ? ` — ${why}` : ""}
                  </option>
                );
              })}
            </select>
            {floodProblem ? (
              <span className="mt-0.5 block text-[11px] text-flag-red" data-testid="flood-model-problem">
                {floodProblem}
              </span>
            ) : null}
          </label>
          {f.model === "boann" ? (
            <label className="text-xs text-muted">
              Boann solver
              <select className={field} value={f.boannSolver} data-testid="handoff-boann-solver" onChange={(e) => set({ boannSolver: e.target.value })}>
                {BOANN_SOLVERS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span />
          )}
          <fieldset className="text-xs text-muted">
            <legend>Purpose</legend>
            <div className="mt-1 flex gap-4 text-sm text-ink">
              {(["screening", "final"] as const).map((p) => (
                <label key={p} className="flex items-center gap-1.5">
                  <input type="radio" name={`purpose-${dam.id}`} checked={f.purpose === p} onChange={() => set({ purpose: p })} data-testid={`purpose-${p}`} />
                  {p === "screening" ? "Screening" : "Final"}
                </label>
              ))}
            </div>
            <span className="mt-0.5 block text-[11px]">Final needs the LISFLOOD-FP or ANUGA tier, a stated datum and the DEM&apos;s units.</span>
          </fieldset>
          <label className="text-xs text-muted">
            Screening flood engine
            <select className={field} value={f.screenEngine} data-testid="handoff-screen-engine" onChange={(e) => set({ screenEngine: e.target.value })}>
              {SCREEN_ENGINES.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <OptNumField
            label="Cell size (m)"
            value={dam.lisflood?.cellSizeM}
            placeholder="10"
            onChange={(cellSizeM) => update({ lisflood: { ...dam.lisflood, cellSizeM } })}
          />
          <label className="text-xs text-muted">
            Most runs (the Runner grows the domain until the flood fits)
            <input className={field} inputMode="numeric" value={f.maxRuns} placeholder="blank = 6" data-testid="handoff-max-runs" onChange={(e) => set({ maxRuns: e.target.value })} />
          </label>
          <label className="text-xs text-muted">
            Longest run duration (h)
            <input className={field} inputMode="decimal" value={f.durationMaxHr} placeholder="blank = 96" data-testid="handoff-max-hours" onChange={(e) => set({ durationMaxHr: e.target.value })} />
          </label>
          <span />
          <OptNumField
            label="Dam point X in the DEM's CRS (optional; sends the run through the runner CLI)"
            value={dam.lisflood?.pointX}
            placeholder="blank = the breach point"
            onChange={(pointX) => update({ lisflood: { ...dam.lisflood, pointX } })}
          />
          <OptNumField
            label="Dam point Y in the DEM's CRS (optional; sends the run through the runner CLI)"
            value={dam.lisflood?.pointY}
            placeholder="blank = the breach point"
            onChange={(pointY) => update({ lisflood: { ...dam.lisflood, pointY } })}
          />
        </div>
        </details>
        <p className="mt-2 text-xs text-muted">
          Terrain: {terrain.kind === "local" ? terrain.path : terrain.kind === "3dep" ? "USGS 3DEP online" : "not available"} · Units: {unitLabel(demUnits)} (applies to all dams){" "}
          <button type="button" className="text-water underline" onClick={() => onFix({ label: "Change…", action: { kind: "change-terrain" } })} data-testid="run-change-terrain">
            Change…
          </button>{" "}
          {server ? (
            <button type="button" className="text-water underline" onClick={() => setDlOpen(true)}>
              Download DEM…
            </button>
          ) : null}
        </p>
      </details>
      <label className="mt-3 block text-xs text-muted">
        Work folder (output)
        <input
          className={field}
          value={work}
          placeholder={workFolderHint(handoffInfo?.work)}
          title={workFolderHint(handoffInfo?.work)}
          data-testid="handoff-work"
          onChange={(e) => setWork(e.target.value)}
        />
        <span className="mt-0.5 block text-[11px] text-muted [overflow-wrap:anywhere]" data-testid="handoff-work-default">
          {work.trim() ? "" : workFolderHint(handoffInfo?.work).replace(/^blank = /, "Used when blank: ")}
        </span>
      </label>
        </div>
      </div>
      {foreign.length ? (
        <div className="mt-3 rounded-sm border border-amber bg-sand p-2 text-sm" role="status" data-testid="handoff-foreign-rasters">
          {foreign.map((x) => {
            const rest = () => setForeignRasters(dam.id, flagOf(foreign.filter((y) => y.key !== x.key)));
            return (
              <p key={x.key} className="flex flex-wrap items-baseline gap-2">
                <span className="min-w-0 [overflow-wrap:anywhere]" title={x.path}>
                  {foreignText(x)}:
                </span>
                <button type="button" className="rounded-sm border border-line bg-paper px-1.5 text-ink" onClick={rest} data-testid={`foreign-keep-${x.key}`}>
                  Keep
                </button>
                <button
                  type="button"
                  className="rounded-sm border border-line bg-paper px-1.5 text-ink"
                  onClick={() => {
                    setRunFields(dam.id, clearPatch([x]));
                    rest();
                  }}
                  data-testid={`foreign-clear-${x.key}`}
                >
                  Clear
                </button>
              </p>
            );
          })}
          <p className="text-xs text-muted">Run clears the ones not answered, so another dam&apos;s run is not sent to Classify for this one.</p>
        </div>
      ) : null}
      {handoff.autoNote ? (
        <p className="mt-3 flex flex-wrap items-baseline gap-2 text-xs text-muted" role="status" data-testid="handoff-autofill">
          <span>{handoff.autoNote}</span>
          <button type="button" className="rounded-sm border border-line bg-paper px-1.5 text-ink" onClick={() => void autofill()} disabled={handoff.busy}>
            Fill again
          </button>
        </p>
      ) : null}
      <ExportsFolder />
      <details className="mt-3" data-testid="handoff-one-step">
        <summary className="cursor-pointer text-sm text-water">Run one step</summary>
        <div className="mt-2 flex flex-wrap gap-2" data-testid="handoff-actions">
          <button type="button" className={btn} disabled={handoff.busy} onClick={() => void start("/api/folder")}>
            1. Write folder
          </button>
          <button type="button" className={btn} disabled={handoff.busy} onClick={() => void start("/api/screen")}>
            2. Screening
          </button>
          <button type="button" className={btn} disabled={handoff.busy || Boolean(floodProblem)} title={floodProblem ?? undefined} onClick={() => void start("/api/model")}>
            3. Flood model
          </button>
          <button type="button" className={btn} disabled={handoff.busy} data-fix="classify" onClick={() => void start("/api/classify")}>
            4. Classify ({algs.classify})
          </button>
        </div>
        {floodProblem ? <p className="mt-1 text-xs text-flag-red">Flood model: {floodProblem}.</p> : null}
        <details className="mt-3" data-testid="handoff-advanced">
          <summary className="cursor-pointer text-sm text-water">Advanced: use my own model output for Classify</summary>
          <p className="mt-1 text-xs text-muted">
            Only needed when you already have model grids on disk and want Classify to use them instead of the run above.
            Leave every box blank to use the flood model&apos;s own output.
          </p>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {pathField("Depth raster", "depth", "blank = the flood model's Depth (Max).tif")}
            {pathField("Velocity raster", "velocity", "blank = none")}
            {pathField("Depth × velocity raster", "dv", "blank = none")}
            {pathField("Water-surface elevation raster", "wse", "blank = none")}
            {pathField("Non-breach depth raster", "nonbreach", "blank = none")}
            {pathField("Arrival time raster (hours)", "arrival", "blank = none")}
            {pathField("Rail trains-per-day lookup (CSV)", "railLookup", "blank = none: an impacted rail line can only reach Medium", "csv")}
          </div>
        </details>
      </details>
      <details className="mt-2" data-testid="handoff-more-tools">
        <summary className="cursor-pointer text-sm text-water">More tools</summary>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <button
            type="button"
            className={btn2}
            disabled={handoff.busy}
            onClick={() => void start("/api/check")}
            title="Checks that qgis_process is found and that the preflight, chain, flood model and classify algorithms are in its QGIS profile. Runs no dam and writes nothing."
          >
            Check QGIS hand-off
          </button>
          <label className="text-xs text-muted">
            Layers
            <select className="mt-1 h-10 rounded-sm border border-line bg-paper px-2 text-sm" value={f.source} onChange={(e) => set({ source: e.target.value })}>
              <option value="data">DamIT data folder</option>
              <option value="download">Download DEM and streams for this area</option>
            </select>
          </label>
          <button type="button" className={btn2} disabled={handoff.busy} onClick={() => void start("/api/layers")}>
            Get layers
          </button>
          {algs.data ? (
            <button type="button" className={btn2} disabled={handoff.busy} onClick={() => void start("/api/data")}>
              Download layers ({algs.data})
            </button>
          ) : null}
          <button type="button" className={btn2} disabled={handoff.busy} onClick={() => void start("/api/pmp")}>
            Atlas 14 point ({algs.pmp})
          </button>
          <button type="button" className={btn2} disabled={handoff.busy} onClick={() => void start("/api/finder")}>
            Find fills ({algs.finder})
          </button>
          {server ? (
            <button type="button" className={btn2} onClick={() => setDlOpen(true)}>
              Download DEM…
            </button>
          ) : null}
        </div>
        {handoffInfo?.problems?.length ? (
          <p className="mt-2 text-xs text-flag-red" data-testid="handoff-alg-problems">
            Some plugin settings were not used: {handoffInfo.problems.join("; ")}
          </p>
        ) : null}
        <details className="mt-2 text-xs text-muted" data-testid="handoff-algorithms">
          <summary className="cursor-pointer">Details</summary>
          {/* The batch id is never started by the desk, so it is not listed. */}
          Algorithms: {Object.entries(algs)
            .filter(([role, id]) => id && role !== "batch")
            .map(([role, id]) => `${role} ${id}`)
            .join(" · ")}
          {handoffInfo
            ? ""
            : profile === "nd"
              ? " (North Dakota profile: the DWR DamSafety plugins; set DAMIT_ND_ALG_* or the nd section of damit-handoff.json to point at other ids)"
              : " (DamIT defaults; set DAMIT_ALG_* or damit-handoff.json to point at other ids)"}
        </details>
        <details className="mt-2 text-xs text-muted" data-testid="handoff-buttons-help">
          <summary className="cursor-pointer">What each step runs…</summary>
          <p className="mt-1">
            Screening runs {algs.preflight} and starts {algs.runchain} only if the preflight is READY. The flood model runs one
            dam ({algs.rundam}, or the {profile === "nd" ? "DWR runner CLI (ndbreach_cli.py)" : "DamIT runner CLI"} when both dam
            point X and Y are filled in the DEM&apos;s coordinates and that CLI is in the QGIS profile {algs.rundam} runs in). It
            does not start {algs.batch}. A failure mode that was not chosen is sent as piping. The drawn dam line is sent to{" "}
            {algs.rundam} as DAM_LINES{profile === "nd" ? " and to the runner CLI as layers.dam_lines" : ""}, and its middle is the
            dam point when no breach point is drawn. A top of dam whose datum is not stated is sent with a warning: the Runner
            takes it as NGVD29. Classify hands the folder, the jurisdiction choice, the model run&apos;s depth raster and the
            downstream receptors to {algs.classify}. Get layers downloads a DEM and streams for this area, or uses the DamIT data
            folder. Atlas 14 is a precipitation-frequency estimate, not a PMP study. Find fills looks for embankments on the DEM.
            Boann runs only when you choose it; if it cannot run on this computer the job stops and says why, and no other
            engine runs in its place.
            {profile === "nd" ? "" : ` In the DamIT profile Boann always runs through ${algs.rundam}, with the dam point as its dam point.`}
          </p>
        </details>
      </details>
      <LiveLog text={handoff.log} busy={handoff.busy} />
      {dlOpen ? <DemDownloadDialog dam={dam} onClose={() => setDlOpen(false)} onDone={() => setDemTick((n) => n + 1)} /> : null}
    </div>
  );
}

/** One line of help, the rest under "More…" (field test 2026-12-01: the long help paragraphs were not read). */
function Help({ line, children, className = "" }: { line: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <p>{line}</p>
      <details className="mt-0.5">
        <summary className="cursor-pointer text-water">More…</summary>
        <div className="mt-1">{children}</div>
      </details>
    </div>
  );
}

/** "Choose…" beside a path field: the system Open dialog in the desktop window (Api.pick_path), the desk server's
 * chooser in a browser page. "file" is any file (a program), "folder" a folder. */
function ChooseFile({ what, onPick, mode = "dem" }: { what: string; onPick: (path: string) => void; mode?: "dem" | "csv" | "folder" | "file" }) {
  if (!canPickPath(isDesktop())) return null;
  const pick = () =>
    isDesktop()
      ? pickPath({ mode: mode as PickMode, title: `Choose ${what}` })
      : pickOnServer({ mode: mode === "file" ? "dem" : mode, title: `Choose ${what}` });
  return (
    <button
      type="button"
      className="ml-1 rounded-sm border border-line bg-paper px-1.5 text-xs text-ink"
      onClick={() => void pick().then((p) => p && onPick(p))}
    >
      Choose…
    </button>
  );
}

/** Where Save writes in a browser page (the desk server writes exports; browser_io.py). */
function ExportsFolder() {
  const [dir, setDir] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const browser = !isDesktop() && hasDeskServer();
  useEffect(() => {
    if (!browser) return;
    getServer<{ dir: string }>("/api/export_dir")
      .then((r) => setDir(r.dir))
      .catch(() => setDir(null));
  }, [browser]);
  if (!browser) return null;
  const change = async () => {
    const p = await pickOnServer({ mode: "folder", title: "Folder for exports", start: dir });
    if (!p) return;
    try {
      setDir((await postServer<{ dir: string }>("/api/export_dir", { path: p })).dir);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <p className="mt-2 text-xs text-muted" data-testid="exports-folder">
      Exports (Save buttons) are written to <span className="break-all text-ink">{dir ?? "…"}</span>{" "}
      <button type="button" className="rounded-sm border border-line bg-paper px-1.5 text-xs text-ink" onClick={() => void change()}>
        Change…
      </button>
      {err ? <span className="ml-2 text-red-700">{err}</span> : null}
    </p>
  );
}

/** The job log, kept scrolled to the newest line while a plugin runs (the server streams its output). */
/** A short elapsed time: from `startedAt` (ms), or from `secs` when `startedAt` is 0. */
function elapsedText(startedAt: number, secs?: number): string {
  const s = secs != null ? secs : Math.max(0, Math.round((Date.now() - startedAt) / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return `${m} min ${String(s % 60).padStart(2, "0")} s`;
}

/** The running job's bar: determinate when the plugin reported steps or a percent, else a moving stripe. Under it, the
 * step and percent in words, and how long the plugin has been quiet. */
function JobProgressBar({ progress, estimate, elapsedSecs }: { progress: JobProgress | null; estimate: JobEstimate | null; elapsedSecs: number }) {
  const text = progressText(progress);
  const quiet = quietText(progress, Date.now());
  const stepLeft = stepLeftText(progress);
  const usual = estimateText(estimate, elapsedSecs);
  // The bar follows the plugin's own steps / percent; with none, the earlier runs here give it a rough position.
  const fraction = progress?.fraction ?? (estimate ? Math.min(0.99, elapsedSecs / estimate.secs) : null);
  const pct = fraction != null ? Math.round(fraction * 100) : null;
  return (
    <div className="mt-2" data-testid="handoff-progress">
      <div
        className="relative h-2 overflow-hidden rounded-sm bg-line"
        role="progressbar"
        aria-label="Plugin job progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct ?? undefined}
        aria-valuetext={text || "running"}
      >
        {pct != null ? (
          <div className="h-full bg-water transition-[width] duration-500" style={{ width: `${Math.max(2, pct)}%` }} />
        ) : (
          <div className="absolute inset-y-0 w-1/3 animate-pulse rounded-sm bg-water/60" />
        )}
      </div>
      <p className="mt-1 text-xs text-muted" data-testid="handoff-progress-text">
        {pct != null ? `${pct}% · ` : ""}
        {text || "The plugin has not reported steps or a percent yet; its output is in the log below."}
        {stepLeft ? ` · ${stepLeft}` : ""}
        {quiet ? ` · ${quiet}` : ""}
      </p>
      <p className="text-xs text-muted" data-testid="handoff-estimate">
        {usual
          ? `Time: ${usual}.`
          : "Time: no estimate yet. The desk learns how long each kind of job takes on this computer, so the next run of it shows one."}
      </p>
    </div>
  );
}

function LiveLog({ text, busy }: { text: string; busy: boolean }) {
  const ref = useRef<HTMLPreElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && busy) el.scrollTop = el.scrollHeight;
  }, [text, busy]);
  return (
    <pre ref={ref} className="mt-3 max-h-72 overflow-auto rounded-sm bg-paper p-3 text-xs whitespace-pre-wrap" data-testid="plugin-log" aria-live="polite">
      {busy ? "● running — output appears as the plugin prints it\n" : ""}
      {text}
    </pre>
  );
}

function SourcesNote({ dam }: { dam: DamRecord }) {
  const prov = Object.entries(dam.provenance ?? {});
  return (
    <div className="rounded-md border border-line bg-card p-4 text-sm" data-testid="report-sources">
      <h3 className="text-lg">Sources</h3>
      <NidHazardLine dam={dam} />
      <ul className="mt-2 space-y-1">
        {prov.map(([field, p]) =>
          p ? (
            <li key={field}>
              {field}: {String(p.value)} from {p.src} {p.field} ({p.asOf}
              {p.confirmed ? ", confirmed by the user" : ""})
            </li>
          ) : null,
        )}
      </ul>
      {dam.nidRef ? <p className="mt-2 text-xs text-muted">{dam.nidRef.attribution}</p> : null}
    </div>
  );
}

function AoiNote({ flood }: { flood: ReturnType<typeof analyze>["flood"] }) {
  if (!flood.aoi) return null;
  return (
    <div className="rounded-md border border-line bg-sand p-3 text-sm">
      <p className="font-medium">{flood.aoi.label}</p>
      {flood.aoi.applied ? (
        <>
          <p className="mt-1 text-muted">
            {flood.aoi.areaBasis === "clipped"
              ? `Wet area of the schematic strip inside the downstream area: ${num(flood.acres, 0)} ac`
              : `Wet area of the schematic strip within the downstream area's reach (direction unknown, so cut by distance, not clipped to the outline): ${num(flood.acres, 0)} ac`}
            ; reach {num(flood.lengthM / 1000, 1)} km
            {flood.aoi.maxDepthInsideFt < flood.maxDepthFt - 0.005
              ? `; max depth ${num(flood.maxDepthFt, 1)} ft at the breach, ${num(flood.aoi.maxDepthInsideFt, 1)} ft inside the downstream area`
              : ""}
            .
          </p>
          {flood.aoi.direction ? <p className="mt-1 text-muted">{flood.aoi.direction}</p> : null}
        </>
      ) : null}
      {flood.warnings.length > 0 ? <FlagList flags={floodFlags({ flood })} className="mt-2 space-y-1 text-amber" testId="flood-flags" /> : null}
    </div>
  );
}

const GETTING_STARTED_KEY = "damit-desk-getting-started-dismissed";

/**
 * "Getting started", as one line (layout 2026-12-30; it was a card that pushed the work a third of the way down the
 * window): whether QGIS and the DamIT plugins were found, with the check one click away and what the desk needs under
 * "What do I need?". The desk runs the check once by itself; the line goes once the check passes, or when the person
 * dismisses it, and stays gone after that (a flag in this browser). In a browser page with no desk server it says
 * that models need the desktop app.
 */
function GettingStarted({ server, onCheck }: { server: boolean; onCheck: () => void }) {
  const check = useJobStatus((s) => s.check);
  const busy = useJobStatus((s) => s.busy);
  const label = useJobStatus((s) => s.label);
  const [dismissed, setDismissed] = useState(true);
  const [more, setMore] = useState(false);
  useEffect(() => setDismissed(readFlag(GETTING_STARTED_KEY, false) || readFlag(HANDOFF_OK_KEY, false)), []);
  // A check that passed is remembered, so the line does not come back (and the desk does not check again) next time.
  useEffect(() => {
    if (server && check?.ok) writeFlag(HANDOFF_OK_KEY, true);
  }, [server, check?.ok]);
  const dismiss = () => {
    writeFlag(GETTING_STARTED_KEY, true);
    setDismissed(true);
  };
  // Hide it once everything is in place (a passing hand-off check), or once the person closes it.
  if (dismissed || (server && check?.ok)) return null;
  const checking = busy && label === JOB_LABEL["/api/check"];
  const link = "shrink-0 text-water underline";
  return (
    <section className="mb-2 rounded-md border border-water bg-water/5 px-3 py-1.5 text-sm" aria-label="Getting started" data-testid="getting-started">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold">Getting started</span>
        <span className={"min-w-0 flex-1 " + (check && !check.ok ? "text-flag-amber" : "text-ink")} data-testid="getting-started-result">
          {!server
            ? "This is the desk in a browser: you can enter dams and see the estimate, and the flood model needs the desktop app."
            : checking
              ? "Checking that QGIS and the DamIT plugins are found…"
              : check
                ? checkProblem(check)
                : "QGIS and the DamIT plugins have not been checked on this computer yet."}
        </span>
        {server ? (
          <button
            type="button"
            onClick={onCheck}
            disabled={busy}
            className="inline-flex h-8 shrink-0 items-center rounded-sm border border-water bg-water px-3 text-sm font-semibold text-card disabled:opacity-50"
            data-testid="getting-started-check"
          >
            {checking ? "Checking…" : check ? "Check again" : "Check QGIS hand-off"}
          </button>
        ) : null}
        <button type="button" className={link} aria-expanded={more} onClick={() => setMore((m) => !m)} data-testid="getting-started-more">
          What do I need?
        </button>
        <button type="button" className="shrink-0 text-muted underline" onClick={dismiss} data-testid="getting-started-dismiss">
          Dismiss
        </button>
      </div>
      {more ? (
        !server ? (
          <p className="mt-2 text-sm text-ink">
            To run the flood model and classify, open <b>DamIT Desk</b> from its icon (or run <code>bin/damit-desk</code>).
          </p>
        ) : (
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-ink">
            <li>
              QGIS and the DamIT plugins, installed once with the suite installer (<code>suite_install/install-all.sh</code> in the DamIT plugins
              package; no admin rights needed). The desk&rsquo;s README, &ldquo;The engine, once&rdquo;, has the commands.
            </li>
            <li>A terrain source: 3DEP downloads automatically in the United States, or choose a local DEM on the Quick screen step.</li>
            <li>A passing hand-off check. The desk runs it when it first opens; press the button to run it again after installing.</li>
          </ol>
        )
      ) : null}
    </section>
  );
}

const CHECK_KIND: Record<CheckItem["kind"], { glyph: string; cls: string; word: string }> = {
  missing: { glyph: "○", cls: "text-flag-red", word: "Missing" },
  stop: { glyph: "■", cls: "text-flag-red", word: "Stop" },
  warn: { glyph: "▲", cls: "text-flag-amber", word: "Check" },
  todo: { glyph: "·", cls: "text-muted", word: "To do" },
};

function CheckRows({ items, where, onFix }: { items: readonly CheckItem[]; where: string; onFix: (i: CheckItem) => void }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {items.map((i) => {
        const k = CHECK_KIND[i.kind];
        return (
          <li key={i.key} className="flex items-start gap-2 text-sm leading-snug" data-kind={i.kind}>
            <span aria-hidden="true" className={"mt-px shrink-0 " + k.cls}>
              {k.glyph}
            </span>
            <span className="min-w-0 flex-1 text-ink [overflow-wrap:anywhere]">
              <span className="sr-only">{k.word}: </span>
              {i.detail}
            </span>
            <button
              type="button"
              className="shrink-0 whitespace-nowrap rounded-sm border border-line bg-card px-2 text-xs font-medium text-water hover:bg-sand"
              aria-label={`Fix: ${i.detail} (${where} step)`}
              data-testid="rail-fix"
              onClick={() => onFix(i)}
            >
              Fix…
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The checks, as one line above the status bar that opens upward (layout 2026-12-30): what holds this step and the
 * others, each with Fix…, and the provenance of the numbers. It replaces the left rail's checklist and the right-hand
 * Validation / Provenance column, which together took 490 px of every step's width. The items are checklist.ts's, by
 * page (pages.ts pageChecklist): nothing here is new truth.
 */
function ChecksLine({
  dam,
  result,
  step,
  page,
  checks,
  onFix,
}: {
  dam: DamRecord;
  result: ReturnType<typeof analyze>;
  step: StepId;
  page: PageId;
  checks: Record<PageId, CheckItem[]>;
  onFix: (i: CheckItem) => void;
}) {
  const classifyAlg = useClassifyAlg();
  const [open, setOpen] = useState(false);
  const here = checks[page];
  const others = PAGES.filter((p) => p.id !== page && checks[p.id].length > 0);
  const elsewhere = others.reduce((n, p) => n + checks[p.id].filter((i) => i.kind !== "todo").length, 0);
  const fix = here.filter((i) => i.kind === "missing" || i.kind === "stop");
  const look = here.filter((i) => i.kind === "warn");
  const todo = here.filter((i) => i.kind === "todo");
  const label = PAGES.find((p) => p.id === page)?.label ?? "";
  const first = fix[0] ?? look[0] ?? null;
  const words = [fix.length ? `${fix.length} to fix` : null, look.length ? `${look.length} to check` : null, todo.length ? `${todo.length} to do` : null].filter(Boolean).join(", ");
  const tone = fix.length ? "text-flag-red" : look.length ? "text-flag-amber" : todo.length ? "text-ink" : "text-flag-green";
  const fixAndClose = (i: CheckItem) => {
    setOpen(false);
    onFix(i);
  };
  return (
    <section className="border-t border-line bg-card" aria-label="Checks" data-testid="checks-line">
      {open ? (
        <div className="max-h-[45vh] overflow-y-auto border-b border-line px-4 py-3" id="checks-panel" data-testid="checks-panel">
          <div className="mx-auto grid max-w-[1600px] gap-x-6 gap-y-4 lg:grid-cols-3">
            <div className="min-w-0">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">This step: {label}</h3>
              {here.length ? (
                <div className="mt-2">
                  <CheckRows items={here} where={label} onFix={fixAndClose} />
                </div>
              ) : (
                <p className="mt-2 rounded-md border border-line bg-green-bg px-3 py-2 text-sm text-flag-green" data-testid="inspector-clear">
                  ✓ Nothing to fix on this step.
                </p>
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Other steps</h3>
              {others.length ? (
                others.map((p) => (
                  <div key={p.id} className="mt-2" data-testid={`checks-${p.id}`}>
                    <p className="text-sm font-medium">{p.label}</p>
                    <div className="mt-1">
                      <CheckRows items={checks[p.id]} where={p.label} onFix={fixAndClose} />
                    </div>
                  </div>
                ))
              ) : (
                <p className="mt-2 text-sm text-muted">Nothing on the other steps.</p>
              )}
            </div>
            <div className="min-w-0 text-sm">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Where the numbers come from</h3>
              {/* "Required first" lists the Record step's missing inputs, so it shows there only; the others say
                  when they count as done (pages.ts pageDoneRule). */}
              {step === "record" || step === "setup" ? (
                <p className="mt-2 text-muted" data-testid="inspector-required">Required first: {nextBlockers(dam).join(", ") || "nothing — the record is complete."}</p>
              ) : (
                <p className="mt-2 text-muted" data-testid="inspector-done-rule">
                  {label} is done when: {pageDoneRule(page, classifyAlg)}.
                </p>
              )}
              <p className="mt-2 text-xs text-muted" data-testid="inspector-provenance">
                {result.datum.rule}
              </p>
              {dam.outline != null ? (
                <p className="mt-2 text-xs text-muted">Terrain outline on record (built from the {terrainInfo(dam.outline?.source).local ? terrainInfo(dam.outline?.source).label : "3DEP terrain"}).</p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1 text-sm">
        <button
          type="button"
          className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-line bg-paper px-2 text-sm text-ink hover:bg-sand"
          aria-expanded={open}
          aria-controls="checks-panel"
          onClick={() => setOpen((o) => !o)}
          data-testid="checks-toggle"
        >
          <ChevronDown className={"size-4 transition-transform " + (open ? "" : "rotate-180")} aria-hidden="true" />
          Checks
        </button>
        <span className={"font-medium " + tone} data-testid="checks-summary">
          {words ? `${label}: ${words}` : `${label}: nothing to fix`}
        </span>
        {first && !open ? (
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <span className="min-w-0 truncate text-ink" title={first.detail}>
              {first.text}
            </span>
            <button type="button" className="shrink-0 rounded-sm border border-line bg-card px-2 text-xs font-medium text-water hover:bg-sand" onClick={() => onFix(first)} data-testid="checks-fix-first">
              Fix…
            </button>
          </span>
        ) : (
          <span className="flex-1" />
        )}
        {elsewhere ? (
          <span className="shrink-0 text-xs text-muted" data-testid="checks-elsewhere">
            {elsewhere} on other steps
          </span>
        ) : null}
      </div>
    </section>
  );
}

/** Back and Next along the step line. Next waits for the missing inputs, the same rule on every step. */
function StepNav({ page, onPage, blocked }: { page: PageId; onPage: (p: PageId) => void; blocked: string[] }) {
  const { prev, next } = neighbours(page);
  const btn = "inline-flex h-11 items-center gap-1 rounded-sm border px-4 text-sm";
  return (
    <nav className="mt-6 flex items-center justify-between gap-3" aria-label="Step navigation">
      {prev ? (
        <button type="button" onClick={() => onPage(prev.id)} className={`${btn} border-line bg-card text-ink`}>
          <ChevronLeft className="size-4" aria-hidden="true" />
          Back: {prev.label}
        </button>
      ) : (
        <span />
      )}
      {next ? (
        <span className="flex flex-col items-end gap-1">
          <button
            type="button"
            disabled={blocked.length > 0}
            onClick={() => onPage(next.id)}
            className={`${btn} border-water bg-water text-card disabled:cursor-not-allowed disabled:opacity-50`}
            data-testid="step-next"
          >
            Next: {next.label}
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
          {blocked.length > 0 ? <span className="text-xs text-amber">Enter first: {blocked.join(", ")}</span> : null}
        </span>
      ) : null}
    </nav>
  );
}

function ExportPanel({ dam, result, desk }: { dam: DamRecord; result: ReturnType<typeof analyze>; desk: ReturnType<typeof analyze> }) {
  const root = (dam.nid || dam.id).toLowerCase().replace(/[^a-z0-9]/g, "_");
  // UTM zone for the dam's longitude, so the grid hint matches the zone the export actually projects into
  // (western ND is 13N, central/eastern 14N) rather than always claiming 14N.
  const utmZone = dam.lon != null && Number.isFinite(dam.lon) ? Math.floor((dam.lon + 180) / 6) + 1 : null;
  const utmLabel = utmZone ? `UTM ${utmZone}N` : "UTM (zone for the dam's longitude)";
  const lisflood = useMemo(() => {
    try {
      return {
        pkg: generateLisfloodPackage(dam, result.breach.series, {
          cellSizeM: dam.lisflood?.cellSizeM,
          pointX: dam.lisflood?.pointX,
          pointY: dam.lisflood?.pointY,
        }),
        error: null,
      };
    } catch (e) {
      return { pkg: null, error: (e as Error).message };
    }
  }, [dam, result.breach.series]);
  // The strip of record (desk strip, or an imported run's raster strip), and the outline when it is built.
  const { online, strip, outline, ol, plss, nd911 } = useFloodAreas(dam, desk);
  // Lists against the outline when it is built (and in its exports); the strip's own exports keep the strip's lists.
  const plssTable = plss.state === "ready" ? plss.table : null;
  const nd911Table = nd911.state === "ready" ? nd911.table : null;
  const stripPlss = useMemo(() => (ol ? plssState(dam, strip.strip, online) : plss), [ol, dam, strip.strip, online, plss]);
  const stripNd911 = useMemo(() => (ol ? nd911State(dam, strip.strip, online) : nd911), [ol, dam, strip.strip, online, nd911]);
  const stripPlssTable = stripPlss.state === "ready" ? stripPlss.table : null;
  const stripNd911Table = stripNd911.state === "ready" ? stripNd911.table : null;
  const [saved, setSaved] = useState<string | null>(null);
  const rationale = useRationaleExport(dam, result);
  const save = useCallback(async (name: string, text: string, type?: string) => {
    const r = await saveText(name, text, type);
    if (r.status === "saved") setSaved(r.path ? `Saved ${r.path}` : null);
    else if (r.status === "cancelled") setSaved(null);
    else setSaved(`Could not save ${name}: ${r.message}`);
  }, []);
  const btn =
    "inline-flex h-10 items-center rounded-sm border border-line bg-paper px-3 text-sm text-ink disabled:cursor-not-allowed disabled:opacity-50";
  return (
    <div className="rounded-md border border-line bg-card p-4">
      <h3 className="text-lg">Export</h3>
      <p className="mt-1 text-sm text-muted">
        Hand-off files for the DamIT Runner and LISFLOOD-FP. The LISFLOOD package runs 72 h with the point source at the
        breach; you supply the DEM.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={btn} onClick={() => void save(`${root}_hydrograph.csv`, exportHydrographCsv(result.breach.series), "text/csv")}>
          Hydrograph CSV
        </button>
        <button type="button" className={btn} onClick={() => void save(`${root}_dam.json`, exportDamJson(dam, result, sharedNow()), "application/json")}>
          dam.json
        </button>
        <button
          type="button"
          className={btn}
          onClick={() => void rationale.run()}
          disabled={rationale.busy}
          data-testid="export-rationale"
          title="rationale.json: the class, its status, the receptors and criteria that drove it, the DEM checksum and the model and app versions"
        >
          {rationale.busy ? "Exporting…" : "Export rationale…"}
        </button>
        {(["par", "bci", "bdy"] as const).map((ext) => (
          <button
            key={ext}
            type="button"
            className={btn}
            disabled={!lisflood.pkg}
            onClick={() => lisflood.pkg && void save(`${root}.${ext}`, lisflood.pkg[ext])}
          >
            LISFLOOD .{ext}
          </button>
        ))}
        <button
          type="button"
          className={btn}
          disabled={!strip.strip}
          title={strip.reason ?? undefined}
          onClick={() => strip.strip && void save(`${root}_flood_strip.geojson`, exportFloodGeoJson(strip.strip, stripPlssTable, stripNd911Table), "application/geo+json")}
        >
          Flood strip GeoJSON
        </button>
        <button
          type="button"
          className={btn}
          disabled={!strip.strip}
          title={strip.reason ?? undefined}
          onClick={() => strip.strip && void save(`${root}_flood_strip.kml`, exportFloodKml(strip.strip, stripPlssTable, stripNd911Table), "application/vnd.google-earth.kml+xml")}
        >
          Flood strip KML
        </button>
        <button
          type="button"
          className={btn}
          disabled={!ol}
          title={ol ? undefined : (outline.message ?? undefined)}
          onClick={() => ol && void save(`${root}_terrain_outline.geojson`, exportFloodGeoJson(ol, plssTable, nd911Table), "application/geo+json")}
        >
          Terrain outline GeoJSON
        </button>
        <button
          type="button"
          className={btn}
          disabled={!ol}
          title={ol ? undefined : (outline.message ?? undefined)}
          onClick={() => ol && void save(`${root}_terrain_outline.kml`, exportFloodKml(ol, plssTable, nd911Table), "application/vnd.google-earth.kml+xml")}
        >
          Terrain outline KML
        </button>
        <button
          type="button"
          className={btn}
          disabled={!plssTable}
          title={plssTable ? undefined : (plss.message ?? undefined)}
          onClick={() => plssTable && void save(`${root}_plss_sections.csv`, exportPlssCsv(plssTable), "text/csv")}
        >
          PLSS sections CSV
        </button>
        <button
          type="button"
          className={btn}
          disabled={!nd911Table || !dam.nd911}
          title={nd911Table ? undefined : (nd911.message ?? undefined)}
          onClick={() => nd911Table && dam.nd911 && void save(`${root}_911_address_points.csv`, exportNd911Csv(nd911Table, dam.nd911), "text/csv")}
        >
          911 address points CSV
        </button>
      </div>
      <p className="mt-2 text-xs text-muted">
        Flood strip (WGS 84): {strip.strip ? (dam.resultsOfRecord && !strip.basis.startsWith("the desk") ? `depth bands from ${strip.basis}.` : `dated last resort — an approximate screening strip, not a mapped flood extent; the schematic desk valley drawn as depth bands${dam.resultsOfRecord ? ` (${strip.basis})` : ""}. Build the terrain inundation layer for the current method.`) : strip.reason}
        {dam.resultsOfRecord ? ` dam.json names the source of record (${dam.resultsOfRecord.label}).` : ""}
      </p>
      <p className="mt-1 text-xs text-muted" data-testid="outline-export-note">
        {outline.state === "ready" && outline.layer === "routed" ? "Routed terrain flood" : "Terrain outline"} (WGS 84):{" "}
        {ol
          ? `${layerLabel(dam.outline, ROUTED_LABEL)}; ${num(ol.properties.outline_area_ac, 1)} ac, depth bands, with the PLSS and 911 lists against it. ${terrainInfo(dam.outline?.source).short}.`
          : outline.message}
      </p>
      <p className="mt-1 text-xs text-muted">
        PLSS sections:{" "}
        {plssTable
          ? `${plssTable.rows.length} touched${ol ? ` by the terrain outline (in its GeoJSON/KML and the CSV)${stripPlssTable ? `; ${stripPlssTable.rows.length} by the strip (in the strip files)` : ""}` : ", listed in the strip GeoJSON/KML and the CSV"}. ${PLSS_ATTRIBUTION}`
          : plss.message}
      </p>
      <p className="mt-1 text-xs text-muted" data-testid="nd911-export-note">
        911 address points:{" "}
        {nd911Table
          ? `${nd911Table.rows.length} inside the ${nd911Table.against}${ol ? ` (in its GeoJSON/KML and the CSV)${stripNd911Table ? `; ${stripNd911Table.rows.length} inside the flood strip (in the strip files)` : ""}` : ", as points in the strip GeoJSON/KML and in the CSV"}. ${ND911_ATTRIBUTION}`
          : nd911.message}
      </p>
      {rationale.note ? (
        <p className="mt-2 text-xs text-muted" role="status" data-testid="export-rationale-note">
          {rationale.note}
        </p>
      ) : null}
      {saved ? (
        <p className="mt-2 text-xs text-muted" role="status">
          {saved}
        </p>
      ) : null}
      <p className="mt-3 text-xs text-muted" data-testid="export-run-settings">
        LISFLOOD cell size {dam.lisflood?.cellSizeM && dam.lisflood.cellSizeM > 0 ? dam.lisflood.cellSizeM : 10} m; dam point{" "}
        {dam.lisflood?.pointX != null && dam.lisflood?.pointY != null ? `${dam.lisflood.pointX}, ${dam.lisflood.pointY} (DEM CRS)` : `the drawn breach point in ${utmLabel}`}. Both are set in
        Run → Model at the top of this tab.
      </p>
      <p className="mt-2 text-xs whitespace-pre-line text-muted">{lisflood.pkg ? lisflood.pkg.notes : lisflood.error}</p>
    </div>
  );
}

function ReceptorTable({ result }: { result: ReturnType<typeof analyze> }) {
  const rows = [...result.flood.receptors].sort((a, b) => b.depthFt - a.depthFt);
  return (
    <div className="overflow-x-auto rounded-md border border-line bg-card">
      <table className="w-full text-left text-sm">
        <thead className="text-xs tracking-wide text-muted uppercase">
          <tr>
            <th className="px-3 py-2 font-medium">Feature</th>
            <th className="px-3 py-2 font-medium">Kind</th>
            <th className="px-3 py-2 font-medium">km</th>
            <th className="px-3 py-2 font-medium">Depth ft</th>
            <th className="px-3 py-2 font-medium">Vel ft/s (est.)</th>
            <th className="px-3 py-2 font-medium">Arrival h</th>
            <th className="px-3 py-2 font-medium">D × V</th>
            <th className="px-3 py-2 font-medium">TM 11 zone</th>
            <th className="px-3 py-2 font-medium">ND class</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-line">
              <td className="px-3 py-2">{receptorName(r)}</td>
              <td className="px-3 py-2 capitalize">{r.kind}</td>
              <td className="px-3 py-2 tabular-nums">{num(r.distanceKm, 1)}</td>
              <td className="px-3 py-2 tabular-nums">{r.unresolved ? "unresolved" : r.flooded ? num(r.depthFt, 2) : "dry"}</td>
              <td className="px-3 py-2 tabular-nums">{r.flooded ? num(r.velocityFps, 2) : "—"}</td>
              <td className="px-3 py-2 tabular-nums">{r.arrivalHr == null ? "—" : num(r.arrivalHr, 2)}</td>
              <td className="px-3 py-2 tabular-nums">
                {r.flooded ? num(r.depthFt * r.velocityFps, 1) : "—"}
              </td>
              <td className="px-3 py-2">{r.flooded && r.zone ? r.zone : "—"}</td>
              <td className="px-3 py-2" title={r.rankReason}>
                {r.ndClass ?? "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-3 py-2 text-xs text-muted">D × V is depth times velocity. It is not a pass or fail. Velocities are desk estimates. Unresolved receptors are past the desk reach and are not screened.</p>
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="bg-card px-3 py-3">
      <p className="text-xs tracking-wide text-muted uppercase">{k}</p>
      <p className="text-lg tabular-nums">{v}</p>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted">{k}</dt>
      <dd className="tabular-nums">{v}</dd>
    </div>
  );
}

function TextField({
  label,
  value,
  onChange,
  tag,
  className,
  fix,
  warning,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  tag?: ReactNode;
  className?: string;
  /** The rail checklist's Fix… target (data-fix). */
  fix?: string;
  /** The field's own problem, shown under the box in amber. */
  warning?: string | null;
}) {
  return (
    <label className={"block text-sm " + (className ?? "")}>
      <span className="text-muted">{label}</span>
      <input
        value={value}
        data-fix={fix}
        aria-invalid={warning ? true : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={"mt-1 h-11 w-full rounded-sm border bg-paper px-3 text-ink " + (warning ? "border-amber" : "border-line")}
      />
      {warning ? (
        <span className="mt-1 block text-xs text-amber" role="status">
          {warning}
        </span>
      ) : null}
      {tag}
    </label>
  );
}

/**
 * A number input with the desk's own limits on it. `min`/`max` (and `inputMode="decimal"`, the numeric keypad on a
 * phone) come from the caller; `warning` is the field's own out-of-range or clamp text, shown under the box in amber
 * (the engine still clamps, engine.ts bounded(); this just says so where the value is typed). The box itself is
 * marked invalid (aria-invalid) while the warning stands.
 */
function NumField({
  label,
  value,
  onChange,
  suffix,
  step = 1,
  min,
  max,
  warning,
  tag,
  fix,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  suffix?: string;
  step?: number;
  min?: number;
  max?: number;
  warning?: string | null;
  tag?: ReactNode;
  /** The rail checklist's Fix… target (data-fix). */
  fix?: string;
}) {
  return (
    <label className="block text-sm">
      <span className="text-muted">
        {label}
        {suffix ? ` (${suffix})` : ""}
      </span>
      <input
        type="number"
        inputMode="decimal"
        step={step}
        min={min}
        max={max}
        aria-invalid={warning ? true : undefined}
        data-fix={fix}
        // A missing value (NaN) shows blank, never 0; clearing the box makes it missing again.
        value={Number.isFinite(value) ? value : ""}
        onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))}
        className={"mt-1 h-11 w-full rounded-sm border bg-paper px-3 tabular-nums text-ink " + (warning ? "border-amber" : "border-line")}
      />
      {warning ? (
        <span className="mt-1 block text-xs text-amber" role="status">
          {warning}
        </span>
      ) : null}
      {tag}
    </label>
  );
}

/** The field's own out-of-range text (W-V1), only once a value is typed: a blank field is "missing", said elsewhere. */
function inputRange(field: keyof typeof INPUT_RANGE, v: number): { min: number; max: number; warning: string | null } {
  const r = INPUT_RANGE[field];
  return { min: r.lo, max: r.hi, warning: Number.isFinite(v) ? inputRangeWarning(field, v) : null };
}

/** A latitude or longitude out of its range, or the pair swapped (guided.ts locationProblem), under both fields. */
function latLonWarning(dam: DamRecord, which: "lat" | "lon"): string | null {
  const v = which === "lat" ? dam.lat : dam.lon;
  if (v == null || !Number.isFinite(v)) return null;
  if (which === "lat" && Math.abs(v) > 90) return "Latitude must be between -90 and 90.";
  if (which === "lon" && Math.abs(v) > 180) return "Longitude must be between -180 and 180.";
  const p = locationProblem(dam);
  return p && /swapped/.test(p) ? p : null;
}

/** A number input that may be left blank (undefined = use the default). */
function OptNumField({
  label,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  value: number | undefined;
  placeholder?: string;
  onChange: (v: number | undefined) => void;
}) {
  return (
    <label className="block text-sm">
      <span className="text-muted">{label}</span>
      <input
        type="number"
        value={value != null && Number.isFinite(value) ? value : ""}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
        className="mt-1 h-11 w-full rounded-sm border border-line bg-paper px-3 tabular-nums text-ink"
      />
    </label>
  );
}

function SelectField({
  label,
  value,
  options,
  onChange,
  fix,
}: {
  label: string;
  value: string;
  options: (string | [string, string])[];
  onChange: (v: string) => void;
  fix?: string;
}) {
  return (
    <label className="block text-sm">
      <span className="text-muted">{label}</span>
      <select
        value={value}
        data-fix={fix}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 h-11 w-full rounded-sm border border-line bg-paper px-3 text-ink"
      >
        {options.map((opt) => {
          const [id, text] = Array.isArray(opt) ? opt : [opt, opt];
          return (
            <option key={id} value={id}>
              {text}
            </option>
          );
        })}
      </select>
    </label>
  );
}
