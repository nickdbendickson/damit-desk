import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_damit_lock as c  # noqa: E402

SHA = "1b71ac9b88c0108f4b46d0b54daecda9e2d562d5"
OTHER = "0" * 40
LOCK = c.read_lock("repo = nickdbendickson/damit\ntag = v0.14.0\ncommit = %s\n" % SHA)

GOOD = """
jobs:
  a:
    uses: nickdbendickson/damit/.github/workflows/boann_windows.yml@%s # v0.14.0
    with:
      damit_ref: %s
  web:
    steps:
      - uses: actions/checkout@v4
      - uses: actions/checkout@v4
        with:
          repository: nickdbendickson/damit
          ref: %s # v0.14.0
          path: damit-ref
      - run: echo done
""" % (SHA, SHA, SHA)


class LockCheck(unittest.TestCase):
    def test_agreeing_workflows_pass(self):
        self.assertEqual(c.check(LOCK, {"t.yml": GOOD}), [])

    def test_floating_reusable_workflow_fails(self):
        bad = GOOD.replace("boann_windows.yml@" + SHA, "boann_windows.yml@main")
        self.assertEqual(len(c.check(LOCK, {"t.yml": bad})), 1)

    def test_other_damit_ref_fails(self):
        bad = GOOD.replace("damit_ref: " + SHA, "damit_ref: " + OTHER)
        self.assertEqual(len(c.check(LOCK, {"t.yml": bad})), 1)

    def test_checkout_without_ref_fails(self):
        bad = GOOD.replace("          ref: %s # v0.14.0\n" % SHA, "")
        problems = c.check(LOCK, {"t.yml": bad})
        self.assertEqual(len(problems), 1)
        self.assertIn("no ref", problems[0])

    def test_lock_commit_mismatch_fails_every_reference(self):
        lock = dict(LOCK, commit=OTHER)
        self.assertEqual(len(c.check(lock, {"t.yml": GOOD})), 3)

    def test_no_reference_at_all_fails(self):
        self.assertEqual(len(c.check(LOCK, {"t.yml": "jobs: {}\n"})), 1)

    def test_lock_must_hold_a_full_sha(self):
        with self.assertRaises(ValueError):
            c.read_lock("repo = a/b\ntag = v1\ncommit = main\n")


if __name__ == "__main__":
    unittest.main()
