"""Build and run a design-storm or river-flood Boann case (DamIT Desk storm and river studies, storm.py). Runs in the
QGIS Python (numpy, GDAL), not in the desk's own: `python storm_case.py storm_case.json`.

A river case ("kind": "river") has no rain and no losses: an inflow hydrograph (run.bdy, written by storm.py) enters
at one point, the lowest ground within `inflowRadiusM` of the dam (the channel at the toe, below the reservoir).

From the case JSON storm.py writes:
1. the DEM onto a metric UTM grid at the study's cell size over the study area (bilinear; feet -> metres) -> dem.asc;
2. the NLCD land cover onto the same grid (nearest) -> nlcd.asc; with land-cover roughness on, n.asc from the
   DamSafety Runner's NLCD table of Manning's n;
3. losses: `boann losses cn --landcover nlcd.asc --hsg hsg.asc` (one soil group everywhere) -> cn.asc, else one cn;
4. case.toml ([domain] [time] [sources] rain + free edges [output] [solver] [losses]) and `boann run case.toml`;
5. Boann's peak grids under the Runner's names and units: Depth (Max).tif ft, Velocity (Max).tif ft/s,
   WSE (Max).tif ft, Arrival Time.tif h.
Prints "STORM_RESULT: <folder>" at the end.
"""
import json
import os
import subprocess
import sys

FT = 0.3048
#: DamSafety Runner core/nd_data.NLCD_N (open water 0.035 ... high-intensity developed 0.15).
NLCD_N = {11: 0.035, 12: 0.030, 21: 0.035, 22: 0.080, 23: 0.100, 24: 0.150, 31: 0.030, 41: 0.100, 42: 0.110,
          43: 0.100, 51: 0.050, 52: 0.050, 71: 0.035, 72: 0.035, 73: 0.030, 74: 0.030, 81: 0.035, 82: 0.040,
          90: 0.100, 95: 0.070}
def say(text):
    print(text, flush=True)


def _bounds(gdal, osr, case):
    """The study box in the UTM CRS (from the lon/lat box, else the DEM's own extent), snapped to the cell."""
    import math

    utm = osr.SpatialReference()
    utm.ImportFromEPSG(int(case["epsg"]))
    utm.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    ll = osr.SpatialReference()
    ll.ImportFromEPSG(4326)
    ll.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    c = float(case["cell"])
    # The DEM's own footprint in the UTM CRS is a turned rectangle: keep the upright box inside it (the second
    # smallest and second largest corner x and y), so no edge of the model grid falls outside the DEM.
    ds = gdal.Open(case["dem"])
    gt = ds.GetGeoTransform()
    src = osr.SpatialReference(wkt=ds.GetProjection())
    src.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    t2 = osr.CoordinateTransformation(src, utm)
    xs = (gt[0], gt[0] + gt[1] * ds.RasterXSize)
    ys = (gt[3], gt[3] + gt[5] * ds.RasterYSize)
    dp = [t2.TransformPoint(x, y)[:2] for x in xs for y in ys]
    cx, cy = sorted(p[0] for p in dp), sorted(p[1] for p in dp)
    xmin, xmax = math.ceil(cx[1] / c) * c + c, math.floor(cx[2] / c) * c - c
    ymin, ymax = math.ceil(cy[1] / c) * c + c, math.floor(cy[2] / c) * c - c
    box = case.get("extent")
    if box:
        # a lon/lat box was asked for (the study area): its upright box, inside the DEM's
        t = osr.CoordinateTransformation(ll, utm)
        w, s, e, n = box
        pts = [t.TransformPoint(lo, la)[:2] for lo in (w, (w + e) / 2, e) for la in (s, (s + n) / 2, n)]
        xmin = max(xmin, math.floor(min(p[0] for p in pts) / c) * c)
        ymin = max(ymin, math.floor(min(p[1] for p in pts) / c) * c)
        xmax = min(xmax, math.ceil(max(p[0] for p in pts) / c) * c)
        ymax = min(ymax, math.ceil(max(p[1] for p in pts) / c) * c)
    if xmax - xmin < 5 * c or ymax - ymin < 5 * c:
        raise SystemExit("The study area and the DEM barely overlap; choose a DEM that covers the study area.")
    return utm.ExportToWkt(), (xmin, ymin, xmax, ymax)


def _warp(gdal, src, dst, wkt, bounds, cell, method, out_type, nodata):
    ds = gdal.Warp(dst, src, format="AAIGrid" if dst.endswith(".asc") else "GTiff", dstSRS=wkt,
                   outputBounds=bounds, xRes=cell, yRes=cell, resampleAlg=method, outputType=out_type,
                   dstNodata=nodata, multithread=True)
    if ds is None:
        raise SystemExit("GDAL could not write {}".format(dst))
    return ds


def _write_asc(path, a, bounds, cell, nodata=-9999.0, fmt="%.4f"):
    import numpy as np

    ny, nx = a.shape
    with open(path, "w") as f:
        f.write("ncols {}\nnrows {}\nxllcorner {:.6f}\nyllcorner {:.6f}\ncellsize {:g}\nNODATA_value {:g}\n".format(
            nx, ny, bounds[0], bounds[1], cell, nodata))
        np.savetxt(f, np.where(np.isfinite(a), a, nodata), fmt=fmt)


def _read(gdal, path):
    import numpy as np

    ds = gdal.Open(path)
    b = ds.GetRasterBand(1)
    a = b.ReadAsArray().astype("float64")
    nd = b.GetNoDataValue()
    if nd is not None:
        a[a == nd] = np.nan
    return a


def _boann(case, args):
    env = dict(os.environ)
    env["PYTHONPATH"] = case["boannRoot"] + (os.pathsep + env["PYTHONPATH"] if env.get("PYTHONPATH") else "")
    cmd = [sys.executable, "-m", "boann.hydro"] + args
    say("Boann: " + " ".join(args))
    proc = subprocess.Popen(cmd, cwd=case["out"], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            universal_newlines=True)
    for line in proc.stdout:
        print(line.rstrip(), flush=True)
    if proc.wait() != 0:
        raise SystemExit("Boann stopped (exit {}).".format(proc.returncode))


def _inflow_cell(gdal, osr, case, wkt, z, bounds, cell):
    """The inflow cell: the lowest ground within the radius of the point (lon, lat), as (x, y) of its centre."""
    import numpy as np

    utm = osr.SpatialReference(wkt=wkt)
    utm.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    ll = osr.SpatialReference()
    ll.ImportFromEPSG(4326)
    ll.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    x0, y0 = osr.CoordinateTransformation(ll, utm).TransformPoint(*case["point"])[:2]
    ny, nx = z.shape
    xs = bounds[0] + (np.arange(nx) + 0.5) * cell
    ys = bounds[3] - (np.arange(ny) + 0.5) * cell
    gx, gy = np.meshgrid(xs, ys)
    r = max(float(case.get("inflowRadiusM") or 150.0), 2.0 * cell)
    near = ((gx - x0) ** 2 + (gy - y0) ** 2 <= r * r) & np.isfinite(z)
    # keep off the grid's outer ring, so the water does not leave by a free edge at once
    near[[0, -1], :] = False
    near[:, [0, -1]] = False
    if not near.any():
        raise SystemExit("The dam is not inside the model grid (or the DEM has no ground there), so the inflow cannot "
                         "be placed. Choose a DEM that covers the dam and the valley below it.")
    i, j = np.unravel_index(int(np.argmin(np.where(near, z, np.inf))), z.shape)
    d = ((xs[j] - x0) ** 2 + (ys[i] - y0) ** 2) ** 0.5
    say("Inflow at the lowest ground within {:.0f} m of the dam: {:.1f} m away, ground {:.2f} m.".format(r, d, z[i, j]))
    return float(xs[j]), float(ys[i])


def main(path):
    import numpy as np
    from osgeo import gdal, osr

    gdal.UseExceptions()
    with open(path) as f:
        case = json.load(f)
    out = case["out"]
    os.makedirs(out, exist_ok=True)
    cell = float(case["cell"])
    wkt, bounds = _bounds(gdal, osr, case)
    nx, ny = int(round((bounds[2] - bounds[0]) / cell)), int(round((bounds[3] - bounds[1]) / cell))
    say("Grid: EPSG:{} {:g} m cells, {} x {} = {:.2f} M cells.".format(case["epsg"], cell, nx, ny, nx * ny / 1e6))
    if nx * ny > 60_000_000:
        raise SystemExit("The grid is {:.0f} M cells: too many for one run. Choose a larger cell or a smaller area."
                         .format(nx * ny / 1e6))
    tmp = os.path.join(out, "dem_utm.tif")
    _warp(gdal, case["dem"], tmp, wkt, bounds, cell, "bilinear", gdal.GDT_Float32, -9999.0)
    z = _read(gdal, tmp)
    units = case.get("demUnits") or "auto"
    if units == "auto":
        src = gdal.Open(case["dem"])  # kept in a name: a band outlives its dataset only while the dataset is held
        unit = (src.GetRasterBand(1).GetUnitType() or "").lower()
        src = None
        units = "feet" if unit in ("ft", "foot", "feet", "us_survey_foot", "ftus") else "meters"
    if units in ("feet", "us_feet"):
        z = z * (1200.0 / 3937.0 if units == "us_feet" else FT)
        say("DEM elevations in feet, converted to metres.")
    holes = int(np.isnan(z).sum())
    if holes:
        say("Warning: {:,} cells have no ground; they are left out of the run.".format(holes))
    _write_asc(os.path.join(out, "dem.asc"), z, bounds, cell, fmt="%.3f")
    os.remove(tmp)
    river = case.get("kind") == "river"
    sources = {"bci": "run.bci"}
    if case.get("rain"):
        sources["rain"] = case["rain"]
    if river:
        sources["bdy"] = case["bdy"]
    with open(os.path.join(out, "run.bci"), "w") as f:
        # free outflow on every edge: water that reaches the edge leaves
        f.write("N {0:.3f} {1:.3f} FREE\nS {0:.3f} {1:.3f} FREE\n".format(bounds[0], bounds[2]))
        f.write("E {0:.3f} {1:.3f} FREE\nW {0:.3f} {1:.3f} FREE\n".format(bounds[1], bounds[3]))
        if river:
            x, y = _inflow_cell(gdal, osr, case, wkt, z, bounds, cell)
            f.write("P {:.3f} {:.3f} QVAR inflow\n".format(x, y))
    domain = ['dem = "dem.asc"', "roughness = {:g}".format(case["manningN"]), "arrival_depth = 0.0305",
              'crs = "EPSG:{}"'.format(case["epsg"])]
    nlcd = None
    if case.get("nlcd"):
        tmp = os.path.join(out, "nlcd_utm.tif")
        _warp(gdal, case["nlcd"], tmp, wkt, bounds, cell, "near", gdal.GDT_Byte, 0)
        nlcd = _read(gdal, tmp)
        os.remove(tmp)
        _write_asc(os.path.join(out, "nlcd.asc"), np.where(nlcd > 0, nlcd, np.nan), bounds, cell, fmt="%.0f")
        if case.get("useLandcover"):
            n = np.full(nlcd.shape, case["manningN"])
            for code, v in NLCD_N.items():
                n[nlcd == code] = v
            _write_asc(os.path.join(out, "n.asc"), n, bounds, cell, fmt="%.3f")
            domain.append('roughness_file = "n.asc"')
            say("Manning's n from land cover (DamSafety Runner NLCD table).")
    losses = []
    if case.get("losses") == "scs" and not river:
        losses = ['method = "scs"', "interval = 60.0", "cn = {:g}".format(case["cn"])]
        if nlcd is not None:
            _write_asc(os.path.join(out, "hsg.asc"), np.full(nlcd.shape, float(case["hsg"])), bounds, cell, fmt="%.0f")
            _boann(case, ["losses", "cn", "--landcover", "nlcd.asc", "--hsg", "hsg.asc", "--out", "cn.asc"])
            losses.append('cn_file = "cn.asc"')
    resroot = "river" if river else "storm"
    toml = ["# " + case["about"], "# Written by DamIT Desk ({} study). Units: metres, seconds.".format(resroot), "",
            "[domain]",
            *domain, "", "[time]", "sim_time = {:.0f}".format(case["simHours"] * 3600.0), "initial_tstep = 1.0",
            "massint = 300.0", "", "[sources]", *['{} = "{}"'.format(k, v) for k, v in sources.items()], "",
            "[output]", 'dirroot = "results"', 'resroot = "{}"'.format(resroot), "saveint = 3600.0", 'outputs = "tif,csv"', "",
            "[solver]", 'name = "{}"'.format(case["solver"])]
    if losses:
        toml += ["", "[losses]", *losses]
    with open(os.path.join(out, "case.toml"), "w") as f:
        f.write("\n".join(toml) + "\n")
    _boann(case, ["run", "case.toml", "--progress"])
    res = os.path.join(out, "results", resroot)
    conv = (("peak_depth", "Depth (Max).tif", 1 / FT, "ft"), ("peak_speed", "Velocity (Max).tif", 1 / FT, "ft/s"),
            ("peak_wse", "WSE (Max).tif", 1 / FT, "ft"), ("arrival_time", "Arrival Time.tif", 1.0, "hours"))
    for name, target, scale, unit in conv:
        src = "{}_{}.tif".format(res, name)
        if not os.path.isfile(src):
            continue
        ds = gdal.Open(src)
        a = ds.GetRasterBand(1).ReadAsArray().astype("float32")
        nd = ds.GetRasterBand(1).GetNoDataValue()
        good = np.isfinite(a) if nd is None else (a != nd) & np.isfinite(a)
        a = np.where(good, a * scale, -9999.0).astype("float32")
        drv = gdal.GetDriverByName("GTiff")
        o = drv.Create(os.path.join(out, target), ds.RasterXSize, ds.RasterYSize, 1, gdal.GDT_Float32,
                       options=["COMPRESS=DEFLATE"])
        o.SetGeoTransform(ds.GetGeoTransform())
        o.SetProjection(ds.GetProjection())
        b = o.GetRasterBand(1)
        b.WriteArray(a)
        b.SetNoDataValue(-9999.0)
        b.SetUnitType(unit)
        o = None
        say("Wrote {} ({}).".format(target, unit))
    say("STORM_RESULT: " + out)


if __name__ == "__main__":
    main(sys.argv[1])
