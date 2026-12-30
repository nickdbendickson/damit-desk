"""DamIT Desk entry. `python run.py` from this folder (Python 3.10 or newer); also the packaged app's entry.

`--self-test` checks this copy of the desk and exits (damit_desktop/selftest.py); it changes no record or setting.
"""

import os
import sys
import threading
import time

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


#: How long a closing desk waits for work under way, such as an export being written.
LEAVE_S = 5.0


def leave(code: int, wait: float = LEAVE_S) -> None:
    """End the program now that its window is closed.

    pywebview answers each call from the page on a thread of its own, which waits for the page to take the answer. When
    the window closes first that wait never ends, and Python will not exit while such a thread is left: the desk would
    stay on without a window, holding its port, and the next start would show none of the user's dams. So those threads
    get a few seconds to finish what they write, and then the program ends."""
    end = time.monotonic() + wait
    for thread in threading.enumerate():
        if thread is not threading.current_thread() and not thread.daemon:
            thread.join(max(0.0, end - time.monotonic()))
    for stream in (sys.stdout, sys.stderr):
        if stream is not None:
            stream.flush()
    os._exit(code)


if __name__ == "__main__":
    prepare_packaged_app()
    if "--self-test" in sys.argv[1:]:
        from damit_desktop.selftest import main
    else:
        from damit_desktop.__main__ import main
    leave(main() or 0)
