"""Study checks: mapped streams and road crossings at the dam (crossings.py, GET /api/crossings). Fake HTTP, no
network: a vertical stream and two roads that cross it, so the geometry is known by hand.

    python3 app/desktop/tests/test_crossings.py
"""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

DESKTOP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(DESKTOP))

from damit_desktop import crossings as x  # noqa: E402

LAT, LON = 46.95, -97.35


def _fc(features):
    return {"type": "FeatureCollection", "features": features}


def _line(coords, props):
    return {"type": "Feature", "geometry": {"type": "LineString", "coordinates": coords}, "properties": props}


# A vertical "main" channel through the dam (order 2, Swan Creek) and a near tributary a touch closer (order 1).
STREAMS = _fc([
    _line([[LON, LAT - 0.02], [LON, LAT], [LON, LAT + 0.02]], {"streamorder": 2, "gnisidlabel": "Swan Creek"}),
    _line([[LON - 0.0001, LAT - 0.02], [LON - 0.0001, LAT], [LON - 0.0001, LAT + 0.02]], {"streamorder": 1, "gnisidlabel": "Tributary"}),
])
# Two roads crossing the channel: a local road at the dam, a highway 0.01deg north; and one road that misses.
ROADS = _fc([
    _line([[LON - 0.01, LAT], [LON + 0.01, LAT]], {"NAME": "County Rd 5", "MTFCC": "S1400"}),
    _line([[LON - 0.01, LAT + 0.01], [LON + 0.01, LAT + 0.01]], {"NAME": "US Hwy 10", "MTFCC": "S1100"}),
    _line([[LON + 0.03, LAT - 0.03], [LON + 0.04, LAT - 0.03]], {"NAME": "Far Rd", "MTFCC": "S1400"}),
])


class Fake:
    def __init__(self, fail=False):
        self.calls = 0
        self.fail = fail

    def __call__(self, url):
        self.calls += 1
        if self.fail:
            raise OSError("down")
        if "3DHP" in url or "hydro.nationalmap" in url:
            return STREAMS
        return ROADS


class Bankfull(unittest.TestCase):
    def test_width_grows_with_area_and_handles_none(self):
        self.assertIsNone(x.bankfull_width_ft(None))
        self.assertIsNone(x.bankfull_width_ft(0))
        self.assertIsNone(x.bankfull_width_ft(float("nan")))
        w = x.bankfull_width_ft(16.6)
        self.assertTrue(25 < w < 45, w)  # Swan Buffalo ~33 ft
        self.assertGreater(x.bankfull_width_ft(100), x.bankfull_width_ft(16.6))


class Geometry(unittest.TestCase):
    def test_streams_and_roads_parse(self):
        s = x.streams([LON - 0.05, LAT - 0.05, LON + 0.05, LAT + 0.05], Fake())
        self.assertEqual(len(s), 2)
        self.assertEqual(s[0]["name"], "Swan Creek")
        r = x.roads([LON - 0.05, LAT - 0.05, LON + 0.05, LAT + 0.05], Fake())
        self.assertEqual(len(r), 9)  # 3 roads x 3 TIGER layers (the fake ignores the layer)

    def test_main_channel_is_nearest_high_order(self):
        s = x.streams([0, 0, 0, 0], Fake())
        mc = x.main_channel(s, (LON, LAT))
        self.assertEqual(mc["order"], 2)
        self.assertEqual(mc["name"], "Swan Creek")
        self.assertLess(mc["nearestM"], 20)

    def test_road_crossings_found_sorted_deduped(self):
        s = x.streams([0, 0, 0, 0], Fake())
        r = x.roads([0, 0, 0, 0], Fake())
        c = x.road_crossings(r, s, (LON, LAT))
        # County Rd 5 at the dam and US Hwy 10 to the north each cross both channels, deduped to one per spot.
        roads_hit = {h["road"] for h in c}
        self.assertEqual(roads_hit, {"County Rd 5", "US Hwy 10"})
        self.assertEqual(c[0]["road"], "County Rd 5")  # nearest first
        self.assertEqual(c[0]["roadClass"], "local road")
        self.assertLess(c[0]["distM"], 20)
        self.assertEqual([h["distM"] for h in c], sorted(h["distM"] for h in c))  # ranked by distance


class AtPoint(unittest.TestCase):
    def test_collect_and_cache(self):
        with tempfile.TemporaryDirectory() as d:
            f = Fake()
            out = x.at_point(LAT, LON, [LON - 0.05, LAT - 0.05, LON + 0.05, LAT + 0.05], 16.6, Path(d), f)
            self.assertTrue(out["ok"])
            self.assertEqual(out["mainChannel"]["name"], "Swan Creek")
            self.assertTrue(25 < out["channelWidthFt"] < 45)
            self.assertTrue(out["crossings"])
            self.assertIn("fetchedUtc", out)
            first_calls = f.calls
            # second call is served from the cache (no new fetch)
            f2 = Fake()
            again = x.at_point(LAT, LON, [LON - 0.05, LAT - 0.05, LON + 0.05, LAT + 0.05], 16.6, Path(d), f2)
            self.assertTrue(again.get("cached"))
            self.assertEqual(f2.calls, 0)
            self.assertGreater(first_calls, 0)

    def test_cached_reply_takes_the_drainage_area_known_now(self):
        # audit #76: the cache is keyed on the box; a drainage area entered (or corrected) after the first call must
        # still reach the channel-width line, which is a formula of the area, not a network result.
        box = [LON - 0.05, LAT - 0.05, LON + 0.05, LAT + 0.05]
        with tempfile.TemporaryDirectory() as d:
            first = x.at_point(LAT, LON, box, None, Path(d), Fake())
            self.assertTrue(first["ok"])
            self.assertIsNone(first["channelWidthFt"])
            self.assertIsNone(first["drainageMi2"])
            f2 = Fake()
            later = x.at_point(LAT, LON, box, 16.6, Path(d), f2)
            self.assertEqual(f2.calls, 0, "the streams and roads come from the cache")
            self.assertTrue(later.get("cached"))
            self.assertEqual(later["drainageMi2"], 16.6)
            self.assertTrue(25 < later["channelWidthFt"] < 45)
            self.assertEqual(later["crossings"], first["crossings"])
            corrected = x.at_point(LAT, LON, box, 100.0, Path(d), Fake())
            self.assertEqual(corrected["drainageMi2"], 100.0)
            self.assertGreater(corrected["channelWidthFt"], later["channelWidthFt"])
            # the newest area is kept, so a later call that sends none still has it
            none_sent = x.at_point(LAT, LON, box, None, Path(d), Fake())
            self.assertEqual(none_sent["drainageMi2"], 100.0)

    def test_never_raises_on_bad_input(self):
        self.assertFalse(x.at_point(None, None)["ok"])
        self.assertFalse(x.at_point("x", "y")["ok"])
        self.assertFalse(x.at_point(999, 999)["ok"])

    def test_never_raises_on_network_error(self):
        out = x.at_point(LAT, LON, None, None, None, Fake(fail=True))
        self.assertFalse(out["ok"])
        self.assertIn("could not be reached", out["error"])

    def test_no_streams_is_a_clean_message(self):
        empty = lambda url: _fc([]) if "3DHP" in url or "hydro" in url else ROADS  # noqa: E731
        out = x.at_point(LAT, LON, None, None, None, empty)
        self.assertFalse(out["ok"])
        self.assertIn("no mapped streams", out["error"])


if __name__ == "__main__":
    unittest.main()
