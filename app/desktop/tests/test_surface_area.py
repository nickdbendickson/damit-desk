"""A surface area of 0 is unknown, never an area (field test 2026-12-01).

The Record step's "Surface area at top of dam" used to read "0 = unknown", and the 0 went to the Runner as an area.
handoff._area and qgis_run._area pass a positive number and turn 0, blank, or junk into None, so the Runner estimates
the reservoir area from the terrain.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import damit_desktop.handoff as handoff  # noqa: E402
import damit_desktop.qgis_run as qr  # noqa: E402


class SurfaceAreaTests(unittest.TestCase):
    def test_zero_or_blank_is_unknown(self):
        for fn in (handoff._area, qr._area):
            with self.subTest(fn=fn.__module__):
                self.assertIsNone(fn(0))
                self.assertIsNone(fn(-3))
                self.assertIsNone(fn(None))
                self.assertIsNone(fn(""))
                self.assertIsNone(fn(float("nan")))
                self.assertEqual(fn(154.5), 154.5)
                self.assertEqual(fn("154.5"), 154.5)


if __name__ == "__main__":
    unittest.main()
