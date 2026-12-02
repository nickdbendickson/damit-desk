import type { Analysis } from "@/lib/crest/types";
import { corridorLayout, WET_FT, type ReceptorStatus } from "@/lib/crest/valley-layout";

export function HydroChart({ series }: { series: Analysis["breach"]["series"] }) {
  const w = 640;
  const h = 220;
  const padL = 44;
  const padB = 28;
  const padT = 12;
  const padR = 12;
  if (series.length < 2) {
    return <p className="text-muted">No hydrograph.</p>;
  }
  const maxT = Math.max(...series.map((p) => p.tHr), 0.1);
  const maxQ = Math.max(...series.map((p) => p.qCfs), 1);
  const x = (t: number) => padL + (t / maxT) * (w - padL - padR);
  const y = (q: number) => padT + (1 - q / maxQ) * (h - padT - padB);
  const d = series
    .map((p, i) => `${i === 0 ? "M" : "L"}${x(p.tHr).toFixed(1)},${y(p.qCfs).toFixed(1)}`)
    .join(" ");
  const area = `${d} L${x(series[series.length - 1].tHr).toFixed(1)},${y(0).toFixed(1)} L${x(0).toFixed(1)},${y(0).toFixed(1)} Z`;
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="h-56 w-full"
      role="img"
      aria-label="Breach hydrograph"
    >
      <line x1={padL} y1={y(0)} x2={w - padR} y2={y(0)} stroke="var(--border)" />
      <line x1={padL} y1={padT} x2={padL} y2={y(0)} stroke="var(--border)" />
      <path d={area} fill="var(--teal)" opacity="0.12" />
      <path d={d} fill="none" stroke="var(--teal)" strokeWidth="2.25" />
      <text x={padL} y={h - 8} fill="var(--muted)" fontSize="12">
        0
      </text>
      <text x={w - padR - 36} y={h - 8} fill="var(--muted)" fontSize="12">
        {maxT.toFixed(1)} hr
      </text>
      <text x={8} y={padT + 10} fill="var(--muted)" fontSize="12">
        cfs
      </text>
    </svg>
  );
}

const STATUS_FILL: Record<ReceptorStatus, string> = {
  wet: "var(--pin-wet)",
  dry: "var(--flag-green)",
  unscreened: "var(--panel)",
};

function Pin({
  x,
  y,
  n,
  status,
  r = 9,
}: {
  x: number;
  y: number;
  n: number;
  status: ReceptorStatus;
  r?: number;
}) {
  const hollow = status === "unscreened";
  return (
    <g>
      <circle
        cx={x}
        cy={y}
        r={r}
        fill={STATUS_FILL[status]}
        stroke={hollow ? "var(--muted)" : "var(--panel)"}
        strokeWidth={hollow ? 1.5 : 2}
        strokeDasharray={hollow ? "3 2" : undefined}
      />
      <text
        x={x}
        y={y + 3.8}
        textAnchor="middle"
        fontSize={n > 9 ? 9 : 10.5}
        fontWeight={700}
        fill={hollow ? "var(--muted)" : "var(--panel)"}
      >
        {n}
      </text>
    </g>
  );
}

function PinChip({ n, status }: { n: number; status: ReceptorStatus }) {
  return (
    <svg viewBox="0 0 22 22" className="h-5 w-5 shrink-0" aria-hidden="true">
      <Pin x={11} y={11} n={n} status={status} r={9.5} />
    </svg>
  );
}

const STATUS_TEXT: Record<ReceptorStatus, string> = {
  wet: "text-[var(--pin-wet)]",
  dry: "text-flag-green",
  unscreened: "text-muted",
};

/** Plan strip of the valley scaled to the wet reach, with numbered receptors; rows below carry names and numbers. */
export function ValleyMap({ flood }: { flood: Analysis["flood"] }) {
  const L = corridorLayout(flood);
  const w = 760;
  const h = 236;
  const x0 = 64;
  const x1 = w - 28;
  const cy = 100;
  const halfPx = 72;
  const x = (km: number) => x0 + (km / L.frameKm) * (x1 - x0);
  const y = (frac: number) => cy - frac * halfPx;
  const valley =
    L.stations.length > 1
      ? [
          ...L.stations.map((s) => `${x(s.km).toFixed(1)},${y(s.halfM / L.maxHalfM).toFixed(1)}`),
          ...[...L.stations]
            .reverse()
            .map((s) => `${x(s.km).toFixed(1)},${y(-s.halfM / L.maxHalfM).toFixed(1)}`),
        ].join(" ")
      : "";
  const maxD = Math.max(flood.maxDepthFt, 0.2);
  const wet = L.stations.filter((s) => s.depthFt >= WET_FT);
  const water =
    wet.length > 1
      ? [
          ...wet.map(
            (s) =>
              `${x(s.km).toFixed(1)},${y((s.halfM / L.maxHalfM) * Math.min(1, s.depthFt / maxD)).toFixed(1)}`,
          ),
          ...[...wet]
            .reverse()
            .map(
              (s) =>
                `${x(s.km).toFixed(1)},${y((-s.halfM / L.maxHalfM) * Math.min(1, s.depthFt / maxD)).toFixed(1)}`,
            ),
        ].join(" ")
      : "";
  // Numbered pins (r 9): if a pin would cover one already placed, try the other side of the channel, then step out,
  // staying inside the water for wet receptors where the band allows.
  const placed: { px: number; py: number }[] = [];
  const pins = L.rows
    .filter((r) => r.plan)
    .map((r) => {
      const px = x(r.plan!.km);
      const base = y(r.plan!.across);
      const free = (py: number) => !placed.some((p) => Math.hypot(p.px - px, p.py - py) < 16);
      const flip = cy - (base - cy);
      const cands = [base, flip, base + 16, base - 16, flip + 16, flip - 16, base + 32, base - 32];
      const py = cands.find(free) ?? base;
      placed.push({ px, py });
      return { r, px, py };
    });
  const axisY = cy + halfPx + 26;
  const fmtTick = (k: number) => (L.tickStepKm < 1 ? k.toFixed(1) : String(Math.round(k)));
  const showEnd = L.wetEndKm > 0 && L.wetEndKm < L.frameKm - 1e-6;
  const tiles: [string, string][] = [
    ["Flood reaches", L.summary.reach],
    ["Receptors wet", L.summary.wet],
    ["First arrival", L.summary.firstArrival],
    ["Deepest at a receptor", L.summary.deepest],
  ];

  return (
    <div className="bg-sand p-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map(([k, v]) => (
          <div key={k} className="rounded-md border border-line bg-card px-3 py-2">
            <p className="text-xs text-muted">{k}</p>
            <p className="text-lg font-semibold tabular-nums">{v}</p>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs font-semibold tracking-wide text-muted uppercase">
          Plan view (schematic)
        </p>
        <p className="flex flex-wrap gap-3 text-xs text-ink">
          {(["wet", "dry", "unscreened"] as const).map((s) => (
            <span key={s} className="inline-flex items-center gap-1">
              <svg viewBox="0 0 14 14" className="h-3 w-3" aria-hidden="true">
                <circle
                  cx="7"
                  cy="7"
                  r="5.5"
                  fill={STATUS_FILL[s]}
                  stroke={s === "unscreened" ? "var(--muted)" : "none"}
                  strokeDasharray={s === "unscreened" ? "2 1.5" : undefined}
                />
              </svg>
              {s === "wet" ? "Wet" : s === "dry" ? "Dry" : "Not screened"}
            </span>
          ))}
        </p>
      </div>
      <div className="mt-1 rounded-md border border-line bg-card">
        <svg
          viewBox={`0 0 ${w} ${h}`}
          className="h-auto w-full"
          role="img"
          aria-label="Downstream corridor, plan view"
        >
          {valley ? <polygon points={valley} fill="var(--bg)" stroke="var(--border)" /> : null}
          {water ? <polygon points={water} fill="var(--teal)" opacity="0.78" /> : null}
          <line
            x1={x0}
            y1={cy}
            x2={x1}
            y2={cy}
            stroke="var(--teal-dark)"
            strokeWidth="1"
            opacity="0.6"
          />
          <rect x={x0 - 14} y={cy - 46} width="14" height="92" fill="var(--ink)" />
          <text x={x0 - 20} y={cy + 4} textAnchor="end" fontSize="12" fill="var(--ink)">
            Dam
          </text>
          {showEnd ? (
            <g>
              <line
                x1={x(L.wetEndKm)}
                y1={cy - 30}
                x2={x(L.wetEndKm)}
                y2={cy + 30}
                stroke="var(--teal-dark)"
                strokeDasharray="3 3"
              />
              <text
                x={x(L.wetEndKm)}
                y={cy - 36}
                textAnchor="middle"
                fontSize="11"
                fontWeight={600}
                fill="var(--teal-dark)"
              >
                flood ends {L.wetEndKm.toFixed(1)} km
              </text>
            </g>
          ) : null}
          {pins.map(({ r, px, py }) => (
            <Pin key={r.id} x={px} y={py} n={r.n} status={r.status} />
          ))}
          <line x1={x0} y1={axisY} x2={x1} y2={axisY} stroke="var(--muted)" />
          {L.ticks.map((k) => (
            <g key={k}>
              <line x1={x(k)} y1={axisY} x2={x(k)} y2={axisY + 5} stroke="var(--muted)" />
              <text x={x(k)} y={axisY + 18} textAnchor="middle" fontSize="11" fill="var(--muted)">
                {fmtTick(k)}
              </text>
            </g>
          ))}
          <text x={x1} y={h - 4} textAnchor="end" fontSize="11" fill="var(--muted)">
            km downstream of dam
            {L.frameKm < L.reachKm - 1e-6
              ? ` · zoomed to the flood (reach ${L.reachKm.toFixed(1)} km)`
              : ""}
            {flood.reachSource === "aoi" ? " · downstream area limit" : ""}
          </text>
        </svg>
      </div>
      {L.rows.length ? (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs tracking-wide text-muted uppercase">
                <th className="py-1 pr-3 font-semibold">Receptor</th>
                <th className="w-1/3 py-1 pr-3 font-semibold">Distance from dam</th>
                <th className="py-1 pr-3 text-right font-semibold">Status</th>
                <th className="py-1 text-right font-semibold">Arrival</th>
              </tr>
            </thead>
            <tbody>
              {L.rows.map((r) => (
                <tr key={r.id} className="border-t border-line">
                  <td className="py-2 pr-3">
                    <div className="flex items-center gap-2">
                      <PinChip n={r.n} status={r.status} />
                      <div>
                        <p className="font-medium text-ink">{r.name}</p>
                        <p className="text-xs text-muted">{r.kindLabel}</p>
                      </div>
                    </div>
                  </td>
                  <td className="py-2 pr-3">
                    <div className="flex items-center gap-2">
                      <div className="relative h-1.5 flex-1 rounded-full bg-line">
                        <div
                          className="absolute inset-y-0 left-0 rounded-full"
                          style={{
                            width: `${(r.barFrac * 100).toFixed(1)}%`,
                            background:
                              r.status === "unscreened" ? "var(--muted)" : STATUS_FILL[r.status],
                            opacity: r.status === "unscreened" ? 0.4 : 0.85,
                          }}
                        />
                      </div>
                      <span className="w-14 text-right whitespace-nowrap tabular-nums">
                        {r.distanceKm.toFixed(1)} km
                      </span>
                    </div>
                  </td>
                  <td className="py-2 pr-3 text-right">
                    <p className={`font-semibold ${STATUS_TEXT[r.status]}`}>{r.statusLabel}</p>
                    <p className="text-xs whitespace-nowrap text-muted">{r.detail}</p>
                  </td>
                  <td className="py-2 text-right tabular-nums">{r.arrival}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted">No receptors entered.</p>
      )}
    </div>
  );
}
