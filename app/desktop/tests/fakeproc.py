"""Fake executables for the headless desk tests.

The desk launches qgis_process as a program. A shebang script runs on Linux and
macOS. Windows cannot start an extensionless script (WinError 193), so there the
fake is a .cmd that runs the same script with this Python.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path


def write_exe(path: Path, text: str) -> Path:
    body = "\n".join(line for line in text.splitlines() if not line.startswith("#!"))
    if os.name == "nt":
        # Windows cannot start an extensionless script. Write a .py; the desk runs a .py with this Python.
        script = path if path.suffix == ".py" else path.with_suffix(".py")
        script.write_text(body + "\n", encoding="utf-8")
        return script
    path.write_text(text, encoding="utf-8")
    path.chmod(0o755)
    return path


def pin_home(env: dict, home: Path) -> None:
    """Make Path.home() and expanduser('~') land in the test home on every OS."""
    env["HOME"] = str(home)
    env["USERPROFILE"] = str(home)


# Fake flood engines for the pre-run gate (engines.py; PierreD, 2026-12-01): a LISFLOOD-FP that carries the Runner
# patch's marker and prints its banner for -version, and an ANUGA interpreter whose `-c "import anuga, gmsh"` succeeds.
FAKE_LISFLOOD = """#!/usr/bin/env python3
# inittm_depth: the Runner patch's marker (engines.LISFLOOD_MARKER)
print("LISFLOOD-FP 8.3 (fake)")
"""
FAKE_ANUGA_PYTHON = """#!/usr/bin/env python3
import sys
sys.exit(0)
"""


def fake_engines(folder: Path) -> dict:
    """Write a fake LISFLOOD-FP and ANUGA interpreter in folder; the environment that points the desk at them."""
    folder.mkdir(parents=True, exist_ok=True)
    lisflood = write_exe(folder / "lisflood", FAKE_LISFLOOD)
    anuga = write_exe(folder / "anuga_python", FAKE_ANUGA_PYTHON)
    return {"NDBREACH_LISFLOOD": str(lisflood), "NDBREACH_ANUGA_PYTHON": str(anuga)}


_ENGINES = []


def setup_fake_engines() -> None:
    """setUpModule for a test module that runs LISFLOOD-FP / ANUGA models: the fakes for every test in it."""
    import tempfile
    from unittest import mock

    tmp = tempfile.TemporaryDirectory()
    patch = mock.patch.dict(os.environ, fake_engines(Path(tmp.name)))
    patch.start()
    _ENGINES.append((tmp, patch))


def teardown_fake_engines() -> None:
    while _ENGINES:
        tmp, patch = _ENGINES.pop()
        patch.stop()
        tmp.cleanup()
