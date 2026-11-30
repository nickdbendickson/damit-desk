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
from pathlib import Path
from unittest import mock

DESKTOP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(DESKTOP))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from damit_desktop import structure_review as sr  # noqa: E402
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
                self.assertEqual(header, "Lon,Lat,X,Y,CRS,Struct_ID,Category,ACER_Type,Persons,Note,Reviewer,Date,Sources")
                script = tmp / "verify.py"
                script.write_text(self.VERIFY, encoding="utf-8")
                out = subprocess.run(["qgis_process", "run", str(script), "--", f"GPKG={gpkg}"], capture_output=True,
                                     text=True, check=True).stdout
            matched = next(ln.split("\t", 1)[1] for ln in out.splitlines() if ln.startswith("MATCHED:"))
            self.assertEqual(set(matched.split(";")), {"1=Not habitable/None/None", "2=Dwelling/Mobile home/2",
                                                       "4=Dwelling/House on foundation/None"})
        finally:
            shutil.rmtree(tmp)


if __name__ == "__main__":
    unittest.main()
