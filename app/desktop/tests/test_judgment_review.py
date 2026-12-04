"""Judgment items and the review store (judgment_review.py, structure_review.py additions): ndhazard:classify's rail,
dams-in-series, bridges / crossings and lone 911 layers read back from small GeoPackages built here with OGR (the
column names of a real ND00199 run, DamSafety Hazard 2.25.10), decisions written into Hazard's
Facility_Review_Decisions.csv format and the desk's judgment store, the "Unsure" structure decision, the 911 date, and
Save and re-run with habitable_rule = reviewed (fake qgis_process; nothing real is started).

    python damit_crest/desktop/tests/test_judgment_review.py
"""

from __future__ import annotations

import csv
import json
import os
import sqlite3
import sys
import unittest
from pathlib import Path
from unittest import mock

DESKTOP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(DESKTOP))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from damit_desktop import judgment_review as jr  # noqa: E402
from damit_desktop import structure_review as sr  # noqa: E402
from damit_desktop.browser_io import BrowserIOError  # noqa: E402
from damit_desktop.profile import profile_scope  # noqa: E402
from test_nd_profile import ANALYSIS, DAM, Base, _xy  # noqa: E402
from test_structure_review import FAKE_QGIS, make_structures, square  # noqa: E402

try:
    from osgeo import ogr

    ogr.UseExceptions()
except ImportError:  # the desk's own Python has no GDAL; the suite's QGIS Python does
    ogr = None

#: The fake also lists HABITABLE_RULE in ndhazard:classify's help, so the desk sends it.
FAKE = FAKE_QGIS.replace('print("DAM_FOLDER: Dam folder\\nDEPTH: Depth")',
                         'print("DAM_FOLDER: Dam folder\\nDEPTH: Depth\\nHABITABLE_RULE: Habitable structures")')


def write_layer(path: Path, name: str, gtype, fields: list[tuple[str, int]], rows: list[tuple[dict, list]]):
    """A one-layer GeoPackage written by OGR with EPSG:5070 coordinates (as Hazard writes them); rows: (attributes,
    lon/lat points). The CRS is set in the GeoPackage tables afterwards, so PROJ's database is not needed."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        path.unlink()
    ds = ogr.GetDriverByName("GPKG").CreateDataSource(str(path))
    lyr = ds.CreateLayer(name, None, gtype)
    for fname, ftype in fields:
        lyr.CreateField(ogr.FieldDefn(fname, ftype))
    for attrs, pts in rows:
        f = ogr.Feature(lyr.GetLayerDefn())
        for k, v in attrs.items():
            f.SetField(k, v)
        g = ogr.Geometry(gtype)
        for x, y in _xy(pts):
            g.AddPoint_2D(x, y)
        f.SetGeometry(g)
        lyr.CreateFeature(f)
    ds = None
    con = sqlite3.connect(path)
    con.execute("insert or ignore into gpkg_spatial_ref_sys (srs_name, srs_id, organization, organization_coordsys_id, "
                "definition) values ('NAD83 / Conus Albers', 5070, 'EPSG', 5070, 'undefined')")
    con.execute("update gpkg_contents set srs_id = 5070")
    con.execute("update gpkg_geometry_columns set srs_id = 5070")
    con.commit()
    con.close()


S, R = ogr.OFTString if ogr else 4, ogr.OFTReal if ogr else 2
RAIL_FIELDS = [("Railroad", S), ("Subdivision", S), ("Passenger", S), ("Length_ft", R), ("Max_Depth_ft", R),
               ("Max_Vel_fps", R), ("Trains_Per_Day", R), ("Trains_Source", S), ("ND_Class", S), ("ND_Basis", S),
               ("Notes", S), ("Freeboard_ft", R)]
DAM_FIELDS = [("Dam_Name", S), ("NID_ID", S), ("Hazard_Potential", S), ("Height_ft", R), ("Flooded", S),
              ("Max_Depth_ft", R), ("Arrival_hr", R), ("Basis", S)]
CROSS_FIELDS = [("Structure", S), ("Category", S), ("Structure_No", S), ("Crosses", S), ("ADT", ogr.OFTInteger if ogr
                                                                                              else 0),
                ("Flooded", S), ("Max_Depth_ft", R), ("Channel_Depth_1m_ft", R), ("Source", S)]
RAIL_LOW = [(-97.2200, 46.9000), (-97.2190, 46.9002)]
RAIL_HIGH = [(-97.3620, 46.9540), (-97.3610, 46.9548)]


@unittest.skipIf(ogr is None, "needs GDAL / OGR (the suite's QGIS Python)")
class Tests(Base):
    def setUp(self):
        super().setUp()
        from fakeproc import write_exe

        self.qgis = write_exe(self.root / "qgis_process_judgment", FAKE)
        self.work = self.root / "work"
        self.dam_dir = self.work / "dams" / "ND00199"
        self.gpkg = make_structures(self.dam_dir, self.structure_rows())
        cls = self.dam_dir / "outputs" / "Classification"
        write_layer(cls / "Rail_Inundated.gpkg", "Rail_Inundated", ogr.wkbLineString, RAIL_FIELDS, [
            ({"Railroad": "BNSF", "Subdivision": "KO", "Passenger": "No", "Length_ft": 198.0, "Max_Depth_ft": 0.8,
              "Trains_Per_Day": 4.0, "Trains_Source": "FRA crossing 071105H", "ND_Class": "Low"}, RAIL_LOW),
            ({"Railroad": "BNSF", "Subdivision": "KO", "Passenger": "No", "Length_ft": 80.0, "Max_Depth_ft": 4.9,
              "Trains_Per_Day": 22.0, "Trains_Source": "FRA crossings 071105H, 071108D", "ND_Class": "High",
              "ND_Basis": "22 trains/day >= 10 - probable loss of life"}, RAIL_HIGH),
        ])
        write_layer(cls / "Dams_In_Series.gpkg", "Dams_In_Series", ogr.wkbPoint, DAM_FIELDS, [
            ({"Dam_Name": "Swan Buffalo Detention Dam 12", "NID_ID": "ND00199", "Hazard_Potential": "Significant",
              "Flooded": "Yes", "Max_Depth_ft": 13.7}, [(-97.3911, 46.9834)]),
            ({"Dam_Name": "(unnamed dam)", "NID_ID": "ND00951", "Hazard_Potential": "Low", "Flooded": "Yes",
              "Max_Depth_ft": 3.07}, [(-97.2239, 46.9034)]),
            ({"Dam_Name": "(unnamed dam)", "NID_ID": "ND00965", "Hazard_Potential": "Low", "Flooded": "No"},
             [(-97.30, 46.93)]),
        ])
        write_layer(cls / "Bridges_Culverts_Crossings.gpkg", "Bridges_Culverts_Crossings", ogr.wkbPoint, CROSS_FIELDS, [
            ({"Structure": "157TH AVE SE", "Category": "Culvert", "Structure_No": "9125251", "Crosses": "SWAN CREEK",
              "ADT": 59, "Flooded": "Yes", "Max_Depth_ft": 0.7}, [(-97.1794, 46.8899)]),
            ({"Structure": "COUNTY HIGHWAY", "Category": "Culvert", "Structure_No": "9123230", "Crosses": "SWAN CREEK",
              "ADT": 525, "Flooded": "Yes", "Max_Depth_ft": 6.6, "Source": "National Bridge Inventory"},
             [(-97.2319, 46.9052)]),
            ({"Structure": "ND HIGHWAY 18", "Category": "Road bridge", "ADT": 3010, "Flooded": "No"},
             [(-97.25, 46.92)]),
        ])
        self.env3 = mock.patch.dict(os.environ, {"DAMIT_ND_QGIS_PROCESS": str(self.qgis), "DAMIT_WORK": str(self.work),
                                                 "DECISIONS_COPY": str(self.root / "copy.json"),
                                                 "SCRIPT_COPY": str(self.root / "script.py")})
        self.env3.start()

    def tearDown(self):
        self.env3.stop()
        super().tearDown()

    @staticmethod
    def structure_rows():
        from test_structure_review import ROWS

        lone = (7, "NDGISHUB", "15854 36TH ST SE", "CASSELTON", "", "Yes", "Habitable", "LOW",
                "Inundated (economic loss)", 3, 2.0, 0.4, None,
                "911 point with no building (H1 default): no building outline within 100 ft - verify",
                square(-97.3400, 46.9600))
        return [*ROWS, lone]

    def listed(self, nid="ND00199"):
        return jr.judgment_list(sr.structures_gpkg(str(self.gpkg)), nid)

    def test_items_are_read_from_hazards_layers_worst_first(self):
        got = self.listed()
        kinds = [i["kind"] for i in got["items"]]
        self.assertEqual(kinds, ["rail", "rail", "dam", "dam", "crossing", "crossing", "lone911"])
        rail = got["items"][0]
        self.assertEqual((rail["name"], rail["ndClass"], rail["trains"]), ("BNSF KO", "High", 22.0))
        self.assertGreaterEqual(len(rail["line"]), 2)
        self.assertAlmostEqual(rail["at"][0], -97.3615, places=3)  # half-way along the stretch
        crossings = [i for i in got["items"] if i["kind"] == "crossing"]
        self.assertEqual([c["adt"] for c in crossings], [525, 59], "flooded only, highest ADT first")
        dams = {i["nid"]: i for i in got["items"] if i["kind"] == "dam"}
        self.assertEqual(set(dams), {"ND00199", "ND00951"}, "a dam that is not flooded is not listed")
        self.assertTrue(dams["ND00199"]["self"])
        self.assertEqual(dams["ND00199"]["auto"]["decision"], "dismiss")
        self.assertIn("dam being classified", dams["ND00199"]["auto"]["note"])
        self.assertNotIn("auto", dams["ND00951"])
        lone = got["items"][-1]
        self.assertEqual((lone["structId"], lone["depthFt"]), (7, 2.0))
        self.assertTrue(lone["shape"])
        self.assertEqual(got["problems"], [])

    def test_no_auto_dismiss_without_this_dams_nid(self):
        dams = [i for i in self.listed("")["items"] if i["kind"] == "dam"]
        self.assertFalse(any(i.get("auto") for i in dams))

    def save(self, decisions, nid="ND00199"):
        clean = jr.clean_judgment(decisions)
        return jr.write_judgment(sr.structures_gpkg(str(self.gpkg)), clean, "N. Engineer", self.log, nid)

    def facility_rows(self):
        path = self.dam_dir / "outputs" / jr.FACILITY_FILE
        with open(path, newline="", encoding="utf-8-sig") as fh:
            return list(csv.DictReader(fh))

    def test_rail_and_bridges_go_into_hazards_facility_file(self):
        items = {i["key"]: i for i in self.listed()["items"]}
        high = next(k for k, i in items.items() if i["kind"] == "rail" and i["ndClass"] == "High")
        low = next(k for k, i in items.items() if i["kind"] == "rail" and i["ndClass"] == "Low")
        adt525 = next(k for k, i in items.items() if i["kind"] == "crossing" and i["adt"] == 525)
        adt59 = next(k for k, i in items.items() if i["kind"] == "crossing" and i["adt"] == 59)
        got = self.save([{"kind": "rail", "key": high, "decision": "trains", "value": 8, "note": "BNSF timetable"},
                         {"kind": "rail", "key": low, "decision": "exclude"},
                         {"kind": "crossing", "key": adt525, "decision": "washed", "note": "approach fill"},
                         {"kind": "crossing", "key": adt59, "decision": "not"}])
        self.assertTrue(got["ok"], got)
        self.assertEqual(got["facility"], 4)
        path = self.dam_dir / "outputs" / jr.FACILITY_FILE
        self.assertTrue(path.read_bytes().startswith(b"\xef\xbb\xbf"), "UTF-8 with BOM, as Hazard writes it")
        with open(path, newline="", encoding="utf-8-sig") as fh:
            header = next(csv.reader(fh))
        self.assertEqual(header, jr.FACILITY_FIELDS + ["Saved_By", "Saved_At"])
        rows = {(r["Kind"], r["Decision"]): r for r in self.facility_rows()}
        trains = rows[("Railroad", "Set trains per day")]
        self.assertEqual((trains["Value"], trains["Auto_Value"], trains["Name"]), ("8", "22", "BNSF KO"))
        self.assertEqual((trains["Reviewer"], trains["Saved_By"], trains["CRS"]), ("N. Engineer", "DamIT Desk", "EPSG:5070"))
        self.assertTrue(trains["Saved_At"].startswith(trains["Date"]))
        self.assertEqual(rows[("Railroad", "Excluded")]["Note"], "not overtopped")
        # washed out is its own decision string now; the engineer's note stays clean (no "washed out:" prefix)
        self.assertEqual(rows[("Crossing", "Overtopped: washed out")]["Note"], "approach fill")
        self.assertNotIn(("Crossing", "Overtopped: yes"), rows)
        self.assertIn(("Crossing", "Overtopped: no"), rows)
        # read back onto the same items
        after = {i["key"]: i for i in self.listed()["items"]}
        self.assertEqual((after[high]["decision"]["decision"], after[high]["decision"]["value"]), ("trains", 8.0))
        self.assertEqual(after[low]["decision"]["decision"], "exclude")
        self.assertEqual(after[adt525]["decision"]["decision"], "washed")
        self.assertEqual(after[adt59]["decision"]["decision"], "not")
        self.assertEqual(after[adt59]["decision"]["savedBy"], "desk")

    def test_washed_out_is_its_own_decision_and_old_files_still_read_as_washed(self):
        # The new first-class decision string round-trips back to the "washed" code, with a clean note.
        new = jr._facility_decision({"Decision": "Overtopped: washed out", "Note": "approach fill"})
        self.assertEqual((new["decision"], new["note"]), ("washed", "approach fill"))
        # Back-compat: a pre-existing file saved washed out as Overtopped: yes with the words in the note.
        old = jr._facility_decision({"Decision": "Overtopped: yes", "Note": "washed out: approach fill"})
        self.assertEqual(old["decision"], "washed")

    def test_saving_again_replaces_the_row_and_keeps_other_rows_and_columns(self):
        path = self.dam_dir / "outputs" / jr.FACILITY_FILE
        path.write_text("﻿Kind,Name,Decision,Value,Auto_Value,Note,Reviewer,Date,Lon,Lat,X,Y,CRS,Length_ft,"
                        "Item_ID,Detail,My_Column\n"
                        "Road,MAIN ST,Set AADT,800,,,Q,2026-11-29,-97.1,46.8,,,EPSG:5070,100,R3,,keep me\n",
                        encoding="utf-8")
        key = next(i["key"] for i in self.listed()["items"] if i["kind"] == "rail" and i["ndClass"] == "High")
        self.save([{"kind": "rail", "key": key, "decision": "confirm"}])
        self.save([{"kind": "rail", "key": key, "decision": "trains", "value": 12}])
        rows = self.facility_rows()
        self.assertEqual([r["Kind"] for r in rows], ["Road", "Railroad"])
        self.assertEqual(rows[0]["My_Column"], "keep me")
        self.assertEqual((rows[1]["Decision"], rows[1]["Value"]), ("Set trains per day", "12"))

    def test_same_count_is_a_confirmation(self):
        key = next(i["key"] for i in self.listed()["items"] if i["kind"] == "rail" and i["ndClass"] == "High")
        self.save([{"kind": "rail", "key": key, "decision": "trains", "value": 22}])
        self.assertEqual(self.facility_rows()[0]["Decision"], "Confirmed")

    def test_an_unreadable_facility_file_is_never_overwritten(self):
        path = self.dam_dir / "outputs" / jr.FACILITY_FILE
        path.write_text("what,is,this\n1,2,3\n", encoding="utf-8")
        key = next(i["key"] for i in self.listed()["items"] if i["kind"] == "rail")
        got = self.save([{"kind": "rail", "key": key, "decision": "confirm"}])
        self.assertFalse(got["ok"])
        self.assertIn("could not be read", got["error"])
        self.assertEqual(path.read_text(encoding="utf-8"), "what,is,this\n1,2,3\n")

    def test_dams_in_series_go_into_the_desks_store(self):
        got = self.save([{"kind": "dam", "key": "dam:ND00951", "decision": "confirm", "note": "overtops"},
                         {"kind": "dam", "key": "dam:ND00199", "decision": "dismiss", "auto": True,
                          "note": "This is the dam being classified"}])
        self.assertEqual(got["desk"], 2)
        store = json.loads((self.dam_dir / "reviews" / "judgment_reviews.json").read_text(encoding="utf-8"))
        self.assertEqual(store["format"], "damit-desk-judgment-reviews")
        by = {i["key"]: i for i in store["items"]}
        self.assertEqual((by["dam:ND00951"]["decision"], by["dam:ND00951"]["reviewer"]), ("confirmed", "N. Engineer"))
        self.assertTrue(by["dam:ND00199"]["auto"])
        with open(self.dam_dir / "reviews" / "judgment_reviews.csv", newline="", encoding="utf-8-sig") as fh:
            self.assertEqual(len(list(csv.DictReader(fh))), 2)
        dams = {i["nid"]: i for i in self.listed()["items"] if i["kind"] == "dam"}
        self.assertEqual(dams["ND00951"]["decision"]["decision"], "confirm")
        self.assertEqual(dams["ND00199"]["decision"]["decision"], "dismiss")
        self.assertNotIn("auto", dams["ND00199"], "saved: no longer only a suggestion")

    def test_judgment_decisions_are_checked(self):
        for bad in ([{"kind": "rail", "key": "rail:1", "decision": "maybe"}],
                    [{"kind": "rail", "key": "rail:1", "decision": "trains", "value": -2}],
                    [{"kind": "lone911", "key": "lone911:7", "decision": "built"}],
                    [{"kind": "dam", "decision": "confirm"}], "x"):
            with self.assertRaises(BrowserIOError, msg=bad):
                jr.clean_judgment(bad)
        self.assertEqual(jr.clean_judgment(None), [])

    def test_unsure_structure_decision_and_saved_time(self):
        got = sr.clean_decisions([{"id": 1, "at": [-97.35, 46.95], "habitable": "unsure", "note": "trees"}])
        self.assertEqual((got[0]["category"], got[0]["acerType"], got[0]["persons"]), ("Unverified", "", None))
        at = {r["id"]: r for r in sr.review_list(sr.structures_gpkg(str(self.gpkg)))["rows"]}[1]["at"]
        (self.dam_dir / "outputs" / sr.REVIEW_FILE).write_text(
            "﻿Lon,Lat,X,Y,CRS,Struct_ID,Category,ACER_Type,Persons,Note,Reviewer,Date,Sources,Saved_By,Saved_At\n"
            f"{at[0]:.7f},{at[1]:.7f},,,EPSG:5070,1,Unverified,,,trees,N,2026-12-01,NSI,DamIT Desk,2026-12-01 09:14\n",
            encoding="utf-8")
        row = {r["id"]: r for r in sr.review_list(sr.structures_gpkg(str(self.gpkg)))["rows"]}[1]
        self.assertEqual((row["decision"]["habitable"], row["decision"]["time"]), ("unsure", "2026-12-01 09:14"))
        self.assertIn('row["Saved_At"] = time.strftime', sr.SCRIPT)

    def test_911_date_and_footprint_on_the_rows(self):
        con = sqlite3.connect(self.gpkg)
        con.execute('alter table "Habitable_Structures" add column ND_Site_NGUID text')
        con.execute("update Habitable_Structures set ND_Site_NGUID = '{abc-1}' where Struct_ID = 7")
        con.commit()
        con.close()
        dl = self.dam_dir / "outputs" / "_downloads"
        dl.mkdir()
        (dl / "NDGISHUB_address_points_20261201_x.geojson").write_text(json.dumps({"type": "FeatureCollection",
            "features": [{"type": "Feature", "geometry": None,
                          "properties": {"Site_NGUID": "{ABC-1}", "DateUpdate": 1649862038000}}]}), encoding="utf-8")
        rows = {r["id"]: r for r in sr.review_list(sr.structures_gpkg(str(self.gpkg)))["rows"]}
        self.assertEqual(rows[7]["date911"], "2022-04-13")
        self.assertEqual(rows[1]["date911"], "")
        self.assertEqual(len(rows[1]["shape"]), 5, "the footprint's ring, closed")
        lone = [i for i in self.listed()["items"] if i["kind"] == "lone911"][0]
        self.assertEqual(lone["date911"], "2022-04-13")

    def test_summary_counts_roads_rail_crossings_and_dams(self):
        c = sr.run_summary(self.dam_dir / "outputs", self.gpkg)
        self.assertEqual((c["counts"]["rail"], c["counts"]["railHigh"]), (2, 1))
        self.assertEqual((c["counts"]["crossings"], c["counts"]["damsInSeries"], c["counts"]["roads"]), (2, 2, 0))
        (self.dam_dir / "outputs" / "Hazard_Classification_Summary.txt").write_text(
            "HABITABILITY (911 / REVIEWED RULE)\n  - rule applied: reviewed\n", encoding="utf-8")
        self.assertEqual(sr.run_summary(self.dam_dir / "outputs", self.gpkg)["rule"], "reviewed")

    def test_reclassify_with_the_reviewed_rule_and_judgment_only(self):
        dam = {**DAM, "depthRaster": str(self.root / "depth.tif")}
        (self.root / "depth.tif").write_bytes(b"x")
        key = next(i["key"] for i in self.listed()["items"] if i["kind"] == "rail")
        review = {"gpkg": str(self.gpkg), "reviewer": "N. Engineer", "habitableRule": "reviewed",
                  "judgment": [{"kind": "rail", "key": key, "decision": "confirm"}]}
        with profile_scope("nd"):
            res = sr.run_review(dam, ANALYSIS, str(self.work), self.log, review=review)
        self.assertTrue(res["ok"], self.lines)
        runs = self.runs()
        self.assertFalse(any(".py" in r.split()[1] for r in runs), "no structure decisions: the review script is not run")
        classify = [r for r in runs if "ndhazard:classify" in r]
        self.assertTrue(classify and "--HABITABLE_RULE=1" in classify[0], runs)
        rv = res["review"]
        self.assertEqual((rv["rule"], rv["judgmentWritten"], rv["written"]), ("reviewed", 1, 0))
        self.assertEqual((rv["before"]["nd"], rv["after"]["nd"]), ("High", "Medium"))
        self.assertEqual(rv["after"]["counts"]["rail"], 2)

    def test_reclassify_with_nothing_asked_stops(self):
        with profile_scope("nd"):
            res = sr.run_review(DAM, ANALYSIS, str(self.work), self.log, review={"gpkg": str(self.gpkg), "reviewer": "N"})
        self.assertFalse(res["ok"])
        self.assertEqual(self.runs(), [])

    def test_existing_rule_is_not_sent(self):
        dam = {**DAM, "depthRaster": str(self.root / "depth.tif")}
        (self.root / "depth.tif").write_bytes(b"x")
        with profile_scope("nd"):
            sr.run_review(dam, ANALYSIS, str(self.work), self.log,
                          review={"gpkg": str(self.gpkg), "reviewer": "N", "habitableRule": "legacy"})
        classify = [r for r in self.runs() if "ndhazard:classify" in r]
        self.assertTrue(classify)
        self.assertNotIn("HABITABLE_RULE", classify[0])


if __name__ == "__main__":
    unittest.main()
