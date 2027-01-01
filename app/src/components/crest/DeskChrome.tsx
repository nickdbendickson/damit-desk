import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Check, ChevronDown, FolderOpen, Info, Layers, Menu, Moon, Play, Plus, RotateCcw, Save, Search, Settings, Sun } from "lucide-react";

import damitWordmark from "@/assets/damit-wordmark-light.png";
import type { CheckItem } from "@/lib/crest/checklist";
import { blocks } from "@/lib/crest/checklist";
import { currentDemSource, subscribeDemSource, type DemState } from "@/lib/crest/dem-source";
import { hasDesktopServer } from "@/lib/crest/desktop-server";
import { engineText, runText, useJobStatus } from "@/lib/crest/job-status";
import { isSampleRecord } from "@/lib/crest/nid-dams";
import { PAGES, pageDoneRule, pageProgress, pageState, type PageId } from "@/lib/crest/pages";
import { screeningHold, type PipelineAnalysis, type RailState } from "@/lib/crest/pipeline";
import { PROFILE_LABEL, useProfile, type DeskProfile } from "@/lib/crest/profile";
import type { DamRecord } from "@/lib/crest/types";
import { useClassifyAlg } from "./use-classify-alg";

/** A short name for the active dam-inventory profile, shown in the header so the rules in use are always visible. */
const PROFILE_SHORT: Record<string, string> = { nd: "North Dakota", us: "United States" };

export const ABOUT =
  "One window for screening, a breach run and classification. Elevations, breach, and the map update as you edit. The flood model (Boann, or LISFLOOD-FP, ANUGA or HEC-RAS if chosen) runs through the DamIT plugins from the Run step; the desk's own quick screen is not a model run, and nothing here assigns an official hazard class.";

const btn = "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-sm border px-3 text-sm";
const plain = `${btn} border-line bg-card text-ink hover:bg-sand`;

/** A small panel under a header button: closed by a click outside it, Escape, or a choice in it. */
function usePopover(): { open: boolean; setOpen: (o: boolean) => void; box: React.RefObject<HTMLDivElement | null> } {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      box.current?.querySelector<HTMLButtonElement>("button[aria-haspopup]")?.focus();
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return { open, setOpen, box };
}

const panel = "absolute z-[1500] mt-1 rounded-md border border-line bg-card p-1 text-sm text-ink shadow-xl";

/**
 * The dam on the desk, as a switcher in the top bar (layout 2026-12-30): the list of dams used to take a 240 px column
 * beside every step. It lists every dam, filters them once there are many, and adds a new one.
 */
function DamSwitcher({ dams, activeId, onSelect, onNew }: { dams: readonly DamRecord[]; activeId: string; onSelect: (id: string) => void; onNew: () => void }) {
  const { open, setOpen, box } = usePopover();
  const [q, setQ] = useState("");
  const dam = dams.find((d) => d.id === activeId) ?? dams[0];
  const words = q.trim().toLowerCase();
  const shown = words ? dams.filter((d) => `${d.name} ${d.nid} ${d.county ?? ""}`.toLowerCase().includes(words)) : dams;
  const pick = (id: string) => {
    onSelect(id);
    setOpen(false);
    setQ("");
  };
  return (
    <div className="relative min-w-0" ref={box}>
      <button
        type="button"
        className="flex h-9 max-w-[19rem] min-w-0 items-center gap-2 rounded-sm border border-line bg-paper px-3 text-left text-sm text-ink hover:bg-sand"
        aria-haspopup="listbox"
        aria-expanded={open}
        title="The dam you are working on. Open the list to switch dams or add one."
        onClick={() => setOpen(!open)}
        data-testid="dam-switcher"
      >
        <span className="min-w-0 truncate font-semibold">{dam?.name || "No dam"}</span>
        {dam?.nid ? <span className="shrink-0 font-mono text-xs text-muted">{dam.nid}</span> : null}
        <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden="true" />
      </button>
      {open ? (
        <div className={`${panel} left-0 w-[22rem] max-w-[90vw]`} data-testid="dam-list">
          {dams.length > 8 ? (
            <input
              autoFocus
              className="mb-1 h-9 w-full rounded-sm border border-line bg-paper px-2 text-sm"
              placeholder="Find a dam by name, NID or county"
              aria-label="Find a dam"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              data-testid="dam-filter"
            />
          ) : null}
          <ul role="listbox" aria-label="Dams on this desk" className="max-h-[60vh] overflow-y-auto">
            {shown.map((d) => {
              const on = d.id === activeId;
              return (
                <li key={d.id} role="option" aria-selected={on}>
                  <button type="button" onClick={() => pick(d.id)} className={"flex w-full items-baseline gap-2 rounded-sm px-2 py-1.5 text-left " + (on ? "bg-water text-card" : "hover:bg-sand")}>
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {d.name}
                      {isSampleRecord(d) ? (
                        <span className={"ml-1.5 rounded-full px-1.5 py-0.5 align-middle text-[10px] font-semibold " + (on ? "bg-card/25 text-card" : "bg-sand text-muted")}>Sample</span>
                      ) : null}
                    </span>
                    <span className={"shrink-0 font-mono text-xs " + (on ? "text-card/80" : "text-muted")}>{d.nid}</span>
                  </button>
                </li>
              );
            })}
            {shown.length === 0 ? <li className="px-2 py-1.5 text-muted">No dam matches.</li> : null}
          </ul>
          <button
            type="button"
            className="mt-1 flex w-full items-center gap-1.5 rounded-sm border-t border-line px-2 py-2 text-left text-water hover:bg-sand"
            onClick={() => {
              onNew();
              setOpen(false);
            }}
            data-testid="dam-new"
          >
            <Plus className="size-4" aria-hidden="true" /> New dam
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** The profile chip: it names the rules in use and switches them itself (it used to only open Settings). */
function ProfileChip() {
  const profile = useProfile((s) => s.profile);
  const setProfile = useProfile((s) => s.setProfile);
  const { open, setOpen, box } = usePopover();
  return (
    <div className="relative shrink-0" ref={box}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="inline-flex h-7 items-center gap-1 rounded-full border border-line bg-sand px-2.5 text-xs text-ink"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Dam inventory profile: the dam lists, and the QGIS plugins a run hands off to. Click to change it."
        data-testid="desk-profile-chip"
      >
        {PROFILE_SHORT[profile] ?? profile}
        <ChevronDown className="size-3" aria-hidden="true" />
      </button>
      {open ? (
        <div className={`${panel} left-0 w-72`} role="menu" aria-label="Dam inventory profile" data-testid="profile-menu">
          {(Object.keys(PROFILE_LABEL) as DeskProfile[]).map((p) => (
            <button
              key={p}
              type="button"
              role="menuitemradio"
              aria-checked={p === profile}
              className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left hover:bg-sand"
              onClick={() => {
                setProfile(p);
                setOpen(false);
              }}
              data-testid={`profile-${p}`}
            >
              <Check className={"size-4 shrink-0 " + (p === profile ? "text-water" : "invisible")} aria-hidden="true" />
              {PROFILE_LABEL[p]}
            </button>
          ))}
          <p className="border-t border-line px-2 py-1.5 text-xs text-muted">
            North Dakota runs the ND DamSafety plugins and adds the DWR dam values; United States runs the DamIT plugins. Applies at once, and does not
            change a saved record.
          </p>
        </div>
      ) : null}
    </div>
  );
}

export type MenuActions = {
  onSettings: () => void;
  onBatch: () => void;
  onAbout: () => void;
  onStart: () => void;
  onSave: () => void;
  onOpenFile: () => void;
  onRestore: () => void;
  dark: boolean;
  onDark: () => void;
};

/** Everything that is not used on every dam, under one menu (layout 2026-12-30): it was eight buttons in the top bar and three under the dam list. */
function DeskMenu(a: MenuActions) {
  const { open, setOpen, box } = usePopover();
  const item = (testId: string, icon: ReactNode, label: string, run: () => void, extra?: { pressed?: boolean; hint?: string }) => (
    <button
      type="button"
      role={extra?.pressed === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={extra?.pressed}
      className="flex w-full items-center gap-2 rounded-sm px-2 py-2 text-left hover:bg-sand"
      title={extra?.hint}
      onClick={() => {
        setOpen(false);
        run();
      }}
      data-testid={testId}
    >
      <span className="shrink-0 text-muted">{icon}</span>
      <span className="min-w-0 flex-1">{label}</span>
      {extra?.pressed ? <Check className="size-4 shrink-0 text-water" aria-hidden="true" /> : null}
    </button>
  );
  const icon = "size-4";
  return (
    <div className="relative shrink-0" ref={box}>
      <button type="button" className={plain} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="desk-menu">
        <Menu className="size-4" aria-hidden="true" />
        Menu
      </button>
      {open ? (
        <div className={`${panel} right-0 w-72`} role="menu" aria-label="Desk menu" data-testid="desk-menu-list">
          {item("settings-toggle", <Settings className={icon} aria-hidden="true" />, "Settings…", a.onSettings, { hint: "The shared starting values, your name as reviewer, the dam inventory profile" })}
          {item("batch-toggle", <Layers className={icon} aria-hidden="true" />, "Batch: screen many dams…", a.onBatch)}
          {item("field-mode-toggle", a.dark ? <Sun className={icon} aria-hidden="true" /> : <Moon className={icon} aria-hidden="true" />, "Dark mode", a.onDark, {
            pressed: a.dark,
            hint: "Dark colours for low light",
          })}
          <div className="my-1 border-t border-line" role="separator" />
          {item("menu-save", <Save className={icon} aria-hidden="true" />, "Save desk to file", a.onSave, { hint: "Every dam on this desk in one file: the backup, and the way to move work to another computer" })}
          {item("menu-open", <FolderOpen className={icon} aria-hidden="true" />, "Open desk file or dam.json…", a.onOpenFile)}
          {item("menu-restore", <RotateCcw className={icon} aria-hidden="true" />, "Restore samples", a.onRestore, { hint: "Adds the sample dams that are missing; it never removes or replaces a dam" })}
          <div className="my-1 border-t border-line" role="separator" />
          {item("menu-start", <Play className={icon} aria-hidden="true" />, "Start page…", a.onStart)}
          {item("about-toggle", <Info className={icon} aria-hidden="true" />, "About DamIT Desk…", a.onAbout)}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The one-row top bar (layout 2026-12-30): wordmark and version, the dam being worked on (a switcher), the profile
 * chip, the command box that opens the palette, New study, the primary Run and a menu for the rest. Run opens the Run
 * step (the runs need its work folder, DEM and model fields, so it never starts one by itself).
 */
export function DeskHeader({
  version,
  shortcut,
  onPalette,
  onRun,
  onNewStudy,
  dams,
  activeId,
  onSelect,
  onNewDam,
  menu,
}: {
  version: string;
  shortcut: string;
  onPalette: () => void;
  onRun: () => void;
  /** Opens the New study wizard (NewStudy.tsx). */
  onNewStudy: () => void;
  dams: readonly DamRecord[];
  activeId: string;
  onSelect: (id: string) => void;
  onNewDam: () => void;
  menu: MenuActions;
}) {
  return (
    <header className="border-b border-line bg-card" data-testid="desk-header">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2">
        <div className="flex shrink-0 items-center gap-2">
          <span className="desk-wordmark-chip">
            <img src={damitWordmark} alt="DaMiT" height={24} width={88} className="h-6 w-auto" />
          </span>
          <h1 className="text-lg leading-none">Desk</h1>
          <span className="font-mono text-xs text-muted" title={`DamIT Desk ${version}`} data-testid="desk-version">
            v{version.split("+")[0]}
          </span>
        </div>
        <DamSwitcher dams={dams} activeId={activeId} onSelect={onSelect} onNew={onNewDam} />
        <ProfileChip />
        <button
          type="button"
          onClick={onPalette}
          className="flex h-9 shrink-0 items-center gap-2 rounded-sm border border-line bg-card px-3 text-left text-sm text-muted xl:max-w-xs xl:min-w-[9rem] xl:flex-1 xl:shrink"
          title="Find a command, a step or a dam"
          aria-haspopup="dialog"
          aria-keyshortcuts="Control+K Meta+K"
          data-testid="command-box"
        >
          <Search className="size-4 shrink-0" aria-hidden="true" />
          {/* Below 1280 px the box is its icon and shortcut, so the top bar stays one row at the smallest window. */}
          <span className="sr-only min-w-0 flex-1 truncate xl:not-sr-only">Find a command…</span>
          <kbd className="shrink-0 rounded-sm border border-line px-1.5 text-xs">{shortcut}</kbd>
        </button>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button type="button" className={plain} onClick={onNewStudy} title="Pick what you are modelling, the dam and how sure it must be; the desk sets up the run" data-testid="new-study-open">
            <Plus className="size-4" aria-hidden="true" />
            New study
          </button>
          <button
            type="button"
            className={`${btn} border-water bg-water font-semibold text-card`}
            onClick={onRun}
            title="Open the Run step (screening, flood model, classify) for this dam"
            data-testid="run-primary"
          >
            <Play className="size-4" aria-hidden="true" />
            Run…
          </button>
          <DeskMenu {...menu} />
        </div>
      </div>
    </header>
  );
}

const MARK: Record<RailState, { glyph: string; cls: string; word: string }> = {
  done: { glyph: "✓", cls: "bg-water text-card border-water", word: "Done" },
  current: { glyph: "", cls: "bg-card text-water border-water", word: "You are here" },
  blocked: { glyph: "!", cls: "bg-red-bg text-flag-red border-flag-red", word: "Needs input" },
  todo: { glyph: "", cls: "bg-card text-muted border-line", word: "Not started" },
};

/**
 * The step line (layout 2026-12-30): the one navigation, six pages in the order the work goes. It replaces the four
 * tabs and the left rail, which named the same places twice. Each step says where it stands (done, needs input, how
 * many things to fix) by the same rules as the status bar (pages.ts).
 */
export function StepLine({
  current,
  onPage,
  dam,
  analysis,
  checks,
}: {
  /** The page on screen, or null while a dialog-only view has none. */
  current: PageId;
  onPage: (p: PageId) => void;
  dam: DamRecord;
  analysis: PipelineAnalysis;
  checks: Record<PageId, CheckItem[]>;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const n = PAGES.length;
    const j = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (j < 0) return;
    e.preventDefault();
    refs.current[j]?.focus();
  };
  return (
    <nav aria-label="Steps" className="border-b border-line bg-card px-4" data-testid="step-line">
      <ol className="mx-auto flex max-w-[1600px] min-w-0 gap-1 overflow-x-auto">
        {PAGES.map((p, i) => {
          const st = pageState(p.id, dam, analysis, current);
          const on = p.id === current;
          const done = st === "done" || (on && pageProgress(dam, analysis).pages[i].done);
          const m = MARK[on && done ? "done" : st];
          const items = checks[p.id];
          const hold = blocks(items);
          const fix = items.filter((x) => x.kind !== "todo").length;
          const word = hold ? `${fix} to fix` : fix > 0 ? `${fix} to check` : done ? "Done" : on ? "In progress" : MARK[st].word;
          return (
            <li key={p.id} className="min-w-0 flex-1">
              <button
                ref={(el) => {
                  refs.current[i] = el;
                }}
                type="button"
                onClick={() => onPage(p.id)}
                onKeyDown={(e) => onKey(e, i)}
                aria-current={on ? "step" : undefined}
                title={`${p.hint}. Done when: ${pageDoneRule(p.id)}.`}
                data-testid={`step-${p.id}`}
                data-state={st}
                className={
                  "flex h-14 w-full min-w-[7.5rem] items-center gap-2.5 border-b-[3px] px-2 text-left text-sm " +
                  (on ? "border-water bg-water/8 text-ink" : "border-transparent text-ink hover:bg-sand")
                }
              >
                <span aria-hidden="true" className={"flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-bold " + (hold && !on ? MARK.blocked.cls : m.cls)}>
                  {hold && !on ? "!" : m.glyph || String(i + 1)}
                </span>
                <span className="min-w-0">
                  <span className={"block truncate " + (on ? "font-semibold" : "font-medium")}>{p.label}</span>
                  <span className={"block truncate text-xs " + (hold ? "text-flag-red" : fix > 0 ? "text-flag-amber" : "text-muted")} data-testid={`step-${p.id}-state`}>
                    {word}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function useDemSource(): DemState | null {
  return useSyncExternalStore(subscribeDemSource, currentDemSource, () => null);
}

const baseName = (p: string) => p.split(/[\\/]/).pop() || p;

/**
 * The narrow status bar along the bottom: the QGIS hand-off (the last Check QGIS hand-off), the terrain source, the
 * CRS of the record, the plugin job state and how many of the six steps are done (pages.ts, the step line's rules).
 */
export function DeskStatusBar({ dam, analysis }: { dam: DamRecord; analysis: PipelineAnalysis }) {
  const job = useJobStatus();
  const [server, setServer] = useState(false);
  useEffect(() => setServer(hasDesktopServer()), []);
  const dem = useDemSource();
  const engine = engineText(job, server);
  const prog = pageProgress(dam, analysis);
  const hold = screeningHold(dam);
  const classifyAlg = useClassifyAlg();
  const ref = dam.resultsOfRecord;
  const crs = ref ? `${ref.crs} (${ref.label})` : "EPSG:4326 lon/lat (desk record)";
  const demText = !dem || dem.kind === "unavailable" ? "Terrain: USGS 3DEP" : dem.kind === "local" ? `DEM: ${baseName(dem.path)}` : "Terrain: USGS 3DEP";
  const tone = { ok: "text-flag-green", warn: "text-flag-amber", muted: "text-muted" }[engine.tone];
  const rule = prog.pages.map((s) => `${s.done ? "✓" : "·"} ${s.label}: ${pageDoneRule(s.id, classifyAlg)}`).join("\n");
  return (
    <footer
      className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line bg-card px-4 py-1 text-xs text-muted"
      aria-label="Desk status"
      data-testid="desk-statusbar"
    >
      <span className={tone} data-testid="status-engine">
        {engine.text}
      </span>
      <span data-testid="status-dem" title={dem && dem.kind === "local" ? dem.path : undefined}>
        {demText}
      </span>
      <span data-testid="status-crs">CRS {crs}</span>
      <span className={job.busy ? "font-semibold text-ink" : ""} role="status" data-testid="status-run">
        {runText(job)}
      </span>
      <span className="ml-auto flex items-center gap-2" title={rule} data-testid="status-progress">
        <span
          role="progressbar"
          aria-label="Steps done"
          aria-valuemin={0}
          aria-valuemax={prog.total}
          aria-valuenow={prog.done}
          aria-valuetext={`${prog.done} of ${prog.total} steps done`}
          className="block h-1.5 w-28 overflow-hidden rounded-full bg-sand"
        >
          <span className="block h-full bg-water" style={{ width: `${(100 * prog.done) / prog.total}%` }} />
        </span>
        <span className="text-ink">
          {prog.done} of {prog.total} steps done
        </span>
        {hold ? (
          <span className="font-semibold text-flag-amber" data-testid="status-screening" title={hold.text}>
            · screening {hold.kind}
          </span>
        ) : null}
      </span>
    </footer>
  );
}
