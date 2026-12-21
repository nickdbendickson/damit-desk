"""Structure Review (structure_review.py): the list of wet structures to review from ndhazard:classify's
Habitable_Structures.gpkg, the decisions handed to DamSafety Hazard's own review code under qgis_process, and Save and
re-run's before / after. Runs against a fake qgis_process; nothing real is started.

The real hand-off (DamSafety Hazard's review.ReviewStore writing Structure_Review_Decisions.csv, and its attach()
matching the rows to the structures again, as classify does) is checked by RealHazardTests when DAMIT_TEST_REAL_QGIS=1
and qgis_process can import DamSafety_Hazard (cloud check 2026-11-30: QGIS 3.34, DamSafety Hazard from DWR_Plugins main).

    python3 damit_crest/desktop/tests/test_structure_review.py
"""

from __future__ import annotations

import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path, PureWindowsPath
from unittest import mock

DESKTOP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(DESKTOP))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from damit_desktop import qgis_run as qr  # noqa: E402
from damit_desktop import structure_review as sr  # noqa: E402
from damit_desktop import structure_review_us as sru  # noqa: E402
from test_absaraka_ux import gp_point  # noqa: E402
from damit_desktop.browser_io import BrowserIOError  # noqa: E402
from damit_desktop.profile import profile_scope  # noqa: E402
from test_nd_profile import ANALYSIS, DAM, Base, _xy, nd_polygon  # noqa: E402

COLS = ("Struct_ID integer, Sources text, Address text, City text, Occupancy text, Habitable text, ACER_Type text, "
        "ACER_Zone_Label text, ND_Outcome text, Persons integer, Max_Depth_ft real, Max_Vel_fps real, Reviewed text, "
        "Notes text")


def square(lon: float, lat: float, d: float = 0.00012):
    return [(lon, lat), (lon + d, lat), (lon + d, lat + d * 0.7), (lon, lat + d * 0.7), (lon, lat)]


ROWS = [
    # unverified, low zone -> group 3
    (4, "MS_BUILDINGS", None, None, "", "Unverified", "House on foundation", "LOW", "Inundated (economic loss)", 0, 0.5,
     0.2, None, None, square(-97.3520, 46.9580)),
    # habitable by NSI only, high zone -> group 2
    (2, "MS_BUILDINGS;NSI", None, None, "RES2", "Yes", "Mobile home", "HIGH", "Probable loss of life", 3, 5.0, 4.0, None,
     None, square(-97.3560, 46.9560)),
    # unverified, judgment zone -> group 1
    (1, "NSI", None, None, "RES1-1SNB", "Unverified", "House on foundation", "JUDGMENT", "Judgment zone", 0, 3.2, 2.1,
     None, None, square(-97.3578, 46.9555)),
    # a 911 point: habitable by itself, no review needed
    (3, "NDGISHUB", "519 8TH ST N", "CASSELTON", "", "Yes", "Habitable", "LOW", "Inundated (economic loss)", 3, 0.9, 0.3,
     None, None, square(-97.3540, 46.9570)),
    # reviewed earlier -> group 4
    (6, "NSI", None, None, "RES1", "Yes", "House on foundation", "LOW", "Inundated (economic loss)", 3, 0.4, 0.1,
     "N. Engineer 2026-11-29 (category)", None, square(-97.3510, 46.9585)),
    # dry: not listed
    (5, "NSI", None, None, "AGR1", "Unverified", "House on foundation", "DRY", "Not inundated", 0, None, None, None,
     None, square(-97.3500, 46.9590)),
]


def make_structures(folder: Path, rows=ROWS) -> Path:
    """<dam>/outputs/Classification/Habitable_Structures.gpkg with the columns ndhazard:classify writes."""
    cls = folder / "outputs" / "Classification"
    cls.mkdir(parents=True, exist_ok=True)
    path = cls / "Habitable_Structures.gpkg"
    path.unlink(missing_ok=True)
    con = sqlite3.connect(path)
    con.execute("create table gpkg_spatial_ref_sys (srs_id integer, organization text, organization_coordsys_id integer)")
    con.execute("insert into gpkg_spatial_ref_sys values (5070, 'EPSG', 5070)")
    con.execute("create table gpkg_contents (table_name text, data_type text, srs_id integer)")
    con.execute("insert into gpkg_contents values ('Habitable_Structures', 'features', 5070)")
    con.execute(f'create table "Habitable_Structures" (fid integer primary key, {COLS}, geom MULTIPOLYGON)')
    names = [c.split()[0] for c in COLS.split(", ")] + ["geom"]
    con.executemany(f'insert into "Habitable_Structures" ({", ".join(names)}) values ({", ".join("?" * len(names))})',
                    [(*r[:-1], nd_polygon(r[-1])) for r in rows])
    con.commit()
    con.close()
    qa = folder / "outputs" / "QA"
    qa.mkdir(exist_ok=True)
    (qa / "Last_Run_Snapshot.json").write_text(json.dumps({"version": 1, "nd": "High", "tm11": "Significant",
                                                           "lij": 4.0, "time": "2026-11-30 12:00"}), encoding="utf-8")
    return path


#: qgis_process for these tests: the desk's review script (run <file>.py -- KEY=value) and ndhazard:classify.
FAKE_QGIS = r"""#!/usr/bin/env python3
import json, os, sqlite3, sys
from pathlib import Path
args = sys.argv[1:]
Path(os.environ["CALLS"]).open("a").write(" ".join(args) + "\n")
if args[:1] == ["help"]:
    print("DAM_FOLDER: Dam folder\nDEPTH: Depth")
    sys.exit(0)
if args[:1] == ["run"] and args[1].endswith(".py"):
    if os.environ.get("FAKE_NO_HAZARD"):
        print("DamSafety Hazard is not installed in this QGIS profile (No module named 'DamSafety_Hazard')")
        sys.exit(1)
    kv = dict(a.split("=", 1) for a in args[args.index("--") + 1:])
    Path(os.environ["SCRIPT_COPY"]).write_text(Path(args[1]).read_text())
    items = json.loads(Path(kv["DECISIONS"]).read_text())
    Path(os.environ["DECISIONS_COPY"]).write_text(json.dumps({"items": items, "reviewer": kv["REVIEWER"],
                                                              "gpkg": kv["GPKG"]}))
    out = os.path.join(os.path.dirname(os.path.dirname(kv["GPKG"])), "Structure_Review_Decisions.csv")
    print("REVIEW_FILE:\t" + out)
    print("WRITTEN:\t%d" % sum(1 for i in items if not i.get("clear")))
    print("CLEARED:\t%d" % sum(1 for i in items if i.get("clear")))
    print("SKIPPED:\t")
    sys.exit(0)
if any(a.endswith(":classify") for a in args):
    folder = next(a.split("=", 1)[1] for a in args if a.startswith("--DAM_FOLDER="))
    out = os.path.join(folder, "outputs")
    con = sqlite3.connect(os.path.join(out, "Classification", "Habitable_Structures.gpkg"))
    con.execute("update Habitable_Structures set Habitable = 'No', Reviewed = 'N. Engineer' where Struct_ID = 1")
    con.commit()
    con.close()
    Path(out, "QA", "Last_Run_Snapshot.json").write_text(json.dumps({"version": 1, "nd": "Medium", "tm11": "Low",
                                                                     "lij": 1.0}))
    print("ND_CLASS:\tMedium")
    print("TM11_CLASS:\tLow")
    print("OUTPUT_FOLDER:\t" + out)
sys.exit(0)
"""


class Tests(Base):
    def setUp(self):
        super().setUp()
        from fakeproc import write_exe

        self.qgis = write_exe(self.root / "qgis_process_review", FAKE_QGIS)
        self.work = self.root / "work"
        self.dam_dir = self.work / "dams" / "ND00199"
        self.gpkg = make_structures(self.dam_dir)
        self.copy = self.root / "decisions_copy.json"
        self.script = self.root / "script_copy.py"
        self.env2 = mock.patch.dict(os.environ, {"DAMIT_ND_QGIS_PROCESS": str(self.qgis), "DAMIT_WORK": str(self.work),
                                                 "DECISIONS_COPY": str(self.copy), "SCRIPT_COPY": str(self.script)})
        self.env2.start()

    def tearDown(self):
        self.env2.stop()
        super().tearDown()

    def listed(self):
        return {r["id"]: r for r in sr.review_list(sr.structures_gpkg(str(self.gpkg)))["rows"]}

    def test_list_is_worst_first_with_sources_and_figures(self):
        got = sr.review_list(sr.structures_gpkg(str(self.gpkg)))
        self.assertEqual([r["id"] for r in got["rows"]], [1, 2, 4, 6])
        self.assertEqual([r["group"] for r in got["rows"]], [1, 2, 3, 4])
        first = got["rows"][0]
        self.assertEqual((first["zone"], first["depthFt"], first["velFps"], first["sources"]), ("JUDGMENT", 3.2, 2.1, ["NSI"]))
        self.assertEqual(got["rows"][1]["sources"], ["footprint", "NSI"])
        self.assertAlmostEqual(first["at"][0], -97.35774, places=4)
        self.assertAlmostEqual(first["at"][1], 46.955542, places=4)
        self.assertEqual((got["wet"], got["unverified"]), (5, 2))
        self.assertEqual(got["summary"]["nd"], "High")
        self.assertEqual(got["summary"]["lij"], 4.0)
        c = got["summary"]["counts"]
        self.assertEqual((c["wet"], c["habitable"], c["unverified"], c["reviewed"], c["high"]), (5, 3, 2, 1, 1))
        self.assertTrue(got["decisionsFile"].endswith(os.path.join("outputs", "Structure_Review_Decisions.csv")))

    def test_saved_decision_is_shown_on_its_structure(self):
        at = self.listed()[2]["at"]
        (self.dam_dir / "outputs" / sr.REVIEW_FILE).write_text(
            "﻿Lon,Lat,X,Y,CRS,Struct_ID,Category,ACER_Type,Persons,Note,Reviewer,Date,Sources\n"
            f"{at[0]:.7f},{at[1]:.7f},,,EPSG:5070,2,Dwelling,Mobile home,2,occupied trailer,N. Engineer,2026-11-30,NSI\n",
            encoding="utf-8")
        rows = self.listed()
        self.assertEqual(rows[2]["decision"]["habitable"], "yes")
        self.assertEqual(rows[2]["decision"]["kind"], "mobile")
        self.assertEqual(rows[2]["decision"]["persons"], 2)
        self.assertIsNone(rows[1]["decision"])

    def test_only_the_structures_layer_inside_the_work_folder(self):
        with self.assertRaises(BrowserIOError):
            sr.structures_gpkg(str(self.gpkg.parent / "Roads_Inundated.gpkg"))
        outside = Path(tempfile.mkdtemp()) / "Habitable_Structures.gpkg"
        try:
            shutil.copy(self.gpkg, outside)
            with self.assertRaises(BrowserIOError):
                sr.structures_gpkg(str(outside))
        finally:
            shutil.rmtree(outside.parent)

    def test_decisions_are_checked(self):
        at = [-97.35, 46.95]
        got = sr.clean_decisions([{"id": 1, "at": at, "habitable": "no", "note": "  machine   shed "},
                                  {"id": 2, "at": at, "habitable": "yes", "kind": "mobile", "persons": 2},
                                  {"id": 3, "at": at, "habitable": "yes", "kind": "other"},
                                  {"id": 4, "at": at, "clear": True}])
        self.assertEqual(got[0], {"id": 1, "at": at, "category": "Not habitable", "acerType": "", "persons": None,
                                  "note": "machine shed"})
        self.assertEqual((got[1]["category"], got[1]["acerType"], got[1]["persons"]), ("Dwelling", "Mobile home", 2))
        self.assertEqual((got[2]["category"], got[2]["acerType"]), ("Occupied non-residential", ""))
        self.assertTrue(got[3]["clear"])
        for bad in ([], [{"id": "1", "at": at, "habitable": "no"}], [{"id": 1, "habitable": "no"}],
                    [{"id": 1, "at": at, "habitable": "yes"}], [{"id": 1, "at": at, "habitable": "maybe"}],
                    [{"id": 1, "at": at, "habitable": "yes", "kind": "house", "persons": -1}]):
            with self.assertRaises(BrowserIOError, msg=bad):
                sr.clean_decisions(bad)

    def test_write_hands_the_decisions_to_hazards_review_code(self):
        at = self.listed()[1]["at"]
        with profile_scope("nd"):
            got = sr.write_decisions(self.gpkg, sr.clean_decisions([{"id": 1, "at": at, "habitable": "no"}]),
                                     "N. Engineer", self.log)
        self.assertTrue(got["ok"], self.lines)
        self.assertEqual((got["written"], got["cleared"], got["skipped"]), (1, 0, []))
        run = self.runs()[0]
        self.assertTrue(run.startswith("run ") and ".py -- GPKG=" in run, run)
        # e2e 2026-12-01: qgis_process reads the script path as Python text, so it goes with forward slashes
        self.assertNotIn("\\", run.split(" -- ")[0], run)
        self.assertEqual(qr.script_arg(PureWindowsPath(r"C:\Users\NICHOL~1\AppData\Local\Temp\d\s.py")),
                         "C:/Users/NICHOL~1/AppData/Local/Temp/d/s.py")
        sent = json.loads(self.copy.read_text())
        self.assertEqual(sent["reviewer"], "N. Engineer")
        self.assertEqual(sent["items"][0]["category"], "Not habitable")
        script = self.script.read_text()
        # the script writes through Hazard's own review code, never its own copy of the format
        self.assertIn("from DamSafety_Hazard import review as RV", script)
        self.assertIn("store.set_decision(", script)
        self.assertIn("store.save()", script)
        self.assertNotIn("import csv", script)

    def test_write_says_when_hazard_is_missing(self):
        at = self.listed()[1]["at"]
        with mock.patch.dict(os.environ, {"FAKE_NO_HAZARD": "1"}), profile_scope("nd"):
            got = sr.write_decisions(self.gpkg, sr.clean_decisions([{"id": 1, "at": at, "habitable": "no"}]),
                                     "N. Engineer", self.log)
        self.assertFalse(got["ok"])
        self.assertIn("DamSafety Hazard is not installed", got["error"])

    def test_save_and_rerun_reports_before_and_after(self):
        at = self.listed()[1]["at"]
        dam = {**DAM, "depthRaster": str(self.root / "depth.tif")}
        (self.root / "depth.tif").write_bytes(b"x")
        review = {"gpkg": str(self.gpkg), "reviewer": "N. Engineer",
                  "decisions": [{"id": 1, "at": at, "habitable": "no", "note": "barn"}]}
        with profile_scope("nd"):
            res = sr.run_review(dam, ANALYSIS, str(self.work), self.log, review=review)
        self.assertTrue(res["ok"], self.lines)
        rv = res["review"]
        self.assertEqual((rv["before"]["nd"], rv["after"]["nd"]), ("High", "Medium"))
        self.assertEqual((rv["before"]["lij"], rv["after"]["lij"]), (4.0, 1.0))
        self.assertEqual((rv["before"]["counts"]["unverified"], rv["after"]["counts"]["unverified"]), (2, 1))
        self.assertEqual(rv["written"], 1)
        self.assertTrue(rv["reclassified"])
        runs = self.runs()
        self.assertTrue(runs[0].startswith("run ") and ".py" in runs[0].split()[1], runs)
        self.assertTrue(any(r.startswith("run ndhazard:classify ") for r in runs[1:]), runs)
        self.assertEqual(res["classification"]["suggestedClass"], "Medium")

    def test_save_and_rerun_needs_a_reviewer_and_stops_before_classify(self):
        at = self.listed()[1]["at"]
        with profile_scope("nd"):
            res = sr.run_review(DAM, ANALYSIS, str(self.work), self.log,
                                review={"gpkg": str(self.gpkg), "reviewer": " ",
                                        "decisions": [{"id": 1, "at": at, "habitable": "no"}]})
        self.assertFalse(res["ok"])
        self.assertEqual(self.runs(), [])

    def flag(self, sql: str, *args):
        """Add Hazard's review columns (Type_Conflict, Lifeline, Near_Threshold, Zone_On_Velocity) and set some."""
        con = sqlite3.connect(self.gpkg)
        have = {r[1] for r in con.execute('pragma table_info("Habitable_Structures")')}
        for c in ("Type_Conflict", "Lifeline", "Near_Threshold", "Zone_On_Velocity"):
            if c not in have:
                con.execute(f'alter table "Habitable_Structures" add column {c} text')
        con.execute(sql, args)
        con.commit()
        con.close()

    def test_hazards_reasons_are_listed_and_flag_a_911_point(self):
        self.flag("update Habitable_Structures set Type_Conflict = 'Yes', Near_Threshold = 'ACER high', "
                  "Notes = 'ACER type from the footprint shape (possible single-wide manufactured home) - verify' "
                  "where Struct_ID = 1")
        self.flag("update Habitable_Structures set Notes = ? where Struct_ID = 3",
                  "911 point with no building: no building outline within 300 ft")
        got = sr.review_list(sr.structures_gpkg(str(self.gpkg)))
        rows = {r["id"]: r for r in got["rows"]}
        self.assertEqual(rows[1]["reasons"], ["unverified", "judgment", "near", "conflict", "mobile"])
        self.assertEqual(rows[2]["reasons"], ["legacy"])
        # a 911 point is habitable by itself, but Hazard's own flag puts it on the list
        self.assertEqual((rows[3]["group"], rows[3]["reasons"]), (3, ["lone911"]))
        self.assertEqual(got["reasonText"]["lone911"], "911 point with no building")
        self.assertEqual(got["profile"], "nd")

    def test_saved_in_qgis_or_desk_and_decisions_that_match_nothing(self):
        at = self.listed()[2]["at"]
        (self.dam_dir / "outputs" / sr.REVIEW_FILE).write_text(
            "\ufeffLon,Lat,X,Y,CRS,Struct_ID,Category,ACER_Type,Persons,Note,Reviewer,Date,Sources,Saved_By\n"
            f"{at[0]:.7f},{at[1]:.7f},,,EPSG:5070,2,Dwelling,Mobile home,2,trailer,N,2026-11-30,NSI,DamIT Desk\n"
            "-97.3000000,46.9000000,,,EPSG:5070,40,Dwelling,House on foundation,,,Q,2026-11-29,NSI,\n"
            "-97.3100000,46.9100000,,,EPSG:5070,41,Not habitable,,,barn,Q,2026-11-29,NSI,\n",
            encoding="utf-8")
        got = sr.review_list(sr.structures_gpkg(str(self.gpkg)))
        rows = {r["id"]: r for r in got["rows"]}
        self.assertEqual(rows[2]["decision"]["savedBy"], "desk")
        orphans = {o["structId"]: o for o in got["orphans"]}
        self.assertEqual(set(orphans), {"40", "41"})
        self.assertFalse(orphans["40"]["expected"])
        self.assertTrue(orphans["41"]["expected"], "Hazard leaves not-habitable structures out of its layer")
        self.assertEqual(orphans["40"]["decision"]["savedBy"], "qgis")
        self.assertEqual(orphans["40"]["at"], [-97.3, 46.9])

    def test_an_orphan_is_removed_by_its_place(self):
        at = [-97.3, 46.9]
        got = sr.clean_decisions([{"id": None, "at": at, "clear": True, "orphan": True}])
        self.assertEqual(got, [{"id": None, "at": at, "clear": True, "orphan": True}])
        with self.assertRaises(BrowserIOError):
            sr.clean_decisions([{"id": None, "at": at, "orphan": True, "habitable": "no"}])
        self.assertIn("store.remove_decision({\"geom\": QgsGeometry.fromPointXY(p)", sr.SCRIPT)
        self.assertIn('row["Saved_By"] = "DamIT Desk"', sr.SCRIPT)

    def test_depth_raster_for_the_map(self):
        gpkg = sr.structures_gpkg(str(self.gpkg))
        self.assertIsNone(sr.depth_raster(gpkg))
        typed = self.work / "run" / "Depth.tif"
        typed.parent.mkdir()
        typed.write_bytes(b"x")
        self.assertEqual(sr.depth_raster(gpkg, str(typed)), typed.resolve())
        self.assertIsNone(sr.depth_raster(gpkg, str(self.gpkg)), "only raster files")
        # audit #75: the page's ?depth= is honoured only inside the work folder, like every other served file
        outside = self.root / "elsewhere" / "Depth.tif"
        outside.parent.mkdir()
        outside.write_bytes(b"x")
        # ... and the refusal says so, naming the work folders and the remedy, not "no depth raster was typed"
        # (review of #75: the engineer did type it, for a model the desk did not run)
        for want in (str(outside), str(outside) + "|layer"):
            with self.assertRaises(BrowserIOError) as refused:
                sr.depth_raster(gpkg, want)
            self.assertIn(str(outside.resolve()), str(refused.exception))
            self.assertIn(str(self.work.resolve()), str(refused.exception), "the work folders are named")
            self.assertIn("DAMIT_WORK_ROOTS", str(refused.exception))
            self.assertNotIn("no depth raster was typed", str(refused.exception))
        with self.assertRaises(BrowserIOError) as refused:
            sr.depth_window(gpkg, {"depth": [str(outside)], "bbox": ["-97.36,46.95,-97.35,46.96"], "w": ["10"], "h": ["10"]})
        self.assertIn("DAMIT_WORK_ROOTS", str(refused.exception))
        # a typed path that is no raster file on this machine is named too; nothing typed keeps the plain message
        with self.assertRaises(BrowserIOError) as refused:
            sr.depth_window(gpkg, {"depth": [str(self.work / "gone.tif")], "bbox": ["-97.36,46.95,-97.35,46.96"], "w": ["10"], "h": ["10"]})
        self.assertIn("gone.tif", str(refused.exception))
        self.assertIn("not a raster file", str(refused.exception))
        with self.assertRaises(BrowserIOError) as refused:
            sr.depth_window(gpkg, {"bbox": ["-97.36,46.95,-97.35,46.96"], "w": ["10"], "h": ["10"]})
        self.assertIn("no depth raster was typed", str(refused.exception))
        snap = self.dam_dir / "outputs" / "QA" / "Last_Run_Snapshot.json"
        snap.write_text(json.dumps({"rasters": {"sunny": str(typed)}}), encoding="utf-8")
        self.assertEqual(sr.depth_raster(gpkg), typed.resolve(), "Hazard's snapshot names the run's depth")
        self.assertEqual(sr.depth_raster(gpkg, str(outside)), typed.resolve(), "the plugin's snapshot still serves")
        own = self.dam_dir / "Depth (Max).tif"
        own.write_bytes(b"x")
        self.assertEqual(sr.depth_raster(gpkg, str(typed)), own.resolve())
        with self.assertRaises(BrowserIOError):
            sr.depth_window(gpkg, {"bbox": ["-97.36,46.95,-97.35,46.96"], "w": ["600"], "h": ["10"]})

    def test_api_lists_the_structures(self):
        from damit_desktop import __main__ as app

        handler = mock.Mock()
        sent = {}
        handler._send = lambda code, body, ctype: sent.update(code=code, body=json.loads(body))
        app._Handler._reply(handler, lambda: sr.review_list(sr.structures_gpkg(str(self.gpkg))))
        self.assertEqual(sent["code"], 200)
        self.assertEqual(sent["body"]["rows"][0]["id"], 1)
        app._Handler._reply(handler, lambda: sr.review_list(sr.structures_gpkg("/etc/Habitable_Structures.gpkg")))
        self.assertEqual(sent["code"], 400)


US_COLS = ("rid text, src_fid integer, kind text, type text, class integer, label text, adv_class integer, "
           "depth_ft real, vel_fps real, occtype text, suggested_type text, struct_key text, is_911 integer, "
           "reviewed_habitable integer, habitable_status text, habitable_basis text, occupancy text, vintage text, "
           "needs_review text, geom POINT")
US_ROWS = [
    # unverified with a class hit -> group 1
    ("structures:0", 0, "structure", "residential", 3, "High", -1, 4.0, 3.0, "RES1", "", "fd_id:551", 0, None,
     "unverified", "unreviewed_not_911", "", "", "", gp_point(-97.10, 46.70)),
    # 911 point, flagged: no footprint -> group 2
    ("structures:1", 1, "structure", "residential", 2, "Medium", -1, 1.2, 0.4, "", "", "nguid:abc", 1, None, "yes",
     "911_address", "", "", "address_no_footprint", gp_point(-97.11, 46.71)),
    # unverified, no hit but a flag -> group 1
    ("structures:2", 2, "structure", "mobile_home", -1, "No hit", -1, 0.5, 0.1, "RES2", "mobile_home", "fd_id:553", 0,
     None, "unverified", "unreviewed_not_911", "", "", "occupancy_unrecorded", gp_point(-97.12, 46.72)),
    # reviewed -> group 4
    ("structures:3", 3, "structure", "residential", -1, "No hit", -1, 0.4, 0.1, "RES1", "", "fd_id:554", 0, 0, "no",
     "reviewed_not_habitable", "vacant", "", "", gp_point(-97.13, 46.73)),
    # 911, no flag: not listed; dry: not listed
    ("structures:4", 4, "structure", "residential", 2, "Medium", -1, 2.0, 0.4, "", "", "nguid:def", 1, None, "yes",
     "911_address", "", "", "", gp_point(-97.14, 46.74)),
    ("structures:5", 5, "structure", "residential", -1, "No hit", -1, 0.0, 0.0, "RES1", "", "fd_id:556", 0, None,
     "unverified", "unreviewed_not_911", "", "", "", gp_point(-97.15, 46.75)),
]

FAKE_QGIS_US = r"""#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
args = sys.argv[1:]
Path(os.environ["CALLS"]).open("a").write(" ".join(args) + "\n")
if args[:1] == ["run"] and args[1].endswith(".py"):
    kv = dict(a.split("=", 1) for a in args[args.index("--") + 1:])
    Path(os.environ["SCRIPT_COPY"]).write_text(Path(args[1]).read_text())
    items = json.loads(Path(kv["DECISIONS"]).read_text())
    Path(os.environ["DECISIONS_COPY"]).write_text(json.dumps({"items": items, "reviewer": kv["REVIEWER"],
                                                              "file": kv["REVIEW_FILE"]}))
    print("WRITTEN:\t%d" % sum(1 for i in items if not i.get("clear")))
    print("CLEARED:\t%d" % sum(1 for i in items if i.get("clear")))
    print("SKIPPED:\t")
sys.exit(0)
"""


class UsTests(Base):
    """DamIT profile: damit:classify's damit_hazard_receptors.gpkg and DamIT Hazard's habitable_review.json."""

    def setUp(self):
        super().setUp()
        from fakeproc import write_exe

        self.qgis = write_exe(self.root / "qgis_process_us", FAKE_QGIS_US)
        self.work = self.root / "work"
        self.dam_dir = self.work / "dams" / "IA00001"
        out = self.dam_dir / "classify"
        out.mkdir(parents=True)
        self.gpkg = out / sru.GPKG
        con = sqlite3.connect(self.gpkg)
        con.execute("create table gpkg_contents (table_name text)")
        con.execute("insert into gpkg_contents values ('structures')")
        con.execute(f"create table structures ({US_COLS})")
        con.executemany(f"insert into structures values ({','.join('?' * 20)})", US_ROWS)
        con.commit()
        con.close()
        (out / "damit_hazard_report.json").write_text(json.dumps({"suggested_label": "High"}))
        self.copy = self.root / "decisions_copy.json"
        self.script = self.root / "script_copy.py"
        self.env2 = mock.patch.dict(os.environ, {"QGIS_PROCESS": str(self.qgis), "DAMIT_WORK": str(self.work),
                                                 "DECISIONS_COPY": str(self.copy), "SCRIPT_COPY": str(self.script)})
        self.env2.start()

    def tearDown(self):
        self.env2.stop()
        super().tearDown()

    def test_list_groups_reasons_and_saved_review(self):
        (self.dam_dir / sru.REVIEW_FILE).write_text(json.dumps({"schema": sru.SCHEMA, "reviews": {
            "fd_id:554": {"reviewed_habitable": False, "decided_by": "N", "decided_on": "2026-11-30", "note": "pad gone",
                          "occupancy": "vacant"},
            "fd_id:999": {"reviewed_habitable": True, "decided_by": "Q", "decided_on": "2026-11-01"}}}))
        got = sr.review_list(sr.structures_gpkg(str(self.gpkg)))
        self.assertEqual(got["profile"], "us")
        # unverified with a hit or a flag first (the deeper first), then the flagged 911 point, then the reviewed one
        self.assertEqual([r["id"] for r in got["rows"]], ["fd_id:551", "fd_id:553", "nguid:abc", "fd_id:554"])
        self.assertEqual([r["group"] for r in got["rows"]], [1, 1, 2, 4])
        rows = {r["id"]: r for r in got["rows"]}
        self.assertEqual(rows["fd_id:551"]["reasons"], ["unverified", "hit"])
        self.assertEqual(rows["nguid:abc"]["reasons"], ["address_no_footprint"])
        self.assertEqual(rows["fd_id:553"]["reasons"], ["unverified", "occupancy_unrecorded"])
        self.assertEqual((rows["fd_id:551"]["sources"], rows["nguid:abc"]["sources"]), (["NSI"], ["911"]))
        self.assertEqual(rows["fd_id:554"]["decision"]["occupancy"], "vacant")
        self.assertEqual(rows["fd_id:554"]["decision"]["habitable"], "no")
        self.assertEqual([o["key"] for o in got["orphans"]], ["fd_id:999"])
        self.assertEqual(got["summary"]["nd"], "High")
        self.assertEqual((got["wet"], got["unverified"]), (5, 2))
        self.assertTrue(got["decisionsFile"].endswith(os.path.join("IA00001", "habitable_review.json")))

    def test_decisions_are_checked(self):
        got = sru.clean_decisions([{"id": "fd_id:551", "habitable": "yes", "occupancy": "overnight", "note": " a  b "},
                                   {"id": "fd_id:553", "habitable": "no", "occupancy": "vacant"},
                                   {"id": "fd_id:999", "clear": True}])
        self.assertEqual(got[0], {"id": "fd_id:551", "habitable": True, "occupancy": "overnight", "note": "a b",
                                  "vintage": ""})
        self.assertFalse(got[1]["habitable"])
        self.assertEqual(got[2], {"id": "fd_id:999", "clear": True})
        for bad in ([], [{"id": 1, "habitable": "no"}], [{"id": "k", "habitable": "maybe"}],
                    [{"id": "k", "habitable": "yes", "occupancy": "vacant"}],
                    [{"id": "k", "habitable": "no", "occupancy": "castle"}]):
            with self.assertRaises(BrowserIOError, msg=bad):
                sru.clean_decisions(bad)

    def test_write_hands_the_decisions_to_damit_hazards_sign_off(self):
        got = sru.write_decisions(self.gpkg, sru.clean_decisions([{"id": "fd_id:551", "habitable": "no"}]), "N",
                                  self.log)
        self.assertTrue(got["ok"], self.lines)
        self.assertEqual(got["written"], 1)
        sent = json.loads(self.copy.read_text())
        self.assertEqual(sent["file"], str(self.dam_dir / "habitable_review.json"))
        script = self.script.read_text()
        self.assertIn("from damit_hazard.engine import habitable_review as HR", script)
        self.assertIn("HR.sign_off(", script)
        self.assertNotIn("json.dump(", script)


@unittest.skipUnless(os.environ.get("DAMIT_TEST_REAL_QGIS") == "1" and shutil.which("qgis_process"),
                     "real QGIS with DamSafety Hazard: set DAMIT_TEST_REAL_QGIS=1")
class RealHazardTests(unittest.TestCase):
    """Hazard's own ReviewStore writes the file, and its attach() (what every classify run uses) finds each decision
    on its structure again in another CRS (UTM 14N, as an ND analysis runs)."""

    VERIFY = r'''
import os
from qgis.core import (QgsProcessingAlgorithm, QgsProcessingParameterFile, QgsProcessingOutputString, QgsVectorLayer,
                       QgsCoordinateReferenceSystem, QgsCoordinateTransform, QgsProject, QgsGeometry)
class V(QgsProcessingAlgorithm):
    def name(self): return "v"
    def displayName(self): return "v"
    def createInstance(self): return V()
    def initAlgorithm(self, c=None):
        self.addParameter(QgsProcessingParameterFile("GPKG", "g", extension="gpkg"))
        self.addOutput(QgsProcessingOutputString("MATCHED", "m"))
    def processAlgorithm(self, p, ctx, fb):
        from DamSafety_Hazard import review as RV
        g = self.parameterAsFile(p, "GPKG", ctx)
        lyr = QgsVectorLayer(g, "s", "ogr")
        utm = QgsCoordinateReferenceSystem("EPSG:26914")
        tc = QgsProject.instance().transformContext()
        tr = QgsCoordinateTransform(lyr.crs(), utm, tc)
        recs = []
        for f in lyr.getFeatures():
            geom = QgsGeometry(f.geometry()); geom.transform(tr)
            recs.append({"id": int(f["Struct_ID"]), "geom": geom})
        RV.ReviewStore(RV.review_path(os.path.dirname(os.path.dirname(g)))).attach(recs, utm, tc)
        return {"MATCHED": ";".join("{}={}/{}/{}".format(r["id"], r["review"]["category"], r["review"]["acer_type"],
                                                        r["review"]["persons"]) for r in recs if r.get("review"))}
'''

    def test_hazard_writes_and_classify_matches(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            dam_dir = tmp / "dams" / "ND00199"
            gpkg = make_structures(dam_dir)
            # A full GeoPackage (ogr2ogr from GeoJSON in EPSG:5070) so QGIS opens it like Hazard's own output.
            names = [c.split()[0] for c in COLS.split(", ")]
            feats = [{"type": "Feature", "properties": dict(zip(names, r[:-1])),
                      "geometry": {"type": "MultiPolygon", "coordinates": [[[list(p) for p in _xy(r[-1])]]]}}
                     for r in ROWS]
            src = tmp / "s.geojson"
            src.write_text(json.dumps({"type": "FeatureCollection", "features": feats}), encoding="utf-8")
            gpkg.unlink()
            subprocess.run(["ogr2ogr", "-f", "GPKG", "-a_srs", "EPSG:5070", "-nln", "Habitable_Structures", str(gpkg),
                            str(src)], check=True, capture_output=True)
            with mock.patch.dict(os.environ, {"DAMIT_WORK": str(tmp), "QT_QPA_PLATFORM": "offscreen"}):
                rows = {r["id"]: r for r in sr.review_list(sr.structures_gpkg(str(gpkg)))["rows"]}
                got = sr.write_decisions(gpkg, sr.clean_decisions([
                    {"id": 1, "at": rows[1]["at"], "habitable": "no", "note": "barn"},
                    {"id": 2, "at": rows[2]["at"], "habitable": "yes", "kind": "mobile", "persons": 2},
                    {"id": 4, "at": rows[4]["at"], "habitable": "yes", "kind": "house"},
                    {"id": 99, "at": rows[4]["at"], "habitable": "yes", "kind": "house"},
                ]), "N. Engineer", lambda *_: None)
                self.assertTrue(got["ok"], got)
                self.assertEqual((got["written"], got["skipped"]), (3, ["99"]))
                header = (dam_dir / "outputs" / sr.REVIEW_FILE).read_text(encoding="utf-8-sig").splitlines()[0]
                self.assertEqual(header, "Lon,Lat,X,Y,CRS,Struct_ID,Category,ACER_Type,Persons,Note,Reviewer,Date,Sources,"
                                         "Saved_By")
                listed = sr.review_list(sr.structures_gpkg(str(gpkg)))
                self.assertEqual({r["decision"]["savedBy"] for r in listed["rows"] if r["decision"]}, {"desk"})
                self.assertEqual(listed["orphans"], [], "every saved decision is on a structure")
                # a decision QGIS saved for a structure that is gone: listed, and removed by its place
                path = dam_dir / "outputs" / sr.REVIEW_FILE
                path.write_text(path.read_text(encoding="utf-8-sig") +
                                "-97.3000000,46.9000000,,,EPSG:5070,40,Dwelling,House on foundation,,,Q,2026-11-29,NSI,\n",
                                encoding="utf-8-sig")
                orphan = sr.review_list(sr.structures_gpkg(str(gpkg)))["orphans"]
                self.assertEqual([o["structId"] for o in orphan], ["40"])
                gone = sr.write_decisions(gpkg, sr.clean_decisions([{"id": None, "at": orphan[0]["at"], "clear": True,
                                                                     "orphan": True}]), "N. Engineer", lambda *_: None)
                self.assertEqual(gone["cleared"], 1, gone)
                self.assertNotIn(",40,", path.read_text(encoding="utf-8-sig"))
                script = tmp / "verify.py"
                script.write_text(self.VERIFY, encoding="utf-8")
                out = subprocess.run(["qgis_process", "run", str(script), "--", f"GPKG={gpkg}"], capture_output=True,
                                     text=True, check=True).stdout
            matched = next(ln.split("\t", 1)[1] for ln in out.splitlines() if ln.startswith("MATCHED:"))
            self.assertEqual(set(matched.split(";")), {"1=Not habitable/None/None", "2=Dwelling/Mobile home/2",
                                                       "4=Dwelling/House on foundation/None"})
        finally:
            shutil.rmtree(tmp)



@unittest.skipUnless(os.environ.get("DAMIT_TEST_REAL_QGIS") == "1" and shutil.which("qgis_process"),
                     "real QGIS with DamIT Hazard: set DAMIT_TEST_REAL_QGIS=1")
class RealDamitHazardTests(unittest.TestCase):
    """DamIT Hazard's own habitable_review.sign_off writes habitable_review.json for the desk (cloud check
    2026-11-30: QGIS 3.34, damit_hazard from damit main linked into the default profile)."""

    def test_sign_off_writes_the_review_file(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            gpkg = tmp / "dams" / "IA00001" / "classify" / sru.GPKG
            gpkg.parent.mkdir(parents=True)
            gpkg.write_bytes(b"")
            with mock.patch.dict(os.environ, {"DAMIT_WORK": str(tmp), "QT_QPA_PLATFORM": "offscreen",
                                              "QGIS_PROCESS": shutil.which("qgis_process")}):
                got = sru.write_decisions(gpkg, sru.clean_decisions([
                    {"id": "fd_id:551", "habitable": "yes", "occupancy": "overnight", "note": "lit at night"},
                    {"id": "fd_id:553", "habitable": "no", "occupancy": "vacant"},
                ]), "N. Engineer", lambda *_: None)
                self.assertTrue(got["ok"], got)
                self.assertEqual(got["written"], 2)
                again = sru.write_decisions(gpkg, sru.clean_decisions([{"id": "fd_id:553", "clear": True}]),
                                            "N. Engineer", lambda *_: None)
                self.assertEqual(again["cleared"], 1, again)
            reviews, problem = sru.read_reviews(sru.review_path(gpkg))
            self.assertIsNone(problem)
            self.assertEqual(set(reviews), {"fd_id:551"})
            self.assertEqual((reviews["fd_id:551"]["reviewed_habitable"], reviews["fd_id:551"]["occupancy"],
                              reviews["fd_id:551"]["decided_by"]), (True, "overnight", "N. Engineer"))
            data = json.loads(sru.review_path(gpkg).read_text(encoding="utf-8"))
            self.assertEqual(len(data["history"]), 3, "every change is in DamIT Hazard's history")
        finally:
            shutil.rmtree(tmp)

if __name__ == "__main__":
    unittest.main()
