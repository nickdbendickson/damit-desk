"""DamIT Desk's NGVD29 -> NAVD88 shift comes from the VERTCON grid it ships (vertcon_conus.py), for the lower 48.

Until 2026-12 /api/vertcon and the job-log helper asked pyproj for EPSG:5102 -> EPSG:5103. Those are vertical
datum codes, not height CRSs, so pyproj cannot build the transform: the endpoint fell back to the bundled
North Dakota grid (the full-CONUS path never worked outside ND) and the job log printed a placeholder instead
of a number. The height CRSs that actually transform are EPSG:7968 -> EPSG:5703; the desk now reads the same
bundled grid DamIT Crest reads. Expected values are PROJ's own (vgridshift on us_noaa_vertcon{w,c,e}.tif), to
the millimetre.
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from damit_desktop import vertcon_conus  # noqa: E402

# (name, lon, lat, NAVD88 - NGVD29 in metres from PROJ)
PROJ_VALUES = (
    ("Absaraka, North Dakota", -97.38, 46.99, 0.33058),
    ("Denver, Colorado", -104.99, 39.74, 0.91763),
    ("New Orleans, Louisiana", -90.07, 29.95, -0.06219),
    ("Edenville, Michigan", -84.38, 43.81, -0.16966),
    ("Sacramento, California", -121.49, 38.58, 0.77350),
)


class GridTests(unittest.TestCase):
    def test_matches_proj_in_and_outside_north_dakota(self):
        for name, lon, lat, want in PROJ_VALUES:
            got = vertcon_conus.shift_m(lon, lat)
            self.assertIsNotNone(got, name)
            self.assertAlmostEqual(got, want, places=3, msg=name)
            self.assertAlmostEqual(vertcon_conus.shift_ft(lon, lat), want / 0.3048, places=2, msg=name)

    def test_none_outside_the_grid_and_for_bad_input(self):
        for lon, lat in ((-150.0, 61.0), (-97.0, 51.0), (-97.0, 23.0), (-130.0, 40.0), (-60.0, 40.0),
                         (float("nan"), 40.0), ("x", 40.0)):
            self.assertIsNone(vertcon_conus.shift_m(lon, lat), (lon, lat))

    def test_no_datum_codes_as_coordinate_systems(self):
        desk = HERE.parent / "damit_desktop"
        for name in ("__main__.py", "qgis_run.py", "vertcon_conus.py"):
            text = (desk / name).read_text(encoding="utf-8")
            self.assertNotIn("EPSG:5102", text, name)
            self.assertNotIn("EPSG:5103", text, name)

    def test_packaged_app_ships_the_grid(self):
        spec = (HERE.parent / "damit_desk.spec").read_text(encoding="utf-8")
        self.assertIn("vertcon_conus.bin", spec)
        self.assertTrue((HERE.parent / "damit_desktop" / "vertcon_conus.bin").is_file())


class EndpointTests(unittest.TestCase):
    def call(self, query):
        from damit_desktop.__main__ import _Handler as Handler

        sent = {}
        h = Handler.__new__(Handler)
        h._send = lambda code, body, ctype, *a, **k: sent.update(code=code, body=body, ctype=ctype)
        h._send_vertcon(query)
        return sent

    def test_shift_for_a_colorado_dam(self):
        sent = self.call({"lat": ["39.74"], "lon": ["-104.99"]})
        self.assertEqual(sent["code"], 200)
        data = json.loads(sent["body"])
        self.assertAlmostEqual(data["shift_m"], 0.91763, places=3)
        self.assertAlmostEqual(data["shift_ft"], 0.91763 / 0.3048, places=2)
        self.assertNotIn("pyproj", data["source"])
        self.assertNotIn("5102", data["source"])

    def test_no_value_and_bad_request(self):
        self.assertEqual(self.call({"lat": ["61"], "lon": ["-150"]})["code"], 404)
        self.assertEqual(self.call({"lat": ["x"], "lon": ["-150"]})["code"], 400)


class JobLogTests(unittest.TestCase):
    def test_shift_is_a_number_outside_north_dakota(self):
        from damit_desktop.qgis_run import vertcon_shift_ft, datum_warning

        denver = vertcon_shift_ft(-104.99, 39.74)
        self.assertIsNotNone(denver)
        self.assertAlmostEqual(denver, 0.91763 / 0.3048, places=2)
        text = datum_warning((-104.99, 39.74))
        self.assertIn("ft here", text)
        self.assertNotIn("about +1 ft", text)

    def test_outside_the_grid_keeps_the_placeholder(self):
        from damit_desktop.qgis_run import vertcon_shift_ft, datum_warning

        self.assertIsNone(vertcon_shift_ft(-150.0, 61.0))
        self.assertIn("about +1 ft", datum_warning((-150.0, 61.0)))


if __name__ == "__main__":
    unittest.main()
