"""Which flood engines this computer has, and the Install / Locate jobs that fix a missing one (PierreD, 2026-12-01:
"default to boann. build all recommendations").

The desk defaults to Boann, which the plugins carry. LISFLOOD-FP (the engine for final classifications), ANUGA (the
"LISFLOOD-FP, then ANUGA" tier) and HEC-RAS are programs of their own. This module finds them the way the Runners do,
checks that they run, and reports each one for /api/check, GET /api/engines and the flood model's pre-run gate
(qgis_run.run_model). Nothing here starts qgis_process.

What the Runners do without one (installed 2026-11-30): the DamSafety Runner stops with an error when no LISFLOOD-FP
is found (algorithms.py engine_sources); the DamIT Runner falls back to its built-in engine with a warning. Both look
for ANUGA in <conda base>/envs/*anuga* under the usual home folders only, so a sandbox install (C:\\ds\\s\\miniforge3)
is found here and handed to them (ANUGA_PYTHON, NDBREACH_ANUGA_PYTHON).

The paths chosen with Locate / Install are kept in the desk's own damit-desk-settings.json ("lisflood_exe",
"anuga_python"), beside the export folder and the local DEM.
"""

from __future__ import annotations

import glob
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

#: The Runner patch's marker in a LISFLOOD-FP 8.3 build (install-all-windows.ps1 HasText, install-all.sh lf_ok).
LISFLOOD_MARKER = b"inittm_depth"
LISFLOOD_VERSION_TIMEOUT_S = 10.0
#: What the installer checks ANUGA with (install-all-windows.ps1 Make-Env ndanuga). Importing ANUGA takes a while on a
#: cold disk, so the answer is cached per interpreter (path, mtime, size).
ANUGA_IMPORT = "import anuga, gmsh"
ANUGA_IMPORT_TIMEOUT_S = 90.0
ANUGA_ENV = "ndanuga"
ANUGA_SIZE = "about 355 MB to download (the suite downloader), about 1.7 GB on disk"
#: Keys in damit-desk-settings.json.
SETTING_KEYS = {"lisflood": "lisflood_exe", "anuga": "anuga_python"}

FIX_INSTALL_LISFLOOD = "install_lisflood"
FIX_LOCATE_LISFLOOD = "locate_lisflood"
FIX_INSTALL_ANUGA = "install_anuga"
FIX_LOCATE_ANUGA = "locate_anuga"
#: Boann cannot run on this computer: run the flood model on LISFLOOD-FP instead (run-setup.ts fixButton).
FIX_CHOOSE_LISFLOOD = "choose_lisflood"

LISFLOOD_MISSING = "LISFLOOD-FP is not installed on this computer: use Install LISFLOOD-FP or Locate…, or choose Boann"
ANUGA_MISSING = ("ANUGA is not installed on this computer: use Install ANUGA or Locate…, or choose LISFLOOD-FP only "
                 "or Boann")
HECRAS_LINUX_ONLY = "the Runner's HEC-RAS tier needs Linux with Wine (NDBREACH_HECRAS_*) for now"
HECRAS_ENV = ("NDBREACH_HECRAS_WINEPREFIX", "NDBREACH_HECRAS_WINDOWS_DIR", "NDBREACH_HECRAS_LINUX_DIR")

#: The plugin versions that run Boann (qgis_run.ND_RUNNER_BOANN / US_RUNNER_BOANN; layers.py ND_SCREEN_BOANN /
#: US_SCREEN_BOANN): (plugin folder, first version, name).
BOANN_PLUGINS = {
    "nd": (("DamSafety_Runner", (3, 44, 0), "DamSafety Runner"),
           ("DamSafety_Screening", (0, 21, 0), "DamSafety Screening")),
    "us": (("damit_runner", (0, 7, 15), "DamIT Runner"), ("damit_screener", (0, 3, 9), "DamIT Screener")),
}
#: Where each suite keeps Boann's own code.
BOANN_DIRS = {"nd": ("DamSafety_Core", "DamSafety_Runner"), "us": ("damit_runner", "damit_core")}


# --------------------------------------------------------------------------------------------------------------------
# the desk's own settings
# --------------------------------------------------------------------------------------------------------------------
def read_setting(settings_file: Path | None, engine: str) -> str | None:
    """The path saved by Locate / Install for "lisflood" or "anuga", else None."""
    if not settings_file:
        return None
    try:
        data = json.loads(Path(settings_file).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    value = data.get(SETTING_KEYS[engine]) if isinstance(data, dict) else None
    return value.strip() if isinstance(value, str) and value.strip() else None


def save_setting(settings_file: Path | None, engine: str, path: str | None) -> None:
    """Keep (or with None, forget) the engine's path in damit-desk-settings.json, keeping every other key."""
    if not settings_file:
        return
    settings_file = Path(settings_file)
    try:
        data = json.loads(settings_file.read_text(encoding="utf-8")) if settings_file.is_file() else {}
    except (OSError, ValueError):
        data = {}
    if not isinstance(data, dict):
        data = {}
    if path:
        data[SETTING_KEYS[engine]] = str(path)
    else:
        data.pop(SETTING_KEYS[engine], None)
    settings_file.parent.mkdir(parents=True, exist_ok=True)
    tmp = settings_file.with_name(f"{settings_file.name}.{os.getpid()}.{threading.get_ident()}.part")
    tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    os.replace(tmp, settings_file)


# --------------------------------------------------------------------------------------------------------------------
# where things are
# --------------------------------------------------------------------------------------------------------------------
def _env(environ) -> dict:
    return os.environ if environ is None else environ


def is_engine_word(value) -> bool:
    """True for an engine named by word in a LISFLOOD_EXE field (builtin, auto, gpu, gpu-fv, gpu-sgc...), not a path."""
    word = str(value or "").strip().lower()
    return word in ("builtin", "auto") or word.startswith("gpu")


def lisflood_name() -> str:
    return "lisflood.exe" if os.name == "nt" else "lisflood"


def suite_prefixes(environ=None) -> list[Path]:
    """The suite folder (DAMSUITE_PREFIX), then ~/dam-suite: where the installers put bin/lisflood (the Runners look
    in both, nd_data.lisflood_candidates)."""
    env = _env(environ)
    out = []
    raw = (env.get("DAMSUITE_PREFIX") or "").strip()
    if raw:
        out.append(Path(raw).expanduser())
    out.append(Path.home() / "dam-suite")
    return _dedupe(out)


def install_prefix(environ=None) -> Path:
    """Where Install LISFLOOD-FP copies to: DAMSUITE_PREFIX (the launchers set it), else ~/dam-suite."""
    return suite_prefixes(environ)[0]


def conda_bases(environ=None, prefix: str | None = None) -> list[Path]:
    """Conda base folders that may hold the suite's ndanuga env: the base this desk's Python lives in (its sys.prefix
    is <base>/envs/ndqgis when started by the launchers), then <DAMSUITE_PREFIX>/miniforge3 (a sandbox install)."""
    env = _env(environ)
    here = Path(sys.prefix if prefix is None else prefix)
    out = []
    if here.parent.name.lower() == "envs":
        out.append(here.parent.parent)
    elif (here / "conda-meta").is_dir():
        out.append(here)
    raw = (env.get("DAMSUITE_PREFIX") or "").strip()
    if raw:
        out.append(Path(raw).expanduser() / "miniforge3")
    return [p for p in _dedupe(out) if p.is_dir()]


def env_python(env_dir: Path) -> Path:
    """The interpreter inside a conda env: python.exe at its root on Windows, bin/python elsewhere."""
    return env_dir / "python.exe" if os.name == "nt" else env_dir / "bin" / "python"


def _dedupe(paths) -> list[Path]:
    seen, out = set(), []
    for p in paths:
        key = os.path.normcase(str(p))
        if key not in seen:
            seen.add(key)
            out.append(Path(p))
    return out


def qgis_ini(profile_dir: Path | None) -> Path | None:
    """The QGIS profile's QGIS3.ini (QGIS/ on Windows and Linux, qgis.org/ on macOS), where the installer writes the
    Runners' LISFLOOD-FP and ANUGA settings."""
    if not profile_dir:
        return None
    for sub in ("QGIS", "qgis.org"):
        path = Path(profile_dir) / sub / "QGIS3.ini"
        if path.is_file():
            return path
    return None


def ini_value(ini: Path | None, section: str, key: str) -> str | None:
    """One value of a QSettings ini file (QSettings writes a backslash as two)."""
    if not ini:
        return None
    try:
        text = ini.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    inside = False
    for line in text.splitlines():
        s = line.strip()
        if s.startswith("[") and s.endswith("]"):
            inside = s[1:-1] == section
            continue
        if inside and "=" in s:
            k, v = s.split("=", 1)
            if k.strip() == key:
                v = v.strip().strip('"').replace("\\\\", "\\")
                return v or None
    return None


def lisflood_candidates(settings_file: Path | None = None, environ=None,
                        profile_dir: Path | None = None) -> list[tuple[str, str]]:
    """(path, where it comes from), in the order the desk takes them: the desk's own setting (Locate / Install),
    DAMIT_LISFLOOD_EXE, LISFLOOD_EXE, NDBREACH_LISFLOOD, the QGIS profile's Runner settings, the suite's bin folder,
    then PATH (DamSafety Runner nd_data.lisflood_candidates). Engine words (builtin, gpu...) are not paths."""
    env = _env(environ)
    out: list[tuple[object, str]] = [(read_setting(settings_file, "lisflood"), "the desk's setting (Locate / Install)")]
    out += [(env.get(var), var) for var in ("DAMIT_LISFLOOD_EXE", "LISFLOOD_EXE", "NDBREACH_LISFLOOD")]
    ini = qgis_ini(profile_dir)
    for section, key in (("ndsuite", "lisflood_exe"), ("Processing", "Configuration\\NDBREACH_LISFLOOD_EXE"),
                         ("Processing", "Configuration\\DAMIT_RUN_LISFLOOD_EXE")):
        out.append((ini_value(ini, section, key), "the QGIS profile's Runner setting"))
    for root in suite_prefixes(env):
        out.append((root / "bin" / lisflood_name(), "the suite's bin folder"))
    out.append((shutil.which("lisflood", path=env.get("PATH")), "PATH"))
    return [(str(p).strip(), w) for p, w in out if p and str(p).strip() and not is_engine_word(p)]


def anuga_candidates(settings_file: Path | None = None, environ=None, profile_dir: Path | None = None,
                     prefix: str | None = None) -> list[tuple[str, str]]:
    """(interpreter, where it comes from): the desk's own setting, NDBREACH_ANUGA_PYTHON, DAMIT_RUN_ANUGA_PYTHON, the
    QGIS profile's Runner setting, then <conda base>/envs/ndanuga (conda_bases)."""
    env = _env(environ)
    out: list[tuple[object, str]] = [(read_setting(settings_file, "anuga"), "the desk's setting (Locate / Install)")]
    out += [(env.get(var), var) for var in ("NDBREACH_ANUGA_PYTHON", "DAMIT_RUN_ANUGA_PYTHON")]
    ini = qgis_ini(profile_dir)
    for section, key in (("ndsuite", "anuga_python"), ("Processing", "Configuration\\NDBREACH_ANUGA_PYTHON")):
        out.append((ini_value(ini, section, key), "the QGIS profile's Runner setting"))
    for base in conda_bases(env, prefix):
        out.append((env_python(base / "envs" / ANUGA_ENV), f"the conda env {ANUGA_ENV}"))
    return [(str(p).strip(), w) for p, w in out if p and str(p).strip()]


# --------------------------------------------------------------------------------------------------------------------
# does it run
# --------------------------------------------------------------------------------------------------------------------
def _argv(path: str, *args: str) -> list[str]:
    """A .py is not a program (a test's fake engine): run it with this Python."""
    return [sys.executable, path, *args] if path.lower().endswith(".py") else [path, *args]


def _no_window() -> dict:
    return {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)} if os.name == "nt" else {}


def _stamp(path: str) -> tuple | None:
    try:
        st = os.stat(path)
    except OSError:
        return None
    return (st.st_mtime_ns, st.st_size)


#: (engine, path) -> (stamp, result). A changed file (a new install, a rebuilt binary) is tested again.
_VERIFIED: dict[tuple[str, str], tuple[tuple, dict]] = {}
_RUNNING: dict[tuple[str, str], threading.Thread] = {}
_LOCK = threading.Lock()


def _cached(engine: str, path: str, refresh: bool) -> dict | None:
    """The cached answer for this file as it is now. refresh: a failed answer is not reused (an ok one is, while the
    file is unchanged), so Check QGIS hand-off sees an engine installed since."""
    stamp = _stamp(path)
    with _LOCK:
        hit = _VERIFIED.get((engine, path))
    if hit and hit[0] == stamp and (hit[1]["ok"] or not refresh):
        return dict(hit[1])
    return None


def _remember(engine: str, path: str, result: dict) -> dict:
    stamp = _stamp(path)
    if stamp is not None:
        with _LOCK:
            _VERIFIED[(engine, path)] = (stamp, dict(result))
    return result


def _has_marker(path: str) -> bool:
    """True when the file carries LISFLOOD_MARKER (read in blocks, so a large binary is not held in memory)."""
    tail = b""
    with open(path, "rb") as fh:
        while True:
            block = fh.read(1 << 20)
            if not block:
                return False
            if LISFLOOD_MARKER in tail + block:
                return True
            tail = block[-len(LISFLOOD_MARKER):]


def verify_lisflood(path: str, refresh: bool = False) -> dict:
    """{"ok", "version", "problem"}: the file carries the Runner patch's marker and `<exe> -version` prints LISFLOOD
    within LISFLOOD_VERSION_TIMEOUT_S (what the installers check)."""
    if not Path(path).is_file():
        return {"ok": False, "version": "", "problem": f"{path} is not a file"}
    hit = _cached("lisflood", path, refresh)
    if hit:
        return hit
    try:
        marked = _has_marker(path)
    except OSError as exc:
        return {"ok": False, "version": "", "problem": f"{path} cannot be read ({exc})"}
    if not marked:
        return _remember("lisflood", path, {"ok": False, "version": "", "problem": (
            f"{path} is not LISFLOOD-FP 8.3 with the Runner patch (no {LISFLOOD_MARKER.decode()} marker)")})
    try:
        out = subprocess.run(_argv(path, "-version"), capture_output=True, text=True, errors="replace",
                             stdin=subprocess.DEVNULL, timeout=LISFLOOD_VERSION_TIMEOUT_S, **_no_window())
        text = f"{out.stdout or ''}\n{out.stderr or ''}"
    except subprocess.TimeoutExpired:
        return {"ok": False, "version": "", "problem": (
            f"{path} -version did not answer within {LISFLOOD_VERSION_TIMEOUT_S:g} s")}
    except OSError as exc:
        return _remember("lisflood", path, {"ok": False, "version": "", "problem": f"{path} does not run here ({exc})"})
    lines = [ln.strip() for ln in text.splitlines() if "lisflood" in ln.lower()]
    if not lines:
        last = " ".join(text.split())[-200:]
        return _remember("lisflood", path, {"ok": False, "version": "", "problem": (
            f"{path} -version does not print LISFLOOD" + (f": {last}" if last else ""))})
    return _remember("lisflood", path, {"ok": True, "version": lines[0][:200], "problem": ""})


def _test_anuga(path: str) -> dict:
    try:
        out = subprocess.run(_argv(path, "-c", ANUGA_IMPORT), capture_output=True, text=True, errors="replace",
                             stdin=subprocess.DEVNULL, timeout=ANUGA_IMPORT_TIMEOUT_S, **_no_window())
    except subprocess.TimeoutExpired:
        return {"ok": False,
                "problem": f'{path} -c "{ANUGA_IMPORT}" did not finish within {ANUGA_IMPORT_TIMEOUT_S:g} s'}
    except OSError as exc:
        return _remember("anuga", path, {"ok": False, "problem": f"{path} does not run here ({exc})"})
    if out.returncode == 0:
        return _remember("anuga", path, {"ok": True, "problem": ""})
    last = [ln.strip() for ln in (out.stderr or out.stdout or "").splitlines() if ln.strip()][-1:]
    return _remember("anuga", path, {"ok": False, "problem": (
        f'{path} cannot "{ANUGA_IMPORT}"' + (f": {last[0][:200]}" if last else f" (exit {out.returncode})"))})


def verify_anuga(path: str, refresh: bool = False, wait: bool = True) -> dict:
    """{"ok", "problem"}: `<python> -c "import anuga, gmsh"` succeeds (up to ANUGA_IMPORT_TIMEOUT_S, cached per file).
    wait=False never waits for a test not yet cached: it starts one in the background and answers {"ok": None,
    "checking": True}, so GET /api/engines stays fast."""
    if not Path(path).is_file():
        return {"ok": False, "problem": f"{path} is not a file"}
    hit = _cached("anuga", path, refresh)
    if hit:
        return hit
    if wait:
        return _test_anuga(path)
    key = ("anuga", path)
    with _LOCK:
        running = _RUNNING.get(key)
        if running is None or not running.is_alive():
            def test():
                try:
                    _test_anuga(path)
                finally:
                    with _LOCK:
                        _RUNNING.pop(key, None)
            running = _RUNNING[key] = threading.Thread(target=test, daemon=True)
            running.start()
    return {"ok": None, "checking": True, "problem": "being checked (import anuga, gmsh); ask again in a minute"}


# --------------------------------------------------------------------------------------------------------------------
# status
# --------------------------------------------------------------------------------------------------------------------
def _first_file(candidates: list[tuple[str, str]]) -> tuple[str, str, list[str]]:
    """(path, where, the candidates passed over) for the first candidate that is a file; ("", "", ...) when none is.
    The first file is the one a Runner would use; a broken one is reported, not skipped."""
    tried = []
    for path, where in candidates:
        if Path(path).is_file():
            return path, where, tried
        tried.append(f"{path} ({where}): no such file")
    return "", "", tried


def lisflood_path_status(path: str, where: str, refresh: bool = False) -> dict:
    """The status of one LISFLOOD-FP path (the one a run sends, or a Locate)."""
    v = verify_lisflood(path, refresh)
    return {"engine": "lisflood", "found": True, "ok": v["ok"], "path": path, "where": where,
            "version": v["version"], "problem": v["problem"], "fix": None if v["ok"] else FIX_LOCATE_LISFLOOD,
            "tried": []}


def lisflood_status(settings_file: Path | None = None, environ=None, profile_dir: Path | None = None,
                    refresh: bool = False) -> dict:
    """LISFLOOD-FP here: {"engine", "found", "ok", "path", "where", "version", "problem", "fix", "tried"}. fix names
    the job that would help: install_lisflood (none found) or locate_lisflood (found, but it does not run)."""
    path, where, tried = _first_file(lisflood_candidates(settings_file, environ, profile_dir))
    if not path:
        return {"engine": "lisflood", "found": False, "ok": False, "path": "", "where": "", "version": "",
                "problem": "LISFLOOD-FP is not installed on this computer", "fix": FIX_INSTALL_LISFLOOD,
                "tried": tried}
    return {**lisflood_path_status(path, where, refresh), "tried": tried}


def anuga_status(settings_file: Path | None = None, environ=None, profile_dir: Path | None = None,
                 refresh: bool = False, wait: bool = True, prefix: str | None = None) -> dict:
    """ANUGA here: {"engine", "found", "ok" (None while a background check runs), "path", "where", "problem", "fix",
    "tried", "checking"?}."""
    path, where, tried = _first_file(anuga_candidates(settings_file, environ, profile_dir, prefix))
    if not path:
        return {"engine": "anuga", "found": False, "ok": False, "path": "", "where": "",
                "problem": "ANUGA is not installed on this computer", "fix": FIX_INSTALL_ANUGA, "tried": tried}
    v = verify_anuga(path, refresh, wait)
    out = {"engine": "anuga", "found": True, "ok": v["ok"], "path": path, "where": where, "problem": v["problem"],
           "fix": FIX_LOCATE_ANUGA if v["ok"] is False else None, "tried": tried}
    if v.get("checking"):
        out["checking"] = True
    return out


def _version(text: str) -> tuple[int, ...]:
    return tuple(int(n) for n in re.findall(r"\d+", text)[:3])


def plugin_version(plugins: Path, name: str) -> str | None:
    """The version= line of a plugin's metadata.txt, or None when the plugin is not there."""
    try:
        for line in (plugins / name / "metadata.txt").read_text(encoding="utf-8", errors="replace").splitlines():
            if line.strip().lower().startswith("version="):
                return line.split("=", 1)[1].strip()
    except OSError:
        return None
    return None


def boann_platform_tag(platform: str | None = None, machine: str | None = None) -> str:
    """Boann's prebuilt/ folder name for this computer (boann/hydro/backends.py platform_tag): windows-x64, linux-x64,
    macos-arm64, ..."""
    import platform as _platform

    plat = platform or sys.platform
    m = (machine or _platform.machine()).lower()
    arch = "arm64" if m in ("arm64", "aarch64") else ("x64" if m in ("x86_64", "amd64") else m)
    osname = "macos" if plat == "darwin" else ("windows" if plat.startswith("win") else "linux")
    return f"{osname}-{arch}"


def boann_device(boann_dirs: list[Path], platform: str | None = None, machine: str | None = None,
                 environ=None) -> tuple[bool, str]:
    """Whether Boann can run here, by the plugins' own rule (boann/hydro available()): a Metal GPU on a Mac, else a CPU
    build shipped in the plugin (boann/hydro/prebuilt/<platform tag>/), else a C++ compiler to build one (CXX, c++,
    clang++, g++ on PATH). Without any of them both Runners and the screening's preflight refuse Boann (e2e test
    2026-12-01: a Windows PC whose plugins came from git, not a release zip, has neither, and the desk said "Boann
    ready" until the screening's preflight stopped). (ok, words)."""
    plat = platform or sys.platform
    if plat == "darwin":
        return True, "Apple GPU (Metal), else the CPU build"
    tag = boann_platform_tag(plat, machine)
    ext = ".dll" if tag.startswith("windows") else ".so"
    for d in boann_dirs:
        folder = Path(d) / "hydro" / "prebuilt" / tag
        if folder.is_dir() and any(p.suffix == ext and "_cpu_" in p.name for p in folder.iterdir()):
            return True, f"the CPU build shipped with the plugins ({tag})"
    env = _env(environ)
    path = env.get("PATH")
    for c in (env.get("CXX"), "c++", "clang++", "g++"):
        found = shutil.which(c, path=path) if c else None
        if found:
            return True, f"a CPU build compiled here with {found}"
    return False, (f"no Metal GPU (not macOS), no CPU build of Boann in the plugins "
                   f"for {tag} (a release zip ships it; plugins installed from git do not) and no C++ compiler (g++, "
                   "clang++) on PATH. Choose LISFLOOD-FP for the flood model and the built-in screening engine, or "
                   "install the plugins from a release zip")


def boann_status(profile: str, profile_dir: Path | None, platform: str | None = None, machine: str | None = None,
                 environ=None) -> dict:
    """Whether the profile's plugins carry Boann (its code folder and plugin versions that run it: the Runner and the
    screener) and whether it can run on this computer (boann_device). ok None when the plugins folder is unknown (a
    plain QGIS install): Check QGIS hand-off and the run itself then say."""
    plugins = Path(profile_dir) / "python" / "plugins" if profile_dir else None
    if not plugins or not plugins.is_dir():
        return {"engine": "boann", "ok": None, "plugins": {}, "carried": None,
                "problem": "the QGIS profile's plugins folder is not known here; a run says whether Boann runs"}
    versions, old = {}, []
    for folder, first, name in BOANN_PLUGINS[profile]:
        v = plugin_version(plugins, folder)
        versions[name] = v
        if v is None or _version(v) < first:
            old.append(f"{name} {'.'.join(map(str, first))} or later" + (f" (installed: {v})" if v else
                                                                          " (not installed)"))
    dirs = [plugins / d / "boann" for d in BOANN_DIRS[profile] if (plugins / d / "boann").is_dir()]
    carried = bool(dirs)
    problem = "" if not old else "Boann needs " + ", ".join(old)
    if not carried and not problem:
        problem = "Boann's code folder (boann/) was not found in the plugins"
    runs, device = boann_device(dirs, platform, machine, environ) if carried else (False, "")
    if carried and not old and not runs:
        problem = device
    return {"engine": "boann", "ok": not old and carried and runs, "plugins": versions, "carried": carried,
            "device": device if runs else "", "problem": problem}


def hecras_status(environ=None, platform: str | None = None, roots: list[str] | None = None) -> dict:
    """HEC-RAS: the versions installed on Windows (Program Files (x86)/HEC/HEC-RAS/<version>/Ras.exe and Program
    Files/...), and whether the Runner's HEC-RAS tier can use them. It runs only on Linux, under Wine
    (NDBREACH_HECRAS_*; DamSafety Runner core/hecras_engine.py detect), so on Windows and macOS usable is False and
    reason says why, for the hand-off panel to grey out "+ HEC-RAS 2D"."""
    env = _env(environ)
    plat = platform or sys.platform
    out = {"engine": "hecras", "platform": plat, "versions": [], "usable": False, "reason": ""}
    if plat.startswith("win"):
        if roots is None:
            roots = [env.get("ProgramFiles(x86)") or r"C:\Program Files (x86)",
                     env.get("ProgramFiles") or r"C:\Program Files"]
        found = []
        for root in _dedupe(r for r in roots if r):
            for exe in sorted(glob.glob(os.path.join(str(root), "HEC", "HEC-RAS", "*", "Ras.exe"))):
                found.append({"version": Path(exe).parent.name, "path": exe})
        out["versions"] = found
        out["reason"] = (("HEC-RAS " + ", ".join(f["version"] for f in found) + " is installed, but " if found else
                          "HEC-RAS is not installed, and ") + HECRAS_LINUX_ONLY)
        return out
    if plat == "darwin":
        out["reason"] = "HEC-RAS has no macOS build; " + HECRAS_LINUX_ONLY
        return out
    out["env"] = {var: bool((env.get(var) or "").strip()) for var in HECRAS_ENV}
    missing = [v for v in ("NDBREACH_HECRAS_WINEPREFIX", "NDBREACH_HECRAS_LINUX_DIR") if not out["env"][v]]
    out["usable"] = not missing
    out["reason"] = ("" if not missing else
                     "set " + " and ".join(missing) + " (DamSafety Runner, HEC-RAS 6.6 under Wine)")
    return out


def status(settings_file: Path | None = None, profile: str = "us", profile_dir: Path | None = None, environ=None,
           refresh: bool = False, wait: bool = False) -> dict:
    """Every engine: {"profile", "boann", "lisflood", "anuga", "hecras"}. wait=False keeps it fast (an ANUGA test not
    cached yet runs in the background); refresh tests a failed engine again."""
    return {
        "profile": profile,
        "boann": boann_status(profile, profile_dir),
        "lisflood": lisflood_status(settings_file, environ, profile_dir, refresh),
        "anuga": anuga_status(settings_file, environ, profile_dir, refresh, wait),
        "hecras": hecras_status(environ),
    }


def _mark(ok) -> str:
    return "OK     " if ok else "CHECKING" if ok is None else "MISSING"


def log_status(log, st: dict) -> None:
    """The engines block of Check QGIS hand-off."""
    log("Flood engines on this computer:")
    b = st["boann"]
    plugins = ", ".join(f"{k} {v}" for k, v in b.get("plugins", {}).items() if v)
    log(f"{'OK     ' if b['ok'] else 'UNKNOWN' if b['ok'] is None else 'MISSING'} Boann (the default)"
        + (f"  ({plugins})" if plugins else "") + (f": {b['problem']}" if b.get("problem") else ""))
    lf = st["lisflood"]
    if lf["ok"]:
        log(f"OK      LISFLOOD-FP  {lf['path']}  ({lf['version']}; {lf['where']})")
    else:
        what = "does not run" if lf["found"] else "not installed"
        log(f"MISSING LISFLOOD-FP ({what}): {lf['problem']}. "
            + ("The DamSafety Runner stops without it; use Install LISFLOOD-FP or Locate…, or choose Boann."
               if st["profile"] == "nd" else "The DamIT Runner falls back to its built-in engine with a warning."))
    an = st["anuga"]
    if an["ok"]:
        log(f"OK      ANUGA  {an['path']}  ({an['where']})")
    elif an["ok"] is None:
        log(f"CHECKING ANUGA  {an['path']}: {an['problem']}")
    else:
        log(f"MISSING ANUGA: {an['problem']}. The \"then ANUGA\" tier needs it: use Install ANUGA or Locate….")
    hr = st["hecras"]
    log(f"{'OK     ' if hr['usable'] else 'OFF    '} HEC-RAS 2D" + (f": {hr['reason']}" if hr["reason"] else ""))


def run_env(settings_file: Path | None, anuga_python: str | None = None, environ=None) -> dict | None:
    """The qgis_process / runner CLI environment for a flood model: the desk's own LISFLOOD-FP as NDBREACH_LISFLOOD
    and a verified ANUGA interpreter as NDBREACH_ANUGA_PYTHON (the Runners' own variables). None when there is
    nothing to add, so the run inherits the desk's environment as before."""
    extra = {}
    saved = read_setting(settings_file, "lisflood")
    if saved:
        extra["NDBREACH_LISFLOOD"] = saved
    if anuga_python:
        extra["NDBREACH_ANUGA_PYTHON"] = anuga_python
    return {**_env(environ), **extra} if extra else None


# --------------------------------------------------------------------------------------------------------------------
# Install / Locate jobs (__main__.start_job kinds locate_lisflood, install_lisflood, locate_anuga, install_anuga)
# --------------------------------------------------------------------------------------------------------------------
def _given(path) -> Path | None:
    raw = str(path or "").strip().strip('"')
    if not raw or "\x00" in raw:
        return None
    p = Path(raw).expanduser()
    return p if p.is_absolute() else None


def locate_lisflood(path, settings_file: Path | None, log) -> dict:
    """Locate…: check the LISFLOOD-FP given (a file, or a folder holding lisflood[.exe]) and keep it for every run."""
    p = _given(path)
    if p is None:
        log("Give the full path of a LISFLOOD-FP program (lisflood.exe on Windows), or the folder it is in.")
        return {"ok": False, "fix": FIX_LOCATE_LISFLOOD}
    if p.is_dir():
        p = p / lisflood_name()
    log(f"Checking LISFLOOD-FP: {p}")
    v = verify_lisflood(str(p), refresh=True)
    if not v["ok"]:
        log(f"Not kept: {v['problem']}.")
        log("The Runners need LISFLOOD-FP 8.3 with the Runner patch (the suite package's lisflood folder has it). "
            "Use Install LISFLOOD-FP, or choose Boann.")
        return {"ok": False, "fix": FIX_INSTALL_LISFLOOD, "engine": lisflood_path_status(str(p), "given")}
    save_setting(settings_file, "lisflood", str(p))
    log(f"LISFLOOD-FP: {p} ({v['version']}). Kept in the desk's settings: every flood model run sends it as "
        "LISFLOOD_EXE (and NDBREACH_LISFLOOD).")
    return {"ok": True, "engine": lisflood_path_status(str(p), "the desk's setting (Locate / Install)")}


def locate_anuga(path, settings_file: Path | None, log) -> dict:
    """Locate…: check the ANUGA interpreter given (a python, or a conda env folder) and keep it."""
    p = _given(path)
    if p is None:
        log("Give the full path of the ANUGA env's Python (envs\\ndanuga\\python.exe on Windows), or the env folder.")
        return {"ok": False, "fix": FIX_LOCATE_ANUGA}
    if p.is_dir():
        p = env_python(p)
    log(f'Checking ANUGA: {p} -c "{ANUGA_IMPORT}" (up to {ANUGA_IMPORT_TIMEOUT_S:g} s)')
    v = verify_anuga(str(p), refresh=True)
    if not v["ok"]:
        log(f"Not kept: {v['problem']}. Use Install ANUGA, or choose LISFLOOD-FP only or Boann.")
        return {"ok": False, "fix": FIX_INSTALL_ANUGA}
    save_setting(settings_file, "anuga", str(p))
    log(f"ANUGA: {p}. Kept in the desk's settings: the ANUGA tier sends it as ANUGA_PYTHON (when the installed rundam "
        "takes it) and NDBREACH_ANUGA_PYTHON.")
    return {"ok": True, "engine": {"engine": "anuga", "found": True, "ok": True, "path": str(p),
                                   "where": "the desk's setting (Locate / Install)", "problem": "", "fix": None}}


#: An install log's command line names the package's installer (install-all-windows.ps1 writes a transcript
#: logs/install_<stamp>.log whose header has "Host Application: powershell ... -File
#: <package>\install-all-windows.ps1").
_INSTALLER = (re.compile(r"""-File\s+"?([^"\r\n]+?install-all-windows\.ps1)""", re.I),
              re.compile(r"""(?:^|\s)"?((?:[A-Za-z]:)?[\\/][^"\r\n]*?install-all\.sh)""", re.I))


def recorded_package(prefixes: list[Path]) -> Path | None:
    """The suite package folder an install ran from, read from the newest <prefix>/logs/install_*.log."""
    for prefix in prefixes:
        logs = sorted(glob.glob(str(prefix / "logs" / "install_*.log")), key=os.path.getmtime, reverse=True)
        for path in logs:
            try:
                with open(path, "rb") as fh:
                    head = fh.read(8192)
            except OSError:
                continue
            text = head.decode("utf-16" if head[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8-sig", "replace")
            for line in text.splitlines()[:40]:
                for rx in _INSTALLER:
                    m = rx.search(line)
                    if m and Path(m.group(1).strip()).parent.is_dir():
                        return Path(m.group(1).strip()).parent
    return None


def package_folder(given=None, environ=None) -> tuple[Path | None, str]:
    """(the suite package folder, where it came from): the folder given in the request, DAMIT_SUITE_PACKAGE,
    DAMSUITE_PACKAGE, then the one the installer's log names. (None, "") when none is known."""
    env = _env(environ)
    for raw, where in ((given, "the folder given"), (env.get("DAMIT_SUITE_PACKAGE"), "DAMIT_SUITE_PACKAGE"),
                       (env.get("DAMSUITE_PACKAGE"), "DAMSUITE_PACKAGE")):
        p = _given(raw)
        if p is not None and p.is_dir():
            return p, where
    found = recorded_package(suite_prefixes(env))
    return (found, "the install log") if found else (None, "")


def _no_package(log, what: str) -> dict:
    log(f"No suite package was found to {what} from: none was given, DAMSUITE_PACKAGE is not set, and no install log "
        "names one. Give the package folder (the folder with install-all-windows.cmd or install-all.sh) and try "
        "again.")
    return {"ok": False, "needs": "package"}


def lisflood_platform() -> str | None:
    """The package's lisflood/<platform> folder for this computer; None on macOS, where the installer builds it."""
    if os.name == "nt":
        return "windows-x64"
    if sys.platform.startswith("linux"):
        return "linux-x64"
    return None


def _sha256(path: Path, cancel: threading.Event | None = None) -> str | None:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            if cancel is not None and cancel.is_set():
                return None
            h.update(block)
    return h.hexdigest()


def _listed_sha(sums: Path, rel: str) -> str | None:
    try:
        for line in sums.read_text(encoding="utf-8").splitlines():
            parts = line.split()
            if len(parts) == 2 and parts[1].lstrip("*") == rel:
                return parts[0].lower()
    except OSError:
        return None
    return None


def install_lisflood(options: dict, settings_file: Path | None, log, cancel: threading.Event | None = None,
                     environ=None) -> dict:
    """Install LISFLOOD-FP: copy the suite package's build (lisflood/<platform>/lisflood[.exe], checked against its
    SHA256SUMS) to <DAMSUITE_PREFIX>/bin, check it, and keep it. On macOS the package has no build: the suite
    installer compiles one, so this says how to run it."""
    plat = lisflood_platform()
    pkg, where = package_folder((options or {}).get("package"), environ)
    if plat is None:
        cmd = f'bash "{pkg / "install-all.sh"}"' if pkg else "bash install-all.sh (in the suite package folder)"
        log("On a Mac the suite package has no LISFLOOD-FP program: the suite installer builds LISFLOOD-FP 8.3 with "
            f"the Runner patch from source. Run {cmd} again (it builds LISFLOOD-FP when none is installed), then "
            "Check QGIS hand-off, or use Locate… for a build you already have. Or choose Boann.")
        return {"ok": False, "fix": FIX_LOCATE_LISFLOOD, "needs": "installer"}
    if pkg is None:
        return _no_package(log, "install LISFLOOD-FP")
    log(f"Suite package: {pkg} ({where}).")
    src = pkg / "lisflood" / plat / lisflood_name()
    if not src.is_file():
        log(f"Not installed: the package has no {src.relative_to(pkg)}. Use a package made by the suite downloader, "
            "or Locate… a LISFLOOD-FP 8.3 with the Runner patch.")
        return {"ok": False, "fix": FIX_LOCATE_LISFLOOD}
    want = _listed_sha(pkg / "lisflood" / "SHA256SUMS", f"{plat}/{lisflood_name()}")
    if want:
        got = _sha256(src, cancel)
        if got is None:
            log("Cancelled. Nothing was copied.")
            return {"ok": False, "cancelled": True}
        if got != want:
            log(f"Not installed: {src} does not match the package's SHA256SUMS (a damaged copy). Download the package "
                "again.")
            return {"ok": False, "fix": FIX_INSTALL_LISFLOOD}
        log("The package's LISFLOOD-FP matches its SHA256SUMS.")
    dest = install_prefix(environ) / "bin" / lisflood_name()
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".part")
    shutil.copy2(src, tmp)
    if os.name != "nt":
        tmp.chmod(0o755)
    os.replace(tmp, dest)
    log(f"Copied to {dest}.")
    v = verify_lisflood(str(dest), refresh=True)
    if not v["ok"]:
        log(f"It does not run here: {v['problem']}. "
            + ("On Linux the shipped build needs glibc 2.38 or later; the suite installer (install-all.sh) builds "
               "one instead." if plat == "linux-x64" else "Use Locate… for another build, or choose Boann."))
        return {"ok": False, "fix": FIX_LOCATE_LISFLOOD}
    save_setting(settings_file, "lisflood", str(dest))
    log(f"LISFLOOD-FP installed: {dest} ({v['version']}). Kept in the desk's settings for every flood model run.")
    return {"ok": True, "engine": lisflood_path_status(str(dest), "the desk's setting (Locate / Install)")}


def conda_platform() -> str:
    if os.name == "nt":
        return "win-64"
    if sys.platform == "darwin":
        import platform
        return "osx-arm64" if platform.machine() == "arm64" else "osx-64"
    return "linux-64"


def find_mamba(base: Path) -> Path | None:
    """The conda base's mamba (install-all-windows.ps1 looks in these places)."""
    names = (("Library", "bin", "mamba.exe"), ("Scripts", "mamba.exe"), ("condabin", "mamba.bat")) if os.name == "nt" \
        else (("bin", "mamba"), ("condabin", "mamba"))
    for parts in names:
        p = base.joinpath(*parts)
        if p.is_file():
            return p
    return None


def sandbox_dir(environ=None) -> Path | None:
    """A sandbox install's folder: DAMSUITE_SANDBOX (env.ps1), else DAMSUITE_PREFIX when it has the sandbox's
    conda-pkgs folder."""
    env = _env(environ)
    for var in ("DAMSUITE_SANDBOX", "DAMSUITE_PREFIX"):
        raw = (env.get(var) or "").strip()
        if raw and (Path(raw) / "conda-pkgs").is_dir():
            return Path(raw)
    return None


def explicit_spec(lock: Path, pkgs: Path, log, cancel: threading.Event | None = None) -> list[str] | None:
    """The @EXPLICIT spec install-all-windows.ps1 Make-Env writes: each lock line (url sha256 md5) as the package's
    local file (offline/conda/<platform>/<subdir>/<file>), its sha256 checked. None after logging what is missing or
    damaged, or on Cancel."""
    spec = ["@EXPLICIT"]
    for line in lock.read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        parts = line.split()
        url_parts = parts[0].split("/")
        f = pkgs / url_parts[-2] / url_parts[-1]
        if not f.is_file():
            log(f"Package missing: {f.name}. Run the suite downloader again (it fetches the offline packages).")
            return None
        got = _sha256(f, cancel)
        if got is None:
            return None
        if len(parts) > 1 and got != parts[1].lower():
            log(f"Package damaged (sha256 differs): {f.name}. Run the suite downloader again.")
            return None
        spec.append(f.as_uri() + (f"#{parts[2]}" if len(parts) > 2 else ""))
    return spec


def _only_anuga(pkg: Path) -> Path | None:
    """The package's Windows installer when it has an -OnlyAnuga switch (none does yet, 2026-12-01)."""
    ps1 = pkg / "install-all-windows.ps1"
    try:
        return ps1 if os.name == "nt" and "OnlyAnuga" in ps1.read_text(encoding="utf-8", errors="replace") else None
    except OSError:
        return None


def install_anuga(options: dict, settings_file: Path | None, log, cancel: threading.Event | None = None,
                  environ=None, run=None) -> dict:
    """Install ANUGA: the suite installer's own step, from the package's offline conda packages (no download):
    `mamba create --offline -y -p <conda base>/envs/ndanuga --file <explicit spec>` (install-all-windows.ps1 Make-Env
    ndanuga; the package's installer with -OnlyAnuga when it has one), the output in the job log, Cancel stops it.
    Then `import anuga, gmsh` is checked and the interpreter kept. run: qgis_run._run_logged (passed in)."""
    env = dict(_env(environ))
    pkg, where = package_folder((options or {}).get("package"), env)
    if pkg is None:
        return _no_package(log, "install ANUGA")
    log(f"Suite package: {pkg} ({where}).")
    plat = conda_platform()
    lock = pkg / "locks" / plat / f"{ANUGA_ENV}.lock"
    pkgs = pkg / "offline" / "conda" / plat
    if not lock.is_file() or not pkgs.is_dir():
        log(f"Not installed: the package has no offline conda packages for {plat} ({pkgs}"
            + ("" if lock.is_file() else f", {lock}") + "). It needs the suite downloader first "
            "(download-all-windows.cmd, or download-all.sh), then Install ANUGA again.")
        return {"ok": False, "needs": "download"}
    bases = conda_bases(env)
    if not bases:
        log("Not installed: no conda base was found (the suite's Miniforge). Run the suite installer, or Locate… an "
            "ANUGA env you already have.")
        return {"ok": False, "fix": FIX_LOCATE_ANUGA}
    base = bases[0]
    target = base / "envs" / ANUGA_ENV
    py = env_python(target)
    existed = target.exists()
    if (target / "conda-meta").is_dir():
        log(f"The conda env {ANUGA_ENV} already exists ({target}); it is kept and checked.")
    else:
        log(f"ANUGA 4.1 and gmsh into {target}: {ANUGA_SIZE}. This can take several minutes; Cancel stops it.")
        sandbox = sandbox_dir(env)
        if sandbox is not None:
            # A sandbox keeps conda's package cache and home inside it, as the installer does (-Sandbox).
            env.update(CONDA_PKGS_DIRS=str(sandbox / "conda-pkgs"), CONDA_REGISTER_ENVS="false",
                       USERPROFILE=str(sandbox / ".home"), HOME=str(sandbox / ".home"))
            (sandbox / ".home").mkdir(exist_ok=True)
        ps1 = _only_anuga(pkg)
        if ps1 is not None:
            cmd = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ps1), "-OnlyAnuga"]
            if sandbox is not None:
                cmd += ["-Sandbox", str(sandbox)]
            spec_file = None
        else:
            mamba = find_mamba(base)
            if mamba is None:
                log(f"Not installed: no mamba in {base}. Run the suite installer.")
                return {"ok": False, "fix": FIX_LOCATE_ANUGA}
            log("Checking the package's conda files (sha256)…")
            spec = explicit_spec(lock, pkgs, log, cancel)
            if spec is None:
                if cancel is not None and cancel.is_set():
                    log("Cancelled. Nothing was installed.")
                    return {"ok": False, "cancelled": True}
                return {"ok": False, "needs": "download"}
            fd, spec_file = tempfile.mkstemp(prefix=f"damsuite-{ANUGA_ENV}-", suffix=".txt")
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write("\n".join(spec) + "\n")
            cmd = [str(mamba), "create", "-y", "--offline", "-p", str(target), "--file", spec_file]
            log(f"Creating conda env {ANUGA_ENV} from {len(spec) - 1} local packages (no download).")
        try:
            code, _text = run(cmd, log, timeout=None, cancel=cancel, env=env)
        finally:
            if spec_file:
                try:
                    os.unlink(spec_file)
                except OSError:
                    pass
        if code != 0 or not py.is_file():
            cancelled = cancel is not None and cancel.is_set()
            if not existed:
                # This job made the folder: a half-made env would read as installed next time.
                shutil.rmtree(target, ignore_errors=True)
            log("Cancelled. The half-made env was removed." if cancelled else
                f"The ANUGA env was not created (exit {code}); see the lines above.")
            return {"ok": False, "cancelled": cancelled, "fix": None if cancelled else FIX_LOCATE_ANUGA}
    log(f'Checking: {py} -c "{ANUGA_IMPORT}"')
    v = verify_anuga(str(py), refresh=True)
    if not v["ok"]:
        log(f"ANUGA does not import: {v['problem']}.")
        return {"ok": False, "fix": FIX_LOCATE_ANUGA}
    save_setting(settings_file, "anuga", str(py))
    log(f"ANUGA installed: {py}. Kept in the desk's settings for the ANUGA tier.")
    return {"ok": True, "engine": {"engine": "anuga", "found": True, "ok": True, "path": str(py),
                                   "where": "the desk's setting (Locate / Install)", "problem": "", "fix": None}}


def wait_idle(timeout: float = 5.0) -> None:
    """Wait for background ANUGA checks (tests)."""
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        with _LOCK:
            running = list(_RUNNING.values())
        if not running:
            return
        for t in running:
            t.join(max(0.0, end - time.monotonic()))
