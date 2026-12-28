"""Design-storm and river-flood studies (New study phase 2), run by Boann directly. Design storm: rain on the grid
with rainfall losses. River flood: an inflow hydrograph at the dam (see run_river).

The DWR and DamIT Runners route a breach hydrograph; neither takes rain on the grid. Boann does (its TOML case:
[sources] rain, [losses] scs, Boann 11.2.0), so a storm study builds a Boann case and runs it through Boann's own
command line from the plugins' copy of Boann (the boann/ folder under DamSafety_Core / damit_runner), in the QGIS
Python that has numpy and GDAL (qgis_run._python_for). The raster work (DEM onto a metric grid, land cover onto the
same grid, the curve-number grid) runs in that Python too, in storm_case.py; this module stays stdlib-only.

The storm: the Atlas 14 depth for the chosen duration and recurrence interval at the dam (rainfall.py, on the record),
spread over the duration by the alternating-block method (Chow, Maidment and Mays 1988, Applied Hydrology, section
14.4): depths for 1, 2, ... n steps read off the depth-duration curve (log-log between Atlas 14's durations), the
increments ranked and placed alternately either side of the middle. The rain falls on the whole grid; water from
upstream of the grid is not in the run, so the study checks the grid against the dam's drainage area.

Losses: SCS curve number (Boann's `losses scs`), from the land cover and one hydrologic soil group for the whole area
(the engineer's choice) through `boann losses cn` (TR-55 table), else one curve number; or none.

Results: Boann's peak depth, speed, water surface and arrival grids, written under the Runner's names and units
(Depth (Max).tif ft, Velocity (Max).tif ft/s, WSE (Max).tif ft, Arrival Time.tif h) in the dam folder's storm/, so
Import this run reads them like a Runner run.
"""

from __future__ import annotations

import json
import math
import os
import threading
from pathlib import Path

#: Atlas 14's durations in minutes (rainfall.DURATIONS order).
DURATION_MIN = {"5-min": 5, "10-min": 10, "15-min": 15, "30-min": 30, "60-min": 60, "2-hr": 120, "3-hr": 180,
                "6-hr": 360, "12-hr": 720, "24-hr": 1440, "2-day": 2880, "3-day": 4320, "4-day": 5760,
                "7-day": 10080, "10-day": 14400, "20-day": 28800, "30-day": 43200, "45-day": 64800,
                "60-day": 86400}
#: The storms a study offers (duration labels) and the recurrence intervals (years).
STORM_DURATIONS = ("6-hr", "12-hr", "24-hr", "2-day", "3-day")
STORM_ARI = (10, 25, 50, 100, 200, 500, 1000)
DEFAULT_STEP_MIN = 15.0
#: Hours simulated after the rain stops, so the water drains to its peaks downstream.
DEFAULT_AFTER_HR = 12.0
HSG = ("A", "B", "C", "D")
DEFAULT_HSG = "C"
DEFAULT_CN = 80.0
LOSS_METHODS = ("scs", "none")


class StormError(RuntimeError):
    pass


def depth_at(rainfall: dict, minutes: float, ari: int) -> float:
    """Atlas 14 depth (in) for a duration in minutes and an ARI: log-log between the table's durations, linear in
    duration from zero below the shortest. StormError when the ARI is not in the table."""
    aris = [int(a) for a in rainfall.get("ari", [])]
    if ari not in aris:
        raise StormError(f"the rainfall table has no {ari}-year column")
    j = aris.index(ari)
    pts = sorted((float(DURATION_MIN[d]), float(row[j])) for d, row in zip(rainfall["durations"], rainfall["depthIn"])
                 if d in DURATION_MIN)
    if not pts:
        raise StormError("the rainfall table has no durations")
    if minutes <= pts[0][0]:
        return pts[0][1] * minutes / pts[0][0]
    for (t0, d0), (t1, d1) in zip(pts, pts[1:]):
        if minutes <= t1:
            if d0 <= 0 or d1 <= 0:
                return d0 + (d1 - d0) * (minutes - t0) / (t1 - t0)
            f = math.log(minutes / t0) / math.log(t1 / t0)
            return math.exp(math.log(d0) + f * (math.log(d1) - math.log(d0)))
    raise StormError(f"{minutes:g} min is longer than the table's longest duration")


def hyetograph(rainfall: dict, duration: str, ari: int, step_min: float = DEFAULT_STEP_MIN) -> list[tuple[float, float]]:
    """Alternating-block design storm: [(start hour, intensity mm/h)] for each step of the storm. The depths add up
    to the Atlas 14 depth for the duration (the last step's cumulative depth is the table's)."""
    if duration not in DURATION_MIN:
        raise StormError(f"unknown storm duration {duration}")
    total_min = float(DURATION_MIN[duration])
    n = int(round(total_min / step_min))
    if n < 1 or abs(n * step_min - total_min) > 1e-6:
        raise StormError(f"{step_min:g} min steps do not divide a {duration} storm")
    cum = [depth_at(rainfall, step_min * k, ari) for k in range(1, n + 1)]
    cum[-1] = depth_at(rainfall, total_min, ari)
    inc = [cum[0]] + [max(cum[k] - cum[k - 1], 0.0) for k in range(1, n)]
    ranked = sorted(inc, reverse=True)
    order = [0.0] * n
    mid = (n - 1) // 2
    for k, depth in enumerate(ranked):
        # largest in the middle, then alternately right and left of it
        off = (k + 1) // 2
        pos = mid + off if k % 2 == 1 else mid - off
        if not 0 <= pos < n:
            pos = mid - off if k % 2 == 1 else mid + off
        order[pos] = depth
    per_hr = 60.0 / step_min
    return [(k * step_min / 60.0, order[k] * 25.4 * per_hr) for k in range(n)]


def storm_depth_in(series: list[tuple[float, float]], step_min: float = DEFAULT_STEP_MIN) -> float:
    return sum(mm_h * step_min / 60.0 for _t, mm_h in series) / 25.4


def rain_file_text(series: list[tuple[float, float]], step_min: float = DEFAULT_STEP_MIN,
                   label: str = "design storm") -> str:
    """Boann's .rain file (deckio.read_rain: "<count> hours", then "<mm/h> <hour>" lines, linear between times):
    each block as a flat step (its rate at its start and one second before its end), then zero."""
    rows: list[tuple[float, float]] = []
    step_h = step_min / 60.0
    eps = 1.0 / 3600.0
    for t, r in series:
        rows.append((r, t))
        rows.append((r, t + step_h - eps))
    end = series[-1][0] + step_h if series else 0.0
    rows.append((0.0, end))
    body = "\n".join(f"{r:.4f} {t:.6f}" for r, t in rows)
    return f"{label} (mm/h, hours), written by DamIT Desk\n{len(rows)} hours\n{body}\n"


def utm_epsg(lon: float, lat: float) -> int:
    """NAD83 / UTM zone EPSG for a point in the lower 48 (269xx), else WGS 84 / UTM (326xx / 327xx)."""
    zone = int((lon + 180.0) // 6.0) + 1
    if 24.0 <= lat <= 50.0 and -125.0 <= lon <= -66.0:
        return 26900 + zone
    return (32600 if lat >= 0 else 32700) + zone


def find_boann_root(profile_dir: Path | None, profile: str, environ=None) -> Path | None:
    """The folder holding the `boann` package to run (boann/hydro/cli.py inside): DAMIT_BOANN_HOME, else the
    plugins' own copy (engines.BOANN_DIRS)."""
    from damit_desktop import engines

    env = (environ if environ is not None else os.environ).get("DAMIT_BOANN_HOME", "").strip()
    if env:
        p = Path(env).expanduser()
        return p if (p / "boann" / "hydro" / "cli.py").is_file() else None
    if profile_dir is None:
        return None
    plugins = Path(profile_dir) / "python" / "plugins"
    for name in engines.BOANN_DIRS.get(profile, ()):
        if (plugins / name / "boann" / "hydro" / "cli.py").is_file():
            return plugins / name
    return None


def study_folder(root: Path, dam: dict, log) -> tuple[str, Path]:
    """(the dam's folder name, <work>/dams/<name>): where a storm or river study of this dam goes, the folder the
    hand-off writes its dam.json in (handoff.dam_folder_name).

    Never named by what the NID box holds: every dam whose box said NEW had its study in <work>/dams/NEW, the second
    dam's run over the first one's (DWR_Plugins #811). A dams/NEW left from then is not used, and the log says so."""
    from damit_desktop.handoff import dam_folder_name, old_placeholder_folder_note

    name = dam_folder_name(dam)
    note = old_placeholder_folder_note(root, dam)
    if note:
        log(note)
    return name, root / "dams" / name


def run_storm(dam: dict, options: dict, work: str | None, log, cancel: threading.Event | None = None,
              runner=None) -> dict:
    """The "storm" job: build the Boann case for the dam's design storm and run it. options: duration, ari, hsg,
    cn, losses, cell, solver, afterHr, extent (lon/lat box, the DEM's), dem, demUnits. Result: {"ok", "folder",
    "runFolder", "depthRaster", ...}."""
    from damit_desktop import qgis_run as q

    dam = dam or {}
    root = q.work_dir(work)
    dam_id, folder = study_folder(root, dam, log)
    out = folder / "storm"
    rain = dam.get("rainfall") if isinstance(dam.get("rainfall"), dict) else None
    fail = {"ok": False, "stopped": True, "work": str(root), "folder": str(folder)}
    if not rain:
        log("No Atlas 14 rainfall on this dam: open the study's Inputs so the desk loads it, then run again.")
        return fail
    duration = str(options.get("duration") or "24-hr")
    try:
        ari = int(options.get("ari") or 100)
        step = float(options.get("stepMin") or DEFAULT_STEP_MIN)
        series = hyetograph(rain, duration, ari, step)
    except (StormError, ValueError, TypeError) as exc:
        log(f"The design storm could not be built: {exc}")
        return fail
    dem = q._raster(options.get("dem")) or q._raster(dam.get("demPath")) or q.localdem.read_dem_path(q.DESK_SETTINGS_FILE)
    if not dem:
        log("No DEM: a storm study needs terrain on the computer. Use Download DEM… in the study's Inputs.")
        return fail
    point = q._crest_lonlat(dam) or q._lonlat(dam)
    if point is None:
        log("No dam location, so the storm grid cannot be placed.")
        return fail
    boann_root = find_boann_root(q._profile_dir(), "nd" if q.desk_profile.is_nd() else "us")
    if boann_root is None:
        log("Boann's code was not found in the plugins (boann/hydro/cli.py under DamSafety_Core or damit_runner), so "
            "the storm was not run. Update the plugins, or set DAMIT_BOANN_HOME to a Boann folder.")
        return {**fail, "engineProblem": "Boann was not found in the plugins"}
    losses = str(options.get("losses") or "scs")
    if losses not in LOSS_METHODS:
        losses = "scs"
    hsg = str(options.get("hsg") or DEFAULT_HSG).upper()
    if hsg not in HSG:
        hsg = DEFAULT_HSG
    lc = dam.get("landcover") if isinstance(dam.get("landcover"), dict) else {}
    nlcd = q._raster(lc.get("path"))
    after = float(options.get("afterHr") or DEFAULT_AFTER_HR)
    hours = series[-1][0] + step / 60.0 + after
    cell = float(options.get("cell") or (dam.get("lisflood") or {}).get("cellSizeM") or 10.0)
    box = options.get("extent") if isinstance(options.get("extent"), list) and len(options["extent"]) == 4 else None
    out.mkdir(parents=True, exist_ok=True)
    (out / "storm.rain").write_text(rain_file_text(series, step, f"{duration} {ari}-year Atlas 14 storm"),
                                    encoding="utf-8")
    case = {
        "dem": dem, "demUnits": str(options.get("demUnits") or dam.get("demUnits") or "auto"),
        "extent": box, "point": list(point), "epsg": utm_epsg(point[0], point[1]), "cell": cell,
        "nlcd": nlcd, "useLandcover": bool(lc.get("use") and nlcd), "manningN": float(options.get("manningN") or 0.05),
        "losses": losses, "hsg": "ABCD".index(hsg) + 1, "cn": float(options.get("cn") or DEFAULT_CN),
        "rain": "storm.rain", "simHours": hours, "solver": str(options.get("solver") or "acc"),
        "boannRoot": str(boann_root), "out": str(out),
        "about": f"{dam.get('name') or dam_id}: {duration} {ari}-year storm, {storm_depth_in(series, step):.2f} in",
    }
    (out / "storm_case.json").write_text(json.dumps(case, indent=1), encoding="utf-8")
    log(f"Design storm: {duration}, {ari}-year, {storm_depth_in(series, step):.2f} in at the dam "
        f"({rain.get('region') or 'Atlas 14'}), alternating blocks of {step:g} min; {after:g} h after the rain.")
    log("Losses: " + ("none (all rain runs off)" if losses == "none" else
                      f"SCS curve number from the land cover and soil group {hsg}" if nlcd else
                      f"SCS curve number {case['cn']:g} everywhere (no land cover downloaded)"))
    py = q._python_for("")
    helper = Path(__file__).with_name("storm_case.py")
    cmd = [py, str(helper), str(out / "storm_case.json")]
    run = runner or (lambda c: q._run_logged(c, log, timeout=None, cancel=cancel))
    code, text = run(cmd)
    if cancel is not None and cancel.is_set():
        log("The storm run was cancelled.")
        return {**fail, "cancelled": True}
    # folder = the storm folder, so Import this run reads the storm rasters, not a dam-break run beside them
    result = {"ok": code == 0, "stopped": code != 0, "work": str(root), "folder": str(out), "runFolder": str(out)}
    for key, name in (("depthRaster", "Depth (Max).tif"), ("velocityRaster", "Velocity (Max).tif"),
                      ("wseRaster", "WSE (Max).tif"), ("arrivalRaster", "Arrival Time.tif")):
        if code == 0 and (out / name).is_file():
            result[key] = str(out / name)
    log("Storm run finished." if code == 0 else "The storm run failed (see above).")
    return result


# ---- river-flood studies ------------------------------------------------------------------------------------------

#: The hydrograph's shape exponent: q/qp = (t/tp * exp(1 - t/tp))**m, the gamma-function form of the NRCS
#: dimensionless unit hydrograph (NEH 630 ch. 16; m = 3.7 gives its 484 peak rate factor).
RIVER_SHAPE_M = 3.7
DEFAULT_TP_HR = 6.0
#: Hours simulated after the hydrograph ends.
DEFAULT_RIVER_AFTER_HR = 6.0
#: The inflow goes in at the lowest ground within this distance of the dam (the outlet channel below it).
DEFAULT_INFLOW_RADIUS_M = 150.0
CFS_M3S = 0.028316846592


def river_hydrograph(peak_cfs: float, tp_hr: float, base_cfs: float = 0.0, steps_to_peak: int = 12,
                     m: float = RIVER_SHAPE_M) -> list[tuple[float, float]]:
    """[(hour, cfs)]: base flow plus the gamma-shaped flood rising to `peak_cfs` above base at `tp_hr`, run on until
    the flood is under 1 % of its peak, then base flow."""
    if not (peak_cfs > 0 and math.isfinite(peak_cfs)):
        raise StormError("the peak flow must be above zero")
    if not (tp_hr > 0 and math.isfinite(tp_hr)):
        raise StormError("the time to peak must be above zero")
    base = max(0.0, float(base_cfs or 0.0))
    dt = tp_hr / steps_to_peak
    out, k = [], 0
    while True:
        t = k * dt
        r = t / tp_hr
        f = (r * math.exp(1.0 - r)) ** m if r > 0 else 0.0
        out.append((t, base + peak_cfs * f))
        if r > 1.0 and f < 0.01:
            break
        k += 1
    # then base flow: one step down to it (the engine holds the last value past the end of a series)
    out.append(((k + 1) * dt, base))
    return out


def flood_volume_acft(series: list[tuple[float, float]], base_cfs: float = 0.0) -> float:
    """The flood volume above base flow, acre-feet (trapezoids)."""
    v = sum((t1 - t0) * 3600.0 * ((q0 + q1) / 2 - base_cfs) for (t0, q0), (t1, q1) in zip(series, series[1:]))
    return v / 43560.0


def bdy_text(series: list[tuple[float, float]], cell_m: float, label: str) -> str:
    """Boann's .bdy for one point inflow called "inflow": QVAR values per unit width (m2/s, the flow over the cell
    width), times in hours."""
    rows = "\n".join(f"{q * CFS_M3S / cell_m:.6f} {t:.6f}" for t, q in series)
    return f"{label}\ninflow\n{len(series)} hours\n{rows}\n"


def run_river(dam: dict, options: dict, work: str | None, log, cancel: threading.Event | None = None,
              runner=None) -> dict:
    """The "river" job: an inflow hydrograph at the dam (peak flow, time to peak, base flow) run down the valley by
    Boann. options: peakCfs, tpHr, baseCfs, afterHr, cell, solver, extent, dem, demUnits, radiusM. The water goes in
    at the lowest ground within radiusM of the dam: the outlet channel at the toe, not the reservoir."""
    from damit_desktop import qgis_run as q

    dam = dam or {}
    root = q.work_dir(work)
    dam_id, folder = study_folder(root, dam, log)
    out = folder / "river"
    fail = {"ok": False, "stopped": True, "work": str(root), "folder": str(folder)}
    try:
        peak = float(options.get("peakCfs") or 0)
        tp = float(options.get("tpHr") or DEFAULT_TP_HR)
        base = float(options.get("baseCfs") or 0)
        series = river_hydrograph(peak, tp, base)
    except (StormError, ValueError, TypeError) as exc:
        log(f"The inflow hydrograph could not be built: {exc}")
        return fail
    dem = q._raster(options.get("dem")) or q._raster(dam.get("demPath")) or q.localdem.read_dem_path(q.DESK_SETTINGS_FILE)
    if not dem:
        log("No DEM: a river study needs terrain on the computer. Use Download DEM… in the study's Inputs.")
        return fail
    point = q._crest_lonlat(dam) or q._lonlat(dam)
    if point is None:
        log("No dam location, so the inflow cannot be placed.")
        return fail
    boann_root = find_boann_root(q._profile_dir(), "nd" if q.desk_profile.is_nd() else "us")
    if boann_root is None:
        log("Boann's code was not found in the plugins (boann/hydro/cli.py under DamSafety_Core or damit_runner), so "
            "the river flood was not run. Update the plugins, or set DAMIT_BOANN_HOME to a Boann folder.")
        return {**fail, "engineProblem": "Boann was not found in the plugins"}
    after = float(options.get("afterHr") or DEFAULT_RIVER_AFTER_HR)
    hours = series[-1][0] + after
    cell = float(options.get("cell") or (dam.get("lisflood") or {}).get("cellSizeM") or 10.0)
    box = options.get("extent") if isinstance(options.get("extent"), list) and len(options["extent"]) == 4 else None
    lc = dam.get("landcover") if isinstance(dam.get("landcover"), dict) else {}
    nlcd = q._raster(lc.get("path"))
    out.mkdir(parents=True, exist_ok=True)
    vol = flood_volume_acft(series, base)
    about = f"{dam.get('name') or dam_id}: river flood, peak {peak + base:,.0f} cfs at {tp:g} h"
    (out / "river.bdy").write_text(bdy_text(series, cell, about), encoding="utf-8")
    case = {
        "kind": "river", "dem": dem, "demUnits": str(options.get("demUnits") or dam.get("demUnits") or "auto"),
        "extent": box, "point": list(point), "epsg": utm_epsg(point[0], point[1]), "cell": cell,
        "nlcd": nlcd if lc.get("use") else None, "useLandcover": bool(lc.get("use") and nlcd),
        "manningN": float(options.get("manningN") or 0.05), "losses": "none", "bdy": "river.bdy",
        "inflowRadiusM": float(options.get("radiusM") or DEFAULT_INFLOW_RADIUS_M), "simHours": hours,
        "solver": str(options.get("solver") or "acc"), "boannRoot": str(boann_root), "out": str(out), "about": about,
    }
    (out / "river_case.json").write_text(json.dumps(case, indent=1), encoding="utf-8")
    log(f"River flood: peak {peak + base:,.0f} cfs ({peak:,.0f} above a base of {base:,.0f}) at {tp:g} h, "
        f"{series[-1][0]:.1f} h long, {vol:,.0f} ac-ft above base; {after:g} h after it.")
    py = q._python_for("")
    helper = Path(__file__).with_name("storm_case.py")
    cmd = [py, str(helper), str(out / "river_case.json")]
    run = runner or (lambda c: q._run_logged(c, log, timeout=None, cancel=cancel))
    code, _text = run(cmd)
    if cancel is not None and cancel.is_set():
        log("The river run was cancelled.")
        return {**fail, "cancelled": True}
    result = {"ok": code == 0, "stopped": code != 0, "work": str(root), "folder": str(out), "runFolder": str(out)}
    for key, name in (("depthRaster", "Depth (Max).tif"), ("velocityRaster", "Velocity (Max).tif"),
                      ("wseRaster", "WSE (Max).tif"), ("arrivalRaster", "Arrival Time.tif")):
        if code == 0 and (out / name).is_file():
            result[key] = str(out / name)
    log("River run finished." if code == 0 else "The river run failed (see above).")
    return result
