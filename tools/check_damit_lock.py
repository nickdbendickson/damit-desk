#!/usr/bin/env python3
"""Fail when the damit pin in damit.lock and the damit references in .github/workflows disagree.

damit.lock holds `repo`, `tag` and `commit`. Every reference to that repo in the workflows must use the locked commit:

  uses: <repo>/.github/workflows/x.yml@<commit>
  damit_ref: <commit>
  repository: <repo>   (a checkout step; its `ref:` must be the commit)

With --remote the tag is also resolved on github.com and must point at the locked commit.

  python3 tools/check_damit_lock.py [--remote]
"""
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SHA = re.compile(r"^[0-9a-f]{40}$")


def read_lock(text):
    lock = {}
    for raw in text.splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        key, sep, value = line.partition("=")
        if not sep:
            raise ValueError("bad line in damit.lock: %r" % raw)
        lock[key.strip()] = value.strip()
    for key in ("repo", "tag", "commit"):
        if not lock.get(key):
            raise ValueError("damit.lock has no %r" % key)
    if not SHA.match(lock["commit"]):
        raise ValueError("damit.lock commit must be a full 40-hex SHA, got %r" % lock["commit"])
    return lock


def _strip(value):
    return value.split(" #", 1)[0].strip().strip("'\"")


def find_refs(name, text, repo):
    """Return (location, ref) for every reference to `repo` in one workflow file."""
    refs = []
    lines = text.splitlines()
    uses = re.compile(r"^\s*(?:-\s+)?uses:\s*" + re.escape(repo) + r"/\S*?@(\S+)")
    for i, line in enumerate(lines):
        where = "%s:%d" % (name, i + 1)
        m = uses.match(line)
        if m:
            refs.append((where, _strip(m.group(1))))
            continue
        m = re.match(r"^\s*damit_ref:\s*(.*)$", line)
        if m:
            refs.append((where, _strip(m.group(1))))
            continue
        m = re.match(r"^(\s*)(?:-\s+)?repository:\s*(.*)$", line)
        if m and _strip(m.group(2)) == repo:
            # the checkout step's `with:` block: look for `ref:` until the step ends
            ref = None
            for nxt in lines[i + 1:]:
                if re.match(r"^\s*-\s", nxt) and len(nxt) - len(nxt.lstrip()) <= len(m.group(1)):
                    break
                r = re.match(r"^\s*ref:\s*(.*)$", nxt)
                if r:
                    ref = _strip(r.group(1))
                    break
            refs.append((where, ref))
    return refs


def check(lock, workflows):
    problems = []
    found = 0
    for name, text in sorted(workflows.items()):
        for where, ref in find_refs(name, text, lock["repo"]):
            found += 1
            if ref is None:
                problems.append("%s: checkout of %s has no ref (it would follow the default branch)" % (where, lock["repo"]))
            elif ref != lock["commit"]:
                problems.append("%s: %s, but damit.lock pins %s (%s)" % (where, ref, lock["commit"], lock["tag"]))
    if not found:
        problems.append("no reference to %s found in the workflows; damit.lock pins nothing" % lock["repo"])
    return problems


def remote_commit(repo, tag):
    out = subprocess.run(
        ["git", "ls-remote", "https://github.com/%s.git" % repo, "refs/tags/%s" % tag, "refs/tags/%s^{}" % tag],
        capture_output=True, text=True, check=True,
    ).stdout.split("\n")
    shas = {}
    for line in out:
        if line.strip():
            sha, ref = line.split()
            shas[ref] = sha
    return shas.get("refs/tags/%s^{}" % tag) or shas.get("refs/tags/%s" % tag)


def main(argv):
    try:
        lock = read_lock((ROOT / "damit.lock").read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        print("damit.lock: %s" % e)
        return 1
    workflows = {p.name: p.read_text(encoding="utf-8") for p in (ROOT / ".github" / "workflows").glob("*.yml")}
    problems = check(lock, workflows)
    if "--remote" in argv:
        try:
            sha = remote_commit(lock["repo"], lock["tag"])
        except (OSError, subprocess.CalledProcessError) as e:
            problems.append("could not resolve tag %s on %s: %s" % (lock["tag"], lock["repo"], e))
        else:
            if sha is None:
                problems.append("tag %s does not exist on %s" % (lock["tag"], lock["repo"]))
            elif sha != lock["commit"]:
                problems.append("tag %s on %s is now %s, but damit.lock pins %s" % (lock["tag"], lock["repo"], sha, lock["commit"]))
    for p in problems:
        print("::error::" + p)
    if problems:
        return 1
    print("damit.lock OK: %s %s -> %s" % (lock["repo"], lock["tag"], lock["commit"]))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
