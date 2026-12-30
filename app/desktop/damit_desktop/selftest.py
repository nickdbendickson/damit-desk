"""`--self-test`: does this copy of the desk work on this computer? Made for the packaged app, where nothing else can be run.

    "/Applications/DamIT Desk.app/Contents/MacOS/DamIT Desk" --self-test

Prints one line per check and exits 0 when none failed. "FAIL" is a fault in this copy of the desk. "note" is something
about the computer: no QGIS installed yet, or no network. It opens a window for a few seconds. It runs no dam, and
leaves the desk's records and settings alone.
"""

from __future__ import annotations

import ssl
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

from damit_desktop import __main__ as desk
from damit_desktop import dem_fetch, localdem, nid_rule, qgis_run, storm, vertcon_conus
from damit_desktop import profile as desk_profile

#: Services the desk downloads from. One answer, even an HTTP error, shows that https works from this copy.
HTTPS_URLS = ("https://epqs.nationalmap.gov/", "https://nid.sec.usace.army.mil/", "https://hdsc.nws.noaa.gov/")
WINDOW_TIMEOUT_S = 90
#: Run in the page: the desk drew itself, the native file bridge is bound, and the page's key opens the local API.
#: webview_csp.py runs it as a function body, so it needs its `return`.
PAGE_JS = """
  var root = document.getElementById("root");
  var x = new XMLHttpRequest();
  x.open("GET", "/api/jobs", false);
  x.setRequestHeader("X-DamIT-Token", sessionStorage.getItem("damit-token") || "");
  x.send();
  return [root ? root.childElementCount : 0,
          typeof (window.pywebview && window.pywebview.api && window.pywebview.api.save_file), x.status].join(" ");
"""
PAGE_OK = "function 200"


class Report:
    def __init__(self) -> None:
        self.failed = 0

    def line(self, state: str, name: str, text: object) -> None:
        self.failed += state == "FAIL"
        print(f"{state:<4}  {name}: {text}", flush=True)


def check_files(report: Report) -> None:
    """The files that travel beside the code."""
    try:
        desk.check_bundle()
        for path in (desk.logo_path(), Path(nid_rule.SOURCE), Path(storm.__file__).with_name("storm_case.py")):
            if path is None or not Path(path).is_file():
                raise FileNotFoundError(path or "icon.png")
        if vertcon_conus.shift_m(-98.0, 47.0) is None:
            raise ValueError("the VERTCON grid has no value at 47 N 98 W")
        report.line("ok", "files", desk.web_dir())
    except (Exception, SystemExit) as exc:  # noqa: BLE001 - a report, whatever went wrong
        report.line("FAIL", "files", exc)


def check_https(report: Report, urls=HTTPS_URLS) -> None:
    last: object = ""
    for url in urls:
        try:
            with urllib.request.urlopen(url, timeout=20):  # noqa: S310 (fixed https hosts)
                pass
        except urllib.error.HTTPError:
            pass                                  # it answered: the connection itself is good
        except (OSError, ValueError) as exc:
            if isinstance(getattr(exc, "reason", exc), ssl.SSLCertVerificationError):
                report.line("FAIL", "https", f"{url}: {exc}")
                return
            last = f"{url}: {exc}"
            continue
        report.line("ok", "https", url)
        return
    report.line("note", "https", f"no service answered ({last})")


def check_qgis(report: Report) -> None:
    """The qgis_process each profile uses, started once with --version."""
    for name in desk_profile.PROFILES:
        with desk_profile.profile_scope(name):
            exe = qgis_run.find_qgis_process()
            if not exe:
                report.line("note", f"QGIS ({name})", "no qgis_process found; the Run buttons need the DamIT suite")
                continue
            code, text = qgis_run._run([exe, "--version"], 180)
            first = next((ln.strip() for ln in text.splitlines() if ln.strip()), "")
            report.line("ok" if code == 0 else "note", f"QGIS ({name})", f"{exe} (exit {code}) {first}")
            report.line("ok", f"QGIS tools ({name})",
                        f"python {qgis_run._python_for('')}, gdalwarp {localdem.find_gdalwarp() or 'not found'}")


def check_gdal(report: Report) -> None:
    """The GDAL Download DEM and the DEM check use: this Python's, or the installed QGIS's (dem_fetch.py)."""
    try:
        where = "in the desk's own Python" if dem_fetch.has_gdal() else dem_fetch.gdal_python()[0]
        report.line("ok", "GDAL", f"{where} {dem_fetch.lonlat_of_5070([0, 0, 1000, 1000])}")
    except dem_fetch.DemFetchError as exc:
        report.line("note", "GDAL", exc)


def check_window(report: Report, store: Path) -> None:
    """Open the desk in its native window, as main() does, and ask the page how it is doing."""
    try:
        import webview

        from .webview_csp import install_pywebview_csp_patches

        install_pywebview_csp_patches(webview)
        # A free port, not the desk's own, so this is another origin than the one the user's records are kept under.
        server = desk.serve(port=0)
        api = desk.Api(settings_file=store / desk.SETTINGS_NAME)
        window = webview.create_window(desk.TITLE + " self-test", desk.desk_url(server.server_address[1]), js_api=api)
        api._window = window
        seen = {"page": "the page did not load"}
        done = threading.Event()

        def ask() -> None:
            end = time.monotonic() + WINDOW_TIMEOUT_S
            while time.monotonic() < end:
                try:
                    seen["page"] = str(window.evaluate_js(PAGE_JS))
                except Exception as exc:  # noqa: BLE001 - not loaded yet
                    seen["page"] = repr(exc)
                children, _, rest = seen["page"].partition(" ")
                if children.isdigit() and int(children) and rest == PAGE_OK:
                    seen["ok"] = "yes"
                    break
                time.sleep(1)
            done.set()
            window.destroy()

        # private_mode stays False: on a Mac, True clears the app's whole store, the user's dams with it.
        webview.start(ask, private_mode=False, storage_path=str(store))
        done.wait(1)
        report.line("ok" if seen.get("ok") else "FAIL", "window", seen["page"])
        time.sleep(1)
        left = [t.name for t in threading.enumerate() if not t.daemon and t is not threading.main_thread()]
        if left:
            report.line("note", "window closed", f"still waiting on it: {', '.join(left)} (run.py's leave() ends them)")
    except Exception as exc:  # noqa: BLE001 - a report, whatever went wrong
        report.line("FAIL", "window", repr(exc))


def main() -> int:
    report = Report()
    report.line("ok", "app", f"Python {sys.version.split()[0]}, {'packaged' if getattr(sys, 'frozen', False) else 'checkout'}")
    with tempfile.TemporaryDirectory(prefix="damit-selftest-") as tmp:
        qgis_run.SETTINGS_DIR = Path(tmp)
        check_files(report)
        check_https(report)
        check_qgis(report)
        check_gdal(report)
        check_window(report, Path(tmp))
    print("DamIT Desk self-test: " + (f"{report.failed} FAILED" if report.failed else "passed"), flush=True)
    return 1 if report.failed else 0
