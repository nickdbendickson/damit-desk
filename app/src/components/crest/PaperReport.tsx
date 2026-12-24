import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { bundleAgeLine, deskBundles } from "@/lib/crest/data-provenance";
import { ENGINE_VERSION } from "@/lib/crest/engine";
import { num } from "@/lib/crest/format";
import {
  hydrographSvg,
  PAPER_DISCLAIMER,
  PAPER_NOTICE,
  paperFlagsCoded,
  paperRows,
  receptorSection,
  receptorCsv,
  receptorMetrics,
  stampClass,
} from "@/lib/crest/paper";
import { saveText } from "@/lib/crest/save";
import { choiceText, paperStamp, reportLead } from "@/lib/crest/classify-receptors";
import type { TerrainArea } from "@/lib/crest/layer-of-record";
import { damChoice } from "@/lib/crest/jurisdiction";
import type { Analysis, DamRecord } from "@/lib/crest/types";
import { receptorName } from "@/lib/crest/samples";
import { CREST_VERSION } from "@/lib/crest/version";
import { useProfile } from "@/lib/crest/profile";
import { receptorFilesText } from "@/lib/crest/handoff";
import { useClassifyAlg } from "./use-classify-alg";
import { useClassifyReceptors } from "./use-classify-receptors";
import { useReviewList } from "./use-review-list";
import { compareRows, decisionText, reviewable, useReviewOutcome } from "@/lib/crest/structure-review";
import { countsLine, LAYER_WORD, needsRuling, rulingFlag } from "@/lib/crest/classify-list";

/** Rows of classify's receptor list on the printed report (the strongest first). */
const PAPER_CLASSIFY_ROWS = 40;


type Props = {
  dam: DamRecord;
  result: Analysis;
  /** Source of record, as the Report step names it ("Desk estimate", "LISFLOOD-FP run", ...). */
  source: string;
  /** Warnings of the imported run of record, if any. */
  runWarnings?: string[];
  /** Pull time (and state) of the NID extract the record came from (lib/crest/use-nid-data.ts useNidData), for the age line in the footer. */
  bundles?: { nidFetchedUtc?: string | null; state?: string | null };
  /** "Now" for the dates (injected for tests and for a reproducible print); default the clock. */
  now?: Date;
  /** The terrain layer's area when that layer is the record. The schematic acres stay the fallback. */
  terrain?: TerrainArea | null;
  /** The record is an imported model run: its depth and area come from the run's rasters, not the desk's section. */
  modelRun?: boolean;
};

/**
 * Style 3: the Report step as one paper sheet. The on-screen sheet and the printed one are the same component with
 * the same props (a second copy is portalled to <body> for printing), so the PDF from the browser's print is what
 * the screen shows. The toolbar is screen-only.
 */
export function PaperReport(props: Props) {
  const [status, setStatus] = useState<string | null>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const el = document.createElement("div");
    el.className = "crest-print-root";
    document.body.appendChild(el);
    setHost(el);
    return () => {
      el.remove();
    };
  }, []);
  const csv = async () => {
    const root = (props.dam.nid || props.dam.id || "crest")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "_");
    const name = `${root}_structure_impacts.csv`;
    const r = await saveText(name, receptorCsv(props.result), "text/csv");
    setStatus(
      r.status === "saved"
        ? `${r.path ? `Saved ${r.path}` : `Downloaded ${name}`}.`
        : r.status === "cancelled"
          ? null
          : `Could not save ${name}: ${r.message}`,
    );
  };
  const print = () => {
    try {
      window.print();
    } catch (e) {
      setStatus(
        `Printing is not available here (${(e as Error)?.message ?? String(e)}). Use Print report as PDF… instead.`,
      );
    }
  };
  return (
    <div className="paper-wrap" data-testid="paper-report">
      <div className="paper-toolbar">
        <button type="button" onClick={print}>
          🖨 Print
        </button>
        <button type="button" onClick={() => void csv()}>
          ⬇ CSV (structure impacts)
        </button>
        <button type="button" onClick={print} title="Opens the print dialog: choose Save as PDF as the destination">
          📄 Print report as PDF…
        </button>
        <span className="paper-toolbar-note">This page prints exactly as shown.</span>
      </div>
      {status ? (
        <p role="status" className="paper-status">
          {status}
        </p>
      ) : null}
      <PaperSheet {...props} />
      {host ? createPortal(<PaperSheet {...props} />, host) : null}
    </div>
  );
}

function PaperSheet({
  dam,
  result,
  source,
  runWarnings = [],
  bundles,
  now = new Date(),
  terrain = null,
  modelRun = false,
}: Props) {
  const date = now.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  // Which inventory the record came from and how old it was when this was printed (data-provenance.ts).
  const ages = (bundles ? deskBundles(bundles) : []).map((b) => bundleAgeLine(b, now)).filter((l): l is string => l != null);
  const level = result.screen.label;
  // The class for the chosen jurisdiction is damit:classify's (when it ran for this choice and these receptors); the
  // desk screen is a schematic preview on the ND / ACER TM 11 rules and is never stamped as the chosen state's class.
  const profile = useProfile((s) => s.profile);
  const classifyAlg = useClassifyAlg(dam.hazardResult);
  const lead = reportLead(dam, result, profile);
  const hazardClass = lead.kind === "hazard" ? dam.hazardResult?.suggestedClass : undefined;
  const chosen = choiceText(damChoice(dam));
  // The receptor rows: damit:classify's real receptors when its result is current, else the desk's own list.
  const metrics = receptorMetrics(result, lead.kind === "hazard" ? dam.hazardResult : null, profile);
  const { rows, shown, total } = paperRows(result);
  const section = receptorSection(result, lead.kind === "hazard" ? dam.hazardResult : null, profile);
  // classify's own receptors with names, when its result is current and the desk server could read its GeoPackage.
  const classifyLoad = useClassifyReceptors(dam);
  const judged = lead.kind === "hazard" ? (classifyLoad.list?.receptors ?? []) : [];
  const judgedCounts = classifyLoad.list ? countsLine(classifyLoad.list.counts) : "";
  const ruling = lead.kind === "hazard" ? rulingFlag(dam.hazardResult) : null;
  // The engineer's structure review (Structure Review screen): the saved decisions and the last Save and re-run.
  const reviewGpkg = lead.kind === "hazard" && reviewable(dam.hazardResult) ? (dam.hazardResult?.gpkg ?? "") : "";
  const reviewOutcome = useReviewOutcome((s) => (s.outcome?.damId === dam.id ? s.outcome : null));
  const reviewLoad = useReviewList(reviewGpkg, `${dam.hazardResult?.classifiedAt ?? ""}|${reviewOutcome?.at ?? ""}`);
  const reviewList = reviewLoad?.list ?? null;
  const reviewed = reviewList ? reviewList.rows.filter((r) => r.decision) : [];
  const flags = paperFlagsCoded(result, runWarnings);
  // No stations: the desk computed no flood (elevations missing), so its zeros are not results. A run's figures stand.
  const none = !modelRun && !result.flood.stations.length;
  const ranked = result.flood.receptors.length > 0;
  const deepest = [...result.flood.receptors]
    .filter((r) => r.flooded)
    .sort((a, b) => b.depthFt - a.depthFt)[0];
  return (
    <article className="paper">
      <header className="p-title">
        <div>
          <div className="kicker">DAMIT DAM SAFETY SCREENING · {chosen.toUpperCase()}</div>
          <h1>
            {dam.name}
            {dam.nid ? ` (${dam.nid})` : ""}
            <br />
            Dam-Breach Consequence Estimate
          </h1>
        </div>
        <div className={`stamp stamp--${hazardClass ? "hazard" : stampClass(result.screen.level)}`} data-testid="paper-stamp">
          {paperStamp(level, lead, hazardClass)}
          {ruling ? (
            <span className="stamp-ruling" data-testid="paper-stamp-ruling" title={ruling.text}>
              {ruling.short}
            </span>
          ) : null}
        </div>
      </header>
      <hr className="rule" />
      <div className="p-meta">
        <span>Prepared: {date}</span>
        <span>
          Method: {result.breach.label} · {result.flood.engineLabel}
        </span>
        <span>Source of record: {source}</span>
      </div>

      <table className="kpitab">
        <thead>
          <tr>
            <th scope="col">Metric</th>
            <th scope="col">Value</th>
            <th scope="col">Notes</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Peak breach discharge</th>
            <td>{num(result.breach.peakCfs, 0)} cfs</td>
            <td>at breach, time-to-peak {num(result.breach.timeToPeakHr, 2)} hr</td>
          </tr>
          <tr>
            <th scope="row">Maximum depth in the valley</th>
            <td>{none ? "—" : `${num(result.flood.maxDepthFt, 1)} ft`}</td>
            <td>
              {none
                ? result.flood.engineLabel
                : `${modelRun ? "deepest water downstream of the dam in the imported run's depth raster" : "deepest water on the section"}, not the depth at a desk receptor`}
            </td>
          </tr>
          <tr>
            <th scope="row">Depth at the deepest desk receptor</th>
            <td>{deepest ? `${num(deepest.depthFt, 2)} ft` : ranked ? "none wet" : "—"}</td>
            <td>{deepest ? receptorName(deepest) : ranked ? "no desk receptor wet" : "no desk receptor screened"}</td>
          </tr>
          <tr>
            <th scope="row">Inundated area</th>
            <td>{none && !terrain ? "—" : `${num(terrain ? terrain.acres : result.flood.acres, 0)} acres`}</td>
            <td>{terrain ? terrain.label : result.flood.engineLabel}</td>
          </tr>
          {metrics.map((m) => (
            <tr key={m.metric} data-testid="paper-receptor-metric">
              <th scope="row">{m.metric}</th>
              <td>{m.value}</td>
              <td>{m.note}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="notice">
        <b>NOTICE:</b> {PAPER_NOTICE}
      </div>

      {flags.length ? (
        <div className="notice notice--flags">
          <b>MODEL FLAGS CARRIED INTO THIS REPORT:</b>
          <ul>
            {flags.map((f, i) => (
              <li key={`${f.code ?? "run"}-${i}`}>
                {f.code ? <code>{f.code}</code> : null}
                {f.code ? " " : ""}
                {f.text}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <figure className="p-chart">
        <div dangerouslySetInnerHTML={{ __html: hydrographSvg(result.breach.series) }} />
        <figcaption>Figure 1 — Breach hydrograph at the dam.</figcaption>
      </figure>

      <section className="p-section">
        <h2>Receptor impacts</h2>
        <p className="fine" data-testid="paper-receptor-source">
          <b>{section.title}.</b>
          {section.note ? ` ${section.note}` : ""}
        </p>
        {rows.length ? (
          <div className="p-scroll">
            <table className="recepttab">
              <thead>
                <tr>
                  <th scope="col">Structure</th>
                  <th scope="col">Depth ft</th>
                  <th scope="col">Vel ft/s</th>
                  <th scope="col">Front arrival hr</th>
                  <th scope="col">Routed peak hr</th>
                  <th scope="col">DEM</th>
                  <th scope="col">Class</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={`${r.name}-${i}`}>
                    <th scope="row">{r.name}</th>
                    <td>{r.depth}</td>
                    <td>{r.vel}</td>
                    <td>{r.front}</td>
                    <td>{r.peak}</td>
                    <td>{r.dem}</td>
                    <td>{r.rating}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          // No receptor ranked and the screen held at Review: not a dry result.
          <p>
            {!ranked && result.screen.level === "Review"
              ? `Structures were not screened: ${result.screen.label}.`
              : "No mapped structure is wet."}
          </p>
        )}
        {total > shown ? (
          <p className="fine">
            Showing {shown} of {total} affected structures; full list in the CSV export.
          </p>
        ) : null}
        <p className="fine">
          Front arrival: the desk's travel time to the flood front (or the imported run's arrival
          raster). Routed peak and the DEM behind each depth are not computed per structure yet.
        </p>
        {judged.length ? (
          <>
            <h3 className="p-sub">Receptors {classifyAlg} judged ({judgedCounts})</h3>
            <div className="p-scroll">
              <table className="recepttab" data-testid="paper-classify-receptors">
                <thead>
                  <tr>
                    <th scope="col">Receptor</th>
                    <th scope="col">Type</th>
                    <th scope="col">Class</th>
                    <th scope="col">Depth ft</th>
                    <th scope="col">Vel ft/s</th>
                    <th scope="col">Method</th>
                  </tr>
                </thead>
                <tbody>
                  {judged.slice(0, PAPER_CLASSIFY_ROWS).map((r) => (
                    <tr key={r.rid}>
                      <th scope="row">
                        {r.name} <span className="fine">({r.rid})</span>
                      </th>
                      <td>{LAYER_WORD[r.layer]}</td>
                      <td>
                        {r.label || "wet, no hit"}
                        {r.advisory ? " (advisory)" : ""}
                        {needsRuling(r) ? " · needs ruling" : ""}
                      </td>
                      <td>{r.depthFt ?? "—"}</td>
                      <td>{r.velFps ?? "—"}</td>
                      <td>{r.methods || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="fine">
              {judged.length > PAPER_CLASSIFY_ROWS ? `The ${PAPER_CLASSIFY_ROWS} strongest of ${judged.length.toLocaleString("en-US")}; ` : ""}
              every receptor is in {receptorFilesText(classifyAlg)}.
            </p>
          </>
        ) : null}
      </section>

      {reviewList && (reviewed.length || reviewList.orphans.length) ? (
        <section className="p-section" data-testid="paper-reviewed">
          <h2>Structures reviewed</h2>
          <p className="fine">
            The engineer&apos;s habitability decisions on wet structures Hazard could not settle, saved in{" "}
            {reviewList.decisionsFile.split(/[\\/]/).pop()} and applied by Classify.
            {reviewList.orphans.length ? ` ${reviewList.orphans.length} saved decision(s) match no wet habitable structure of this run (not listed).` : ""}
          </p>
          {reviewed.length ? (
            <div className="p-scroll">
              <table className="recepttab">
                <thead>
                  <tr>
                    <th scope="col">Structure</th>
                    <th scope="col">Depth ft</th>
                    <th scope="col">Decision</th>
                    <th scope="col">Note</th>
                    <th scope="col">Reviewer, date</th>
                  </tr>
                </thead>
                <tbody>
                  {reviewed.slice(0, PAPER_CLASSIFY_ROWS).map((r) => (
                    <tr key={String(r.id)}>
                      <th scope="row">
                        {r.name} <span className="fine">({r.id})</span>
                      </th>
                      <td>{r.depthFt ?? "—"}</td>
                      <td>{decisionText(r.decision)}</td>
                      <td>{r.decision?.note || "—"}</td>
                      <td>
                        {r.decision?.reviewer || "—"}, {r.decision?.date || "—"}
                        {r.decision?.savedBy === "qgis" ? " (QGIS)" : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {reviewed.length > PAPER_CLASSIFY_ROWS ? <p className="fine">The first {PAPER_CLASSIFY_ROWS} of {reviewed.length}; all in the review CSV.</p> : null}
          {reviewOutcome ? (
            <table className="kpitab" data-testid="paper-review-compare">
              <thead>
                <tr>
                  <th scope="col">After the review ({reviewOutcome.at})</th>
                  <th scope="col">Before</th>
                  <th scope="col">After</th>
                </tr>
              </thead>
              <tbody>
                {compareRows(reviewOutcome, reviewList.profile === "us").map(([label, b, a]) => (
                  <tr key={label}>
                    <th scope="row">{label}</th>
                    <td>{b}</td>
                    <td>{a}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </section>
      ) : null}

      <section className="p-section">
        <h2>What this means</h2>
        <p data-testid="paper-lead">
          <b>{lead.title}.</b>
        </p>
        <ul>
          {lead.lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
        <p>
          Schematic preview only (ND / ACER TM 11 desk rules, not {chosen}; not the DamIT classification): <b>{level}</b>.
        </p>
        {result.screen.reasons.length ? (
          <ul>
            {result.screen.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        ) : null}
        {result.screen.judgment.length ? (
          <>
            <p>For an engineer to decide:</p>
            <ul>
              {result.screen.judgment.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </>
        ) : null}
      </section>

      <footer className="p-sign">
        <div className="line">Prepared by / date</div>
        <div className="line">Reviewed by / date</div>
        <div className="line">Accepted for filing / date</div>
      </footer>

      <div className="foot">
        Generated by DamIT Desk {CREST_VERSION} ({ENGINE_VERSION}){dam.county ? ` · ${dam.county} County` : ""} · {date}{" "}
        · {PAPER_DISCLAIMER}
        {ages.length ? <span data-testid="report-bundle-age"> · {ages.join(" · ")}</span> : null}
      </div>
      <div className="paper-runfoot">{PAPER_DISCLAIMER}</div>
    </article>
  );
}
