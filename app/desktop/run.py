"""DamIT Desk entry. `python run.py` from this folder (Python 3.10 or newer); also the packaged app's entry.

`--self-test` checks this copy of the desk and exits (damit_desktop/selftest.py); it changes no record or setting.
"""

import os
import sys

if sys.version_info[:2] < (3, 10):
    sys.exit(f"DamIT Desk needs Python 3.10 or newer (this is {sys.version.split()[0]}).")


def prepare_packaged_app() -> None:
    """What the packaged app (PyInstaller) needs before the desk is imported; nothing from a checkout."""
    if not getattr(sys, "frozen", False):
        return
    # The Python inside the app looks for its root certificates where it was built, a folder other computers do not
    # have, so every https download would fail. truststore uses the system's own list instead (the Keychain on a Mac),
    # which also carries an employer's certificate when the network inspects traffic.
    import truststore

    truststore.inject_into_ssl()
    # Finder starts an app in "/", which it cannot write to.
    os.chdir(os.path.expanduser("~"))


if __name__ == "__main__":
    prepare_packaged_app()
    if "--self-test" in sys.argv[1:]:
        from damit_desktop.selftest import main
    else:
        from damit_desktop.__main__ import main
    sys.exit(main())
