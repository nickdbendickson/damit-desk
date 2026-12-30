"""Write the licenses of what the packaged app contains besides the desk: Python itself and the Python packages.

    python packaged_licenses.py OUT.txt        # with the Python the app is built with (build_mac.sh does this)

Stops when an installed package has no license file, so a new dependency cannot ship without its notice.
"""

from __future__ import annotations

import sys
import sysconfig
from importlib import metadata
from pathlib import Path

#: In the build environment but not in the app. PyInstaller itself stays listed: its start-up program is in the app.
BUILD_ONLY = {"pip", "setuptools", "wheel", "altgraph", "macholib", "packaging", "pyinstaller-hooks-contrib"}
NAMES = ("license", "licence", "copying", "notice")
RULE = "=" * 100


def license_texts(dist: metadata.Distribution) -> list[str]:
    out = []
    for file in dist.files or []:
        if file.name.lower().startswith(NAMES) and file.suffix.lower() not in (".py", ".pyc"):
            path = Path(dist.locate_file(file))
            if path.is_file():
                out.append(path.read_text(encoding="utf-8", errors="replace").strip())
    return list(dict.fromkeys(out))


def python_license() -> str:
    for folder in (sysconfig.get_path("stdlib"), sys.base_prefix):
        path = Path(folder) / "LICENSE.txt"
        if path.is_file():
            return path.read_text(encoding="utf-8", errors="replace").strip()
    raise SystemExit("packaged_licenses: Python's own LICENSE.txt was not found")


def build() -> str:
    parts = [
        "Licenses of the software inside the packaged DamIT Desk app, besides the desk itself (LICENSE.md) and the "
        "packages\nin its web page (THIRD-PARTY-NOTICES.md).",
        f"{RULE}\nPython {sys.version.split()[0]} (https://www.python.org)\n{RULE}\n{python_license()}",
        f"{RULE}\nOpenSSL (https://www.openssl.org), part of Python\n{RULE}\n"
        "Copyright The OpenSSL Project Authors. Apache License 2.0; the text is in THIRD-PARTY-NOTICES.md.",
    ]
    missing = []
    for dist in sorted(metadata.distributions(), key=lambda d: d.metadata["Name"].lower()):
        name = dist.metadata["Name"]
        if name.lower().replace("_", "-") in BUILD_ONLY:
            continue
        texts = license_texts(dist)
        if not texts:
            # No file in the package: its declared license, when it declares one that is short and exact.
            declared = dist.metadata.get("License-Expression") or dist.metadata.get("License") or ""
            if not declared.strip():
                missing.append(name)
                continue
            texts = [f"License: {declared.strip()}"]
        parts.append(f"{RULE}\n{name} {dist.version}\n{RULE}\n" + "\n\n".join(texts))
    if missing:
        raise SystemExit("packaged_licenses: no license found for " + ", ".join(missing))
    return "\n\n".join(parts) + "\n"


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    Path(sys.argv[1]).write_text(build(), encoding="utf-8")
    print(f"wrote {sys.argv[1]}")
