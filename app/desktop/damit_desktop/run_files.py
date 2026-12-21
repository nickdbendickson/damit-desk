"""A finished run's folders (field test 2026-12-01): open them in the file manager, find the run's rasters for
"Import this run", and open them in QGIS through the suite's launcher.

Only folders under the desk's allowed work roots (qgis_run.allowed_work_roots: ~/DamITDams, DAMIT_WORK,
DAMIT_WORK_ROOTS) are opened or read. QGIS is only ever started through a suite launcher (open-damsafety-qgis /
open-damit-qgis), which names its own QGIS profile and profiles folder, never the computer's default QGIS profile.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

from damit_desktop import profile as desk_profile
from damit_desktop import qgis_run

#: The run's result rasters, as the Runner writes them into the dam folder (Results step names: raster-meta.ts).
RUN_RASTERS = ("Depth (Max).tif", "Velocity (Max).tif", "WSE (Max).tif", "Arrival Time.tif")
#: Also offered to QGIS (not imported: the Results step does not read the terrain).
QGIS_RASTERS = (*RUN_RASTERS, "Model Terrain (LISFLOOD).tif")
QGIS_VECTORS = ("dam_line.geojson", "dam_point.geojson")
#: Largest raster the page may fetch for Import this run.
MAX_RUN_FILE = 1_000_000_000
#: How deep below the dam folder the rasters are looked for (the Runner may keep them in a run subfolder).
SEARCH_DEPTH = 3


class RunFilesError(ValueError):
    """The path is not one the desk may open or read."""


def _real(path) -> Path | None:
    try:
        text = str(path or "").strip()
        if not text or "\x00" in text:
            return None
        return Path(text).expanduser().resolve()
    except (OSError, RuntimeError, ValueError):
        return None


def allowed(path) -> Path:
    """The resolved path when it is one of the allowed work roots or inside one; else RunFilesError."""
    real = _real(path)
    if real is None:
        raise RunFilesError("not a valid path")
    for root in qgis_run.allowed_work_roots():
        if real == root or root in real.parents:
            return real
    roots = ", ".join(str(r) for r in qgis_run.allowed_work_roots())
    raise RunFilesError(f"the desk only opens folders inside its work folders ({roots})")


def _opener():
    """The OS file manager: os.startfile on Windows, `open` on macOS, xdg-open elsewhere."""
    if os.name == "nt":
        return lambda p: os.startfile(str(p))  # noqa: S606 (a folder the desk wrote, checked by allowed())
    cmd = "open" if sys.platform == "darwin" else "xdg-open"
    return lambda p: subprocess.Popen([cmd, str(p)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                      start_new_session=True)


def open_path(path, opener=None) -> dict:
    """POST /api/open {path}: show a folder (or a file's folder) in the OS file manager."""
    real = allowed(path)
    if not real.exists():
        raise RunFilesError(f"{real} does not exist (yet)")
    (opener or _opener())(real)
    return {"ok": True, "path": str(real)}


def _find(folder: Path, name: str, depth: int = SEARCH_DEPTH) -> Path | None:
    """`name` in folder, else the newest file of that name up to `depth` folders below (case-insensitive)."""
    direct = folder / name
    if direct.is_file():
        return direct
    want = name.lower()
    best: Path | None = None
    base = len(folder.parts)
    for here, dirs, files in os.walk(folder):
        if len(Path(here).parts) - base >= depth:
            dirs[:] = []
        dirs[:] = [d for d in dirs if not d.startswith((".", "_previous"))]
        for f in files:
            if f.lower() == want:
                p = Path(here) / f
                try:
                    if best is None or p.stat().st_mtime > best.stat().st_mtime:
                        best = p
                except OSError:
                    continue
    return best


def run_rasters(dam_folder) -> dict:
    """GET /api/run/files?folder=: the run's Depth / Velocity / WSE / Arrival rasters in a dam folder."""
    folder = allowed(dam_folder)
    if not folder.is_dir():
        raise RunFilesError(f"{folder} is not a folder")
    files = []
    for name in RUN_RASTERS:
        p = _find(folder, name)
        if p is not None:
            files.append({"name": name, "path": str(p), "size": p.stat().st_size})
    return {"folder": str(folder), "files": files}


def run_file(path) -> Path:
    """GET /api/run/file?path=: one of the run's rasters (by name), for Import this run."""
    real = allowed(path)
    # By name as _find matched it: case-insensitively, so a raster run_rasters listed is never refused here (#77).
    if real.name.lower() not in {n.lower() for n in RUN_RASTERS} or not real.is_file():
        raise RunFilesError("only a run's Depth / Velocity / WSE / Arrival rasters are sent")
    if real.stat().st_size > MAX_RUN_FILE:
        raise RunFilesError(f"{real.name} is larger than {MAX_RUN_FILE // 1_000_000} MB")
    return real


# ---------------------------------------------------------------------------------------------------------- QGIS

#: The suite's QGIS launchers (dam-suite install-all): the profile each one opens. Searched in DAMSUITE_PREFIX (and
#: DAMSAFETY_PREFIX for the DWR suite), then ~/dam-suite.
LAUNCHERS = {"nd": ("open-damsafety-qgis",), "us": ("open-damit-qgis",)}


def _prefixes(environ=None) -> list[Path]:
    env = os.environ if environ is None else environ
    out = []
    for var in ("DAMSUITE_PREFIX", "DAMSAFETY_PREFIX", "DAMSUITE_SANDBOX"):
        raw = (env.get(var) or "").strip()
        if raw:
            out.append(Path(raw).expanduser())
    out += [Path.home() / "dam-suite", Path.home() / "dwr-dam-suite"]
    seen, uniq = set(), []
    for p in out:
        key = str(p).lower() if os.name == "nt" else str(p)
        if key not in seen:
            seen.add(key)
            uniq.append(p)
    return uniq


def find_qgis_launcher(profile: str | None = None, environ=None) -> Path | None:
    """The suite's QGIS launcher for the desk profile (open-damsafety-qgis for ND, open-damit-qgis for US), or None.
    Never a plain QGIS: the launcher names the suite's own QGIS profile."""
    prof = desk_profile.normalize(profile) if profile else ("nd" if desk_profile.is_nd() else "us")
    ext = ".cmd" if os.name == "nt" else ".sh"
    for prefix in _prefixes(environ):
        for name in LAUNCHERS[prof]:
            p = prefix / (name + ext)
            if p.is_file():
                return p
    return None


def qgis_layers(dam_folder: Path) -> list[str]:
    """What Open in QGIS loads from a dam folder, when present: the run's rasters and the model terrain, the
    classification GeoPackages (outputs/Classification/*.gpkg), the dam line and the dam point."""
    folder = Path(dam_folder)
    out: list[str] = []
    for name in QGIS_RASTERS:
        p = _find(folder, name)
        if p is not None:
            out.append(str(p))
    cls = folder / "outputs" / "Classification"
    if cls.is_dir():
        out += [str(p) for p in sorted(cls.glob("*.gpkg"))]
    for name in QGIS_VECTORS:
        if (folder / name).is_file():
            out.append(str(folder / name))
    return out


_SCRIPT = '''# Written by DamIT Desk (Open in QGIS): loads this dam folder's layers. Safe to delete.
import json
import os

from qgis.core import QgsProject, QgsRasterLayer, QgsVectorLayer
from qgis.utils import iface

LAYERS = json.loads({layers!r})
for path in LAYERS:
    name = os.path.splitext(os.path.basename(path))[0]
    if path.lower().endswith((".tif", ".tiff", ".asc")):
        layer = QgsRasterLayer(path, name)
    else:
        layer = QgsVectorLayer(path, name, "ogr")
    if layer.isValid():
        QgsProject.instance().addMapLayer(layer)
    else:
        print("DamIT Desk: could not load " + path)
if iface is not None and LAYERS:
    iface.zoomToActiveLayer()
'''


def write_qgis_script(dam_folder: Path, layers: list[str]) -> Path:
    """<dam folder>/_desk/open_in_qgis.py: a PyQGIS startup script (qgis --code) that loads the layers."""
    out = Path(dam_folder) / "_desk" / "open_in_qgis.py"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(_SCRIPT.format(layers=json.dumps(layers)), encoding="utf-8")
    return out


def launch_command(launcher: Path, script: Path):
    """The launcher with `--code <script>`. On Windows one cmd.exe /s /c line with each path quoted (cmd's own rule
    for a quoted program and quoted arguments); elsewhere an argv for /bin/sh."""
    if os.name == "nt":
        return f'cmd.exe /s /c ""{launcher}" --code "{script}""'
    return ["/bin/sh", str(launcher), "--code", str(script)]


def _spawn(argv) -> None:
    """Start the launcher detached from the desk (it outlives the desk; its output is not read)."""
    kw: dict = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL,
                "close_fds": True}
    if os.name == "nt":
        kw["creationflags"] = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    else:
        kw["start_new_session"] = True
    subprocess.Popen(argv, **kw)  # noqa: S603 (the suite's own launcher; arguments are paths the desk wrote)


def open_qgis(dam_folder, profile: str | None = None, spawn=None, environ=None) -> dict:
    """POST /api/open_qgis {damFolder}: the suite's QGIS (its own profile) with the dam folder's layers."""
    folder = allowed(dam_folder)
    if not folder.is_dir():
        raise RunFilesError(f"{folder} is not a folder")
    launcher = find_qgis_launcher(profile, environ)
    if launcher is None:
        raise RunFilesError("no QGIS launcher of the dam suite was found (open-damit-qgis / open-damsafety-qgis)")
    layers = qgis_layers(folder)
    script = write_qgis_script(folder, layers)
    (spawn or _spawn)(launch_command(launcher, script))
    return {"ok": True, "launcher": str(launcher), "layers": layers, "script": str(script)}
