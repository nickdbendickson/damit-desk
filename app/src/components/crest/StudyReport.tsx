/**
 * "Study report (PDF)": one click writes the study report (study-report.ts) for this dam. The map is the first map on
 * screen (Workflow, Flood or Results), captured the way Save view as PDF captures it; without one the report says so.
 */
import { useState } from "react";

import { boannSolverValue, defaultCellM, floodRoute, FLOOD_MODELS } from "@/lib/crest/flood-engines";
import type { TerrainArea } from "@/lib/crest/layer-of-record";
import { useProfile } from "@/lib/crest/profile";
import { aoiBox, DEFAULT_RUN_FIELDS } from "@/lib/crest/run-setup";
import { useRunStore } from "@/lib/crest/run-store";
import { sharedNow } from "@/lib/crest/settings-store";
import { saveBytes } from "@/lib/crest/save";
import { studyChecks } from "@/lib/crest/study";
import { sketchPlan, studyReportName, studyReportPdf, type SketchPlan } from "@/lib/crest/study-report";
import type { Analysis, DamRecord, ResultsOfRecord } from "@/lib/crest/types";
import { CREST_VERSION_LABEL } from "@/lib/crest/version";
import { captureView } from "@/lib/crest/viewexport";

const SOLVER_WORD: Record<string, string> = { fast: "ACC (local inertial)", shock: "FV1 (shock-capturing)", auto: "(recommended for this computer)" };

/** The first map on screen with a size, for the report's map section. */
function visibleMap(): HTMLElement | null {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(".leaflet-container"))) {
    const r = el.getBoundingClientRect();
    if (r.width > 200 && r.height > 150) return el;
  }
  return null;
}

/** The location sketch drawn on a canvas (no basemap): downstream area, dam line, dam, structures by depth. */
function drawSketch(plan: SketchPlan): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = plan.w;
  c.height = plan.h;
  const g = c.getContext("2d")!;
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, plan.w, plan.h);
  g.strokeStyle = "#cbd5e1";
  g.strokeRect(0.5, 0.5, plan.w - 1, plan.h - 1);
  const path = (pts: { x: number; y: number }[], close: boolean) => {
    g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    if (close) g.closePath();
  };
  if (plan.aoi.length > 2) {
    path(plan.aoi, true);
    g.fillStyle = "rgba(29,78,216,0.06)";
    g.fill();
    g.strokeStyle = "#1d4ed8";
    g.setLineDash([8, 6]);
    g.lineWidth = 2;
    g.stroke();
    g.setLineDash([]);
  }
  const colour = (d: number) => (d >= 6 ? "#7f1d1d" : d >= 2 ? "#dc2626" : "#f59e0b");
  for (const m of plan.marks.filter((x) => !x.wet)) {
    g.fillStyle = "#94a3b8";
    g.beginPath();
    g.arc(m.x, m.y, 4, 0, 2 * Math.PI);
    g.fill();
  }
  g.font = "16px Helvetica, Arial, sans-serif";
  for (const m of plan.marks.filter((x) => x.wet)) {
    g.fillStyle = colour(m.depthFt);
    g.beginPath();
    g.arc(m.x, m.y, 7, 0, 2 * Math.PI);
    g.fill();
    if (m.label) {
      g.fillStyle = "#111827";
      g.fillText(`${m.label} (${m.depthFt.toFixed(1)} ft)`, m.x + 10, m.y + 5);
    }
  }
  if (plan.damLine.length > 1) {
    path(plan.damLine, false);
    g.strokeStyle = "#111827";
    g.lineWidth = 5;
    g.stroke();
  }
  g.fillStyle = "#111827";
  g.beginPath();
  g.moveTo(plan.dam.x, plan.dam.y - 12);
  g.lineTo(plan.dam.x - 10, plan.dam.y + 8);
  g.lineTo(plan.dam.x + 10, plan.dam.y + 8);
  g.closePath();
  g.fill();
  g.fillText("Dam", plan.dam.x + 14, plan.dam.y + 6);
  // Scale bar and north arrow.
  const y = plan.h - 30;
  g.fillRect(30, y, plan.bar.px, 5);
  g.fillText(plan.bar.label, 30, y - 8);
  g.font = "bold 18px Helvetica, Arial, sans-serif";
  g.fillText("N ↑", plan.w - 60, 36);
  g.font = "14px Helvetica, Arial, sans-serif";
  g.fillStyle = "#475569";
  g.fillText("Wet structures and roads: amber < 2 ft, red 2-6 ft, dark red > 6 ft; grey dry. No basemap.", 30, plan.h - 52);
  return c;
}

async function jpegOf(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((ok, bad) => canvas.toBlob((b) => (b ? ok(b) : bad(new Error("the map could not be drawn"))), "image/jpeg", 0.9));
  return new Uint8Array(await blob.arrayBuffer());
}

export function StudyReportButton({ dam, result, sourceLabel, runOfRecord, terrain }: { dam: DamRecord; result: Analysis; sourceLabel: string; runOfRecord?: ResultsOfRecord | null; terrain?: TerrainArea | null }) {
  const profile = useProfile((s) => s.profile);
  const f = useRunStore((s) => s.fields[dam.id]) ?? DEFAULT_RUN_FIELDS;
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const make = async () => {
    setBusy(true);
    setStatus({ text: "Making the study report…" });
    const name = studyReportName(dam);
    try {
      const route = floodRoute({ profile, model: f.model, pointX: dam.lisflood?.pointX, pointY: dam.lisflood?.pointY });
      const cellM = dam.lisflood?.cellSizeM ?? defaultCellM(profile, route);
      const engine = f.model === "boann" ? `Boann ${SOLVER_WORD[boannSolverValue(f.boannSolver)] ?? f.boannSolver}` : (FLOOD_MODELS.find((m) => m.value === f.model)?.label ?? f.model);
      const checks = dam.study ? studyChecks({ dam, study: dam.study, analysis: result, cellM, demCheck: null, aoi: aoiBox(dam) }) : [];
      let map: { jpeg: Uint8Array; width: number; height: number; note?: string } | null = null;
      const el = visibleMap();
      if (el) {
        try {
          const cap = await captureView(el);
          map = { jpeg: await jpegOf(cap.canvas), width: cap.canvas.width, height: cap.canvas.height, note: [cap.attribution, ...cap.notes].filter(Boolean).join(" ") };
        } catch {
          map = null;
        }
      }
      // No map on screen (the Report step has none): a plain location sketch from the record instead.
      const plan = map ? null : sketchPlan(dam, result);
      if (plan) {
        const c = drawSketch(plan);
        map = { jpeg: await jpegOf(c), width: c.width, height: c.height, note: "Location sketch from the record (no basemap). Open the Workflow map before making the report to include the map instead." };
      }
      const bytes = studyReportPdf({
        dam,
        result,
        study: dam.study,
        checks,
        run: { engine, cellM, purpose: f.purpose },
        sourceLabel,
        modelN: Number(sharedNow().values.manning_n ?? 0.05),
        ref: runOfRecord,
        terrain,
        hazard: dam.hazardResult ?? null,
        map,
        version: CREST_VERSION_LABEL,
        now: new Date(),
      });
      const r = await saveBytes(name, bytes, "application/pdf");
      if (r.status === "saved") setStatus({ text: `${r.path ? `Saved ${r.path}` : `Downloaded ${name}`}.${map ? "" : " No map was on screen and nothing to sketch, so the report has no map."}` });
      else if (r.status === "cancelled") setStatus(null);
      else setStatus({ text: `Could not save ${name}: ${r.message}`, error: true });
    } catch (e) {
      setStatus({ text: `Could not make ${name}: ${(e as Error)?.message ?? String(e)}`, error: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col items-end gap-1" data-testid="study-report">
      <button
        type="button"
        className="inline-flex h-10 items-center rounded-sm border border-water bg-water px-3 text-sm font-semibold text-card disabled:cursor-not-allowed disabled:opacity-50"
        disabled={busy}
        onClick={() => void make()}
        title="One PDF: study, inputs and sources, assumptions, checks, map, results, affected structures and roads, mass balance, validation"
        data-testid="study-report-pdf"
      >
        Study report (PDF)
      </button>
      {status ? (
        <p role="status" data-testid="study-report-status" className={`max-w-md text-right text-xs ${status.error ? "text-amber" : "text-muted"}`}>
          {status.text}
        </p>
      ) : null}
    </div>
  );
}
