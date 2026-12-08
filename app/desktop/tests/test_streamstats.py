"""River studies: USGS StreamStats peak flows at the dam (streamstats.py, GET /api/streamstats). Fake HTTP, no network:
the replies are trimmed from the live service at Swan Buffalo 12 (ND00199), 2026-12-08.

    python3 app/desktop/tests/test_streamstats.py
"""

from __future__ import annotations

import copy
import sys
import tempfile
import unittest
from pathlib import Path

DESKTOP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(DESKTOP))

from damit_desktop import streamstats as ss  # noqa: E402

GEOM = {"type": "Polygon", "coordinates": [[[-97.4, 46.9], [-97.3, 46.9], [-97.3, 47.0], [-97.4, 46.9]]]}
DELINEATION = {"stateAbbreviation": "nd", "bcrequest": {"bcLabels": "*", "wsresp": {"workspace_id": "", "featurecollection": [[
    {"name": "globalwatershedpoint", "feature": {"type": "FeatureCollection", "features": []}},
    {"name": "globalwatershed", "feature": {"type": "FeatureCollection", "features": [
        {"type": "Feature", "geometry": GEOM, "properties": {"GlobalWshd": 1}}]}}]]}}}
REGIONS = [{"id": 446, "name": "Peak_Region_C_2015_5096", "code": "GC140", "percentWeight": 100.0},
           {"id": 294, "name": "Low_flow_Region_A_2015_5170", "code": "GC1651", "percentWeight": 100.0}]
SCENARIOS = [{"statisticGroupID": 2, "statisticGroupName": "Peak-Flow Statistics", "regressionRegions": [
    {"id": 446, "name": "Peak_Region_C_2015_5096", "code": "GC140", "parameters": [
        {"code": "DRNAREA", "name": "Drainage Area", "unitType": {"abbr": "mi^2"}, "limits": {"min": 0.13, "max": 2812.0}},
        {"code": "RUGGED", "name": "Ruggedness_Number", "unitType": {"abbr": "ft/mi"}, "limits": {"min": 21.3, "max": 2265.0}}]}]}]
CHARS = [{"code": "DRNAREA", "value": 16.6}, {"code": "RUGGED", "value": 300.39}]


def estimate_of(body):
    s = copy.deepcopy(body[0])
    r = s["regressionRegions"][0]
    r["results"] = [
        {"code": "PK50AEP", "value": 66.0, "errors": [{"code": "ASEp", "value": 82.9}], "equation": "e1"},
        {"code": "PK1AEP", "value": 847.0, "errors": [{"code": "ASEp", "value": 55.2}], "equation": "e2"},
        {"code": "PK0_2AEP", "value": 1300.0, "errors": [], "equation": "e3"},
        {"code": "BFI", "value": 0.2},
    ]
    return [s]


class Fake:
    def __init__(self, chars=CHARS, fail_at=None):
        self.calls, self.chars, self.fail_at, self.body = [], chars, fail_at, None

    def get(self, url, params=None):
        self.calls.append(("GET", url, params))
        if self.fail_at and self.fail_at in url:
            raise OSError("down")
        if "delineate" in url:
            return copy.deepcopy(DELINEATION)
        if url == ss.SCENARIOS:
            return copy.deepcopy(SCENARIOS)
        if url == ss.CITATIONS:
            return [{"title": "2015, Regional regression equations ... SIR 2015-5096", "author": "Williams-Sether, T.,",
                     "citationURL": "http://dx.doi.org/10.3133/sir20155096"}]
        raise AssertionError(url)

    def post(self, url, body, params=None):
        self.calls.append(("POST", url, params))
        if url == ss.REGIONS:
            return copy.deepcopy(REGIONS)
        if url == ss.CHARACTERISTICS:
            self.labels = body["bcrequest"]["bcLabels"]
            return copy.deepcopy(self.chars)
        if url == ss.ESTIMATE:
            self.body = body
            return estimate_of(body)
        raise AssertionError(url)


class WorkflowTests(unittest.TestCase):
    def test_the_five_steps_and_the_summary(self):
        f = Fake()
        out = ss.peak_flows(46.98337, -97.39113, "nd", f.get, f.post)
        self.assertEqual(f.calls[0][2], {"lat": "46.983370", "lon": "-97.391130"})
        self.assertIn("/ND", f.calls[0][1])
        self.assertEqual(f.calls[2][2]["regressionregions"], "GC140,GC1651")
        self.assertEqual(f.calls[2][2]["statisticgroups"], 2)
        self.assertEqual(f.labels, "DRNAREA;RUGGED")
        sent = f.body[0]["regressionRegions"][0]
        self.assertEqual([p["value"] for p in sent["parameters"]], [16.6, 300.39])
        self.assertEqual(sent["percentWeight"], 100.0)
        self.assertEqual(out["drainageMi2"], 16.6)
        self.assertEqual([p["ari"] for p in out["peaks"]], [2.0, 100.0, 500.0])
        self.assertEqual(out["peaks"][1]["cfs"], 847.0)
        self.assertEqual(out["peaks"][1]["sePercent"], 55.2)
        self.assertIsNone(out["peaks"][2]["sePercent"])
        self.assertEqual(out["outOfRange"], [])
        self.assertIn("sir20155096", out["citations"][0]["url"])

    def test_out_of_range_and_missing_characteristics(self):
        f = Fake(chars=[{"code": "DRNAREA", "value": 5000.0}, {"code": "RUGGED", "value": 300.0}])
        self.assertEqual(ss.peak_flows(47, -97, "ND", f.get, f.post)["outOfRange"], ["DRNAREA"])
        f = Fake(chars=[{"code": "DRNAREA", "value": 16.6}])
        with self.assertRaisesRegex(ss.StreamStatsError, "RUGGED"):
            ss.peak_flows(47, -97, "ND", f.get, f.post)

    def test_helpers(self):
        self.assertEqual(ss.aep_percent("PK0_2AEP"), 0.2)
        self.assertEqual(ss.aep_percent("PK50AEP"), 50.0)
        self.assertIsNone(ss.aep_percent("BFI"))
        with self.assertRaises(ss.StreamStatsError):
            ss.watershed_geometry({"bcrequest": {"wsresp": {"featurecollection": [[]]}}})
        with self.assertRaises(ss.StreamStatsError):
            ss.peak_scenario([{"statisticGroupID": 4, "statisticGroupName": "Low flow"}])

    def test_at_point_caches_and_never_raises(self):
        with tempfile.TemporaryDirectory() as tmp:
            f = Fake()
            got = ss.at_point(46.98337, -97.39113, "ND", Path(tmp), f.get, f.post)
            self.assertTrue(got["ok"])
            n = len(f.calls)
            again = ss.at_point(46.98337, -97.39113, "ND", Path(tmp), f.get, f.post)
            self.assertTrue(again["cached"])
            self.assertEqual(len(f.calls), n)
            down = Fake(fail_at="delineate")
            bad = ss.at_point(47.1, -97.2, "ND", Path(tmp), down.get, down.post)
            self.assertFalse(bad["ok"])
            self.assertIn("could not be reached", bad["error"])
            self.assertFalse(ss.at_point("x", 1, "ND")["ok"])
            self.assertIn("state", ss.at_point(47, -97, "", None, f.get, f.post)["error"])


if __name__ == "__main__":
    unittest.main()
