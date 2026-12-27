"""A dam added by hand gets its own folders and ids wherever the desktop names a dam (DWR_Plugins #811, 1039eeff).

A record added by hand has no NID ID. Its NID box is blank (samples.ts blankDam), or says "NEW": what an older desk
put there, and what a dam.json with no id still opens as (desk-file.ts recordFromDamJson). "NEW" is a placeholder
every such record shares, never an id: used as one, a second new dam is filed in the first one's folder and
overwrites its results. Every job that names a dam is checked here, in both profiles: the dam folder, dam.json, the
DAMS point layer, damit_dam.json, DAM_ID and only_ids of the screening and the flood model, the design-storm and
river-flood study folders, the DEM and land-cover download folders, and the key a job's run time is kept under.
Fake qgis_process, fake Boann runner, fake downloads; nothing real is started and no GDAL is needed.

    python3 app/desktop/tests/test_new_dam_ids.py
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

DESKTOP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(DESKTOP))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import damit_desktop.__main__ as m  # noqa: E402
import damit_desktop.qgis_run as qr  # noqa: E402
from damit_desktop import jobtimes, storm  # noqa: E402
from damit_desktop.handoff import (  # noqa: E402
    dam_folder_name,
    handoff_ids,
    write_classify_record,
    write_dam_folder,
    write_dam_point,
)
from damit_desktop.profile import profile_scope  # noqa: E402
# The flood model's engine gate (engines.py) finds a fake LISFLOOD-FP and ANUGA, never this computer's own.
from fakeproc import setup_fake_engines as setUpModule, teardown_fake_engines as tearDownModule  # noqa: E402,F401
import test_algorithms as us  # noqa: E402
import test_nd_profile as nd  # noqa: E402
from test_storm import RAIN, boann_tree, storm_rasters  # noqa: E402
from test_study_inputs import TIFF  # noqa: E402

ANALYSIS = {"datum": {"crestNavdFt": 1000.0}, "breach": {"series": []}, "screen": {"level": "Low"}}
PROFILES = ("us", "nd")
#: What the NID box of a dam added by hand can hold: the old placeholder (any case, padded) or nothing.
NO_NID = ("NEW", " new ", "", None)


def new_dam(desk_id, name, height, lon, lat, nid="NEW", **more):
    return {"id": desk_id, "nid": nid, "name": name, "heightFt": height, "storageAcFt": 5000, "lon": lon, "lat": lat,
            "statedDatum": "NAVD88", "method": "froehlich", "failureMode": "piping", **more}


def dam_a(nid="NEW", **more):
    return new_dam("desk-aaaaaa", "Dam A", 12, -97.4, 46.9, nid, **more)


def dam_b(nid="NEW", **more):
    return new_dam("desk-bbbbbb", "Dam B", 45, -101.2, 47.8, nid, **more)


#: <work>/dams/NEW as an earlier Crest left it, holding another dam.
OLD_RECORD = '{"format": "nd_dam_suite/dam_record", "fields": {"name": "Dam A", "lon": -97.4, "lat": 46.9}}'


def old_new_folder(work: Path, record: str | None = OLD_RECORD) -> Path:
    old = Path(work) / "dams" / "NEW"
    old.mkdir(parents=True)
    if record is not None:
        (old / "dam.json").write_text(record, encoding="utf-8")
    return old


def names_old_folder(line: str) -> bool:
    return os.path.join("dams", "NEW") in str(line)


#: The cases the page is held to as well (src/lib/crest/desk-file.test.ts: nid-dams.ts handoffIds and the Report
#: step's dam.json), so the two sides that write a dam.json cannot drift apart.
CASES = json.loads((Path(__file__).resolve().parent / "fixtures" / "handoff_ids.json").read_text(encoding="utf-8"))["cases"]
ID_KEYS = ("dam_id", "nid_id", "is_new", "is_sample")


class SharedListTests(unittest.TestCase):
    def test_the_desktop_answers_the_shared_list_as_the_page_does(self):
        self.assertGreaterEqual(len(CASES), 10)
        for profile in PROFILES:
            for case in CASES:
                with self.subTest(profile=profile, why=case["why"]), profile_scope(profile):
                    ids = handoff_ids(case["dam"])
                    self.assertEqual({k: ids[k] for k in ID_KEYS}, {k: case[k] for k in ID_KEYS})
                    self.assertEqual(dam_folder_name(case["dam"]), case["dam_id"])

    def test_two_new_dams_never_share_an_id_in_the_list(self):
        # the list itself must hold the case this is about: two records with the same placeholder, two ids
        by_nid: dict[str, set[str]] = {}
        for case in CASES:
            by_nid.setdefault(str(case["dam"].get("nid")).strip().upper(), set()).add(case["dam_id"])
        self.assertGreaterEqual(len(by_nid["NEW"] - {"ND00199"}), 2)
        self.assertGreaterEqual(len(by_nid[""]), 2)


class TmpCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.addCleanup(self.tmp.cleanup)
        self.lines: list[str] = []


class FolderTests(TmpCase):
    """The dam folder and the three records in it."""

    def fields(self, folder):
        return json.loads((Path(folder) / "dam.json").read_text(encoding="utf-8"))["fields"]

    def test_two_new_dams_get_their_own_folders_and_ids(self):
        for profile in PROFILES:
            for i, nid in enumerate(NO_NID):
                with self.subTest(profile=profile, nid=nid), profile_scope(profile):
                    work = self.root / profile / str(i)
                    a, _ = write_dam_folder(work, dam_a(nid), ANALYSIS)
                    b, _ = write_dam_folder(work, dam_b(nid), ANALYSIS)
                    self.assertNotEqual(a, b)
                    self.assertEqual((a.name, b.name), ("desk-aaaaaa", "desk-bbbbbb"))
                    self.assertEqual((self.fields(a)["name"], self.fields(b)["name"]), ("Dam A", "Dam B"))
                    self.assertEqual((self.fields(a)["dam_id"], self.fields(b)["dam_id"]), ("desk-aaaaaa", "desk-bbbbbb"))
                    self.assertEqual((self.fields(a)["lon"], self.fields(a)["lat"]), (-97.4, 46.9))
                    self.assertEqual((self.fields(b)["lon"], self.fields(b)["lat"]), (-101.2, 47.8))
                    self.assertIsNone(self.fields(b).get("nid_id"))
                    self.assertEqual(sorted(p.name for p in (work / "dams").iterdir()), ["desk-aaaaaa", "desk-bbbbbb"])
                    for dam, folder in ((dam_a(nid), a), (dam_b(nid), b)):
                        point = json.loads(write_dam_point(folder, dam, ANALYSIS).read_text(encoding="utf-8"))
                        self.assertEqual(point["features"][0]["properties"]["dam_id"], dam["id"])
                        self.assertEqual(point["features"][0]["geometry"]["coordinates"], [dam["lon"], dam["lat"]])
                        flat = json.loads(write_classify_record(folder, dam).read_text(encoding="utf-8"))
                        self.assertEqual((flat["dam_id"], flat["name"]), (dam["id"], dam["name"]))
                        self.assertNotIn("nid_id", flat)

    def test_placeholder_forms_and_a_typed_id(self):
        for profile in PROFILES:
            with self.subTest(profile=profile), profile_scope(profile):
                for nid in NO_NID:
                    ids = handoff_ids({"id": "desk-cccccc", "nid": nid})
                    self.assertEqual((ids["dam_id"], ids["nid_id"]), ("desk-cccccc", None), repr(nid))
                # An NID ID typed in the box is the id. A word that only starts with NEW is not the placeholder; it is
                # not an NID ID either, and the desk never hands a dam off under anything else that was typed there.
                self.assertEqual(handoff_ids({"id": "desk-cccccc", "nid": "ND00199"})["dam_id"], "ND00199")
                self.assertEqual(handoff_ids({"id": "desk-cccccc", "nid": "NEWDALE"})["dam_id"], "desk-cccccc")

    def test_a_folder_already_written_as_new_is_left_alone_and_named(self):
        for profile in PROFILES:
            with self.subTest(profile=profile), profile_scope(profile):
                work = self.root / profile
                old = old_new_folder(work)
                folder, notes = write_dam_folder(work, dam_b(), ANALYSIS)
                self.assertEqual(folder.name, "desk-bbbbbb")
                self.assertEqual((old / "dam.json").read_text(encoding="utf-8"), OLD_RECORD)
                self.assertEqual([p.name for p in old.iterdir()], ["dam.json"])
                said = [n for n in notes if names_old_folder(n)]
                self.assertEqual(len(said), 1, notes)
                self.assertIn("Dam A", said[0])
                self.assertIn(str(folder), said[0])

    def test_an_old_new_folder_with_no_readable_record_is_still_named(self):
        for i, record in enumerate((None, "not json", '{"fields": []}', '{"fields": {"name": ""}}')):
            with self.subTest(record=record):
                work = self.root / str(i)
                old_new_folder(work, record)
                _, notes = write_dam_folder(work, dam_b(" new "), ANALYSIS)
                said = [n for n in notes if names_old_folder(n)]
                self.assertEqual(len(said), 1, notes)
                self.assertNotIn("dam.json is for", said[0])

    def test_a_dam_that_never_used_the_new_folder_says_nothing_about_it(self):
        old_new_folder(self.root)
        for dam in (us.DAM, dam_b(""), dam_b(None), dam_b("ND00199"), dam_b("NEWDALE")):
            _, notes = write_dam_folder(self.root, dam, ANALYSIS)
            self.assertFalse([n for n in notes if names_old_folder(n)], notes)


class StudyJobTests(TmpCase):
    """Design-storm and river-flood studies (storm.py) write in the dam's own folder."""

    def setUp(self):
        super().setUp()
        self.boann = boann_tree(self.root / "boann_home")
        self.dem = self.root / "dem.tif"
        self.dem.write_bytes(TIFF)
        self.work = self.root / "work"
        patch = mock.patch.dict(os.environ, {"DAMIT_BOANN_HOME": str(self.boann), "DAMIT_PYTHON": sys.executable})
        patch.start()
        self.addCleanup(patch.stop)

    @staticmethod
    def runner(mark: str):
        def run(cmd):
            case = json.loads(Path(cmd[2]).read_text(encoding="utf-8"))
            for name in storm_rasters():
                (Path(case["out"]) / name).write_text(mark, encoding="utf-8")
            return 0, ""

        return run

    def run_storm(self, dam):
        opts = {"dem": str(self.dem), "duration": "24-hr", "ari": 100, "cell": 20, "extent": [-97.5, 46.8, -97.3, 47.0]}
        return storm.run_storm({**dam, "rainfall": RAIN}, opts, str(self.work), self.lines.append,
                               runner=self.runner(dam["name"]))

    def run_river(self, dam):
        opts = {"dem": str(self.dem), "peakCfs": 3000, "tpHr": 2, "cell": 20}
        return storm.run_river(dam, opts, str(self.work), self.lines.append, runner=self.runner(dam["name"]))

    def test_two_new_dams_do_not_share_a_study_folder(self):
        for profile in PROFILES:
            for i, nid in enumerate(NO_NID):
                for job, sub in ((self.run_storm, "storm"), (self.run_river, "river")):
                    with self.subTest(profile=profile, nid=nid, study=sub), profile_scope(profile):
                        self.work = self.root / profile / str(i)
                        a, b = job(dam_a(nid)), job(dam_b(nid))
                        self.assertTrue(a["ok"] and b["ok"], self.lines)
                        for result, dam in ((a, dam_a()), (b, dam_b())):
                            out = Path(result["folder"])
                            self.assertEqual((out.parent.parent.name, out.parent.name, out.name), ("dams", dam["id"], sub))
                            # the first dam's flood is still its own after the second dam ran
                            self.assertEqual(Path(result["depthRaster"]).read_text(encoding="utf-8"), dam["name"])
                            self.assertEqual(Path(result["depthRaster"]).parent, out)
                        self.assertFalse((self.work / "dams" / "NEW").exists())

    def test_a_study_goes_in_the_folder_the_hand_off_writes(self):
        # One folder a dam: dams/<id> is the same <id> whichever job writes there, for every kind of record.
        cases = (
            ("us", dam_a("ND00199"), "ND00199"),
            ("nd", dam_a("ND00199"), "ND00199"),
            ("nd", dam_a("DWR-16431"), "DWR-16431"),   # a DWR structure is a dam id in the North Dakota profile only
            ("us", dam_a("DWR-16431"), "desk-aaaaaa"),
            ("us", dam_a("SAMPLE-4031"), "desk-aaaaaa"),
            ("us", dam_a("Dugan Dam"), "desk-aaaaaa"),
            ("us", dam_a("", nidId="ND00199"), "ND00199"),
        )
        for i, (profile, dam, want) in enumerate(cases):
            with self.subTest(profile=profile, nid=dam["nid"]), profile_scope(profile):
                self.work = self.root / str(i)
                folder, _ = write_dam_folder(self.work, dam, ANALYSIS)
                self.assertEqual(folder.name, want)
                for job in (self.run_storm, self.run_river):
                    result = job(dam)
                    self.assertTrue(result["ok"], self.lines)
                    self.assertEqual(Path(result["folder"]).parent, folder.resolve())

    def test_an_old_new_folder_is_left_alone_and_the_log_names_it(self):
        old = old_new_folder(self.work)
        for sub in ("storm", "river"):
            (old / sub).mkdir()
            (old / sub / "Depth (Max).tif").write_text("Dam A", encoding="utf-8")
        for job, sub in ((self.run_storm, "storm"), (self.run_river, "river")):
            self.lines.clear()
            result = job(dam_b())
            self.assertTrue(result["ok"], self.lines)
            self.assertEqual(Path(result["folder"]).parent.name, "desk-bbbbbb")
            self.assertEqual([p.name for p in (old / sub).iterdir()], ["Depth (Max).tif"])
            self.assertEqual((old / sub / "Depth (Max).tif").read_text(encoding="utf-8"), "Dam A")
            said = [ln for ln in self.lines if names_old_folder(ln)]
            self.assertEqual(len(said), 1, self.lines)
            self.assertIn("Dam A", said[0])
            self.assertIn("desk-bbbbbb", said[0])
            # a dam whose box never said NEW was never in that folder: nothing is said
            self.lines.clear()
            job(dam_b(""))
            self.assertFalse([ln for ln in self.lines if names_old_folder(ln)], self.lines)


class DownloadTests(TmpCase):
    """Download DEM and Download land cover keep each dam's files in its own folder."""

    AREA = {"point": (-97.4, 46.9), "extent": (0.0, 0.0, 3000.0, 3000.0), "bufferMi": 1.0, "bearing": None,
            "how": "1 mi around the dam"}

    def setUp(self):
        super().setUp()
        self.work = self.root / "work"
        self.calls: list[list[str]] = []

    def download_dem(self, dam, cell=10, profile="us", plugin_code=1):
        def fake_3dep(extent, cell, out_tif, log, **kw):
            out_tif.parent.mkdir(parents=True, exist_ok=True)
            out_tif.write_text(dam["name"], encoding="utf-8")
            return {"ok": True, "dem": str(out_tif), "cell": cell, "units": "meters"}

        def fake_run(cmd, log, timeout=None, cancel=None, **kw):
            self.calls.append([str(c) for c in cmd])
            return plugin_code, "it did not work\n"

        with profile_scope(profile), \
                mock.patch.object(qr, "dem_area", return_value=dict(self.AREA)), \
                mock.patch.object(qr, "find_qgis_process", return_value="qgis_process"), \
                mock.patch.object(qr, "algorithm_available", return_value=True), \
                mock.patch.object(qr, "_args", side_effect=lambda exe, alg, values, log: [
                    f"--{k}={v}" for k, v in values.items() if v not in (None, "")]), \
                mock.patch.object(qr, "_run_logged", side_effect=fake_run), \
                mock.patch("damit_desktop.dem_fetch.download_3dep", side_effect=fake_3dep), \
                mock.patch("damit_desktop.dem_fetch.dem_check", return_value={}), \
                mock.patch("damit_desktop.dem_fetch.lonlat_of_5070", return_value=[-97.5, 46.8, -97.3, 47.0]):
            return qr.run_download_dem(dam, {"cell": cell}, str(self.work), self.lines.append)

    def arg(self, name: str) -> str:
        return next(a.split("=", 1)[1] for a in self.calls[-1] if a.startswith(f"--{name}="))

    def test_two_new_dams_keep_their_own_dem(self):
        for profile in PROFILES:
            for i, nid in enumerate(NO_NID):
                with self.subTest(profile=profile, nid=nid):
                    self.work = self.root / profile / str(i)
                    a = self.download_dem(dam_a(nid), profile=profile)
                    b = self.download_dem(dam_b(nid), profile=profile)
                    self.assertTrue(a["ok"] and b["ok"], self.lines)
                    for result, dam in ((a, dam_a()), (b, dam_b())):
                        dem = Path(result["dem"])
                        self.assertEqual((dem.parent.parent.name, dem.parent.name), ("dem", dam["id"]))
                        self.assertTrue(dem.name.startswith(dam["id"] + "_"), dem.name)
                        # the same area and grid for both dams: the first dam's file is still its own
                        self.assertEqual(dem.read_text(encoding="utf-8"), dam["name"])
                    self.assertFalse((self.work / "dem" / "NEW").exists())

    def test_downloaddem_gets_each_new_dams_own_id_and_folder(self):
        # North Dakota profile: nddam:downloaddem is asked first, with the dam's id, an OUT folder under it and, for
        # the 1 m lidar tiles, the dam folder.
        old = old_new_folder(self.work)
        for nid in ("NEW", ""):
            for dam in (dam_a(nid), dam_b(nid)):
                with self.subTest(nid=nid, dam=dam["name"]):
                    with profile_scope("nd"):
                        folder, _ = write_dam_folder(self.work, dam, ANALYSIS)
                    self.download_dem(dam, cell=10, profile="nd")
                    self.assertEqual(self.calls[-1][2], "nddam:downloaddem")
                    self.assertEqual(self.arg("DAM_ID"), dam["id"])
                    self.assertEqual(Path(self.arg("OUT")).parent, (self.work / "dem" / dam["id"]).resolve())
                    self.download_dem(dam, cell=1, profile="nd")
                    self.assertEqual(self.arg("DAM_ID"), dam["id"])
                    self.assertEqual(Path(self.arg("DAM_FOLDER")), folder.resolve())
        self.assertEqual([p.name for p in old.iterdir()], ["dam.json"])
        self.assertFalse((self.work / "dem" / "NEW").exists())

    def test_two_new_dams_keep_their_own_land_cover(self):
        box = {"extent": [-97.45, 46.85, -97.35, 46.95]}
        for profile in PROFILES:
            for i, nid in enumerate(NO_NID):
                with self.subTest(profile=profile, nid=nid), profile_scope(profile):
                    work = self.root / profile / str(i)
                    got = [qr.run_download_landcover(dam, box, str(work), self.lines.append, fetch_bytes=lambda url: TIFF,
                                                     sleep=lambda s: None) for dam in (dam_a(nid), dam_b(nid))]
                    for result, dam in zip(got, (dam_a(), dam_b())):
                        self.assertTrue(result["ok"], self.lines)
                        tif = Path(result["landcover"])
                        self.assertEqual((tif.parent.parent.name, tif.parent.name), ("landcover", dam["id"]))
                        self.assertTrue(tif.name.startswith(dam["id"] + "_nlcd2021_"), tif.name)
                    self.assertFalse((work / "landcover" / "NEW").exists())

    def test_downloads_go_under_the_hand_off_id(self):
        for profile, dam, want in (("us", dam_a("ND00199"), "ND00199"), ("nd", dam_a("DWR-16431"), "DWR-16431"),
                                   ("us", dam_a("DWR-16431"), "desk-aaaaaa"), ("us", dam_a("SAMPLE-4031"), "desk-aaaaaa")):
            with self.subTest(profile=profile, nid=dam["nid"]):
                self.work = self.root / profile / dam["nid"]
                self.assertEqual(Path(self.download_dem(dam, profile=profile, plugin_code=1)["dem"]).parent.name, want)
                with profile_scope(profile):
                    lc = qr.run_download_landcover(dam, {"bufferMi": 2}, str(self.work), self.lines.append,
                                                   fetch_bytes=lambda url: TIFF, sleep=lambda s: None)
                self.assertEqual(Path(lc["landcover"]).parent.name, want)


class UsRunTests(us.Base):
    """The DamIT plugins: a new dam goes out under its own id (the New dam box is what lets it go at all)."""

    def run_ids(self, alg: str) -> set[str]:
        runs = [ln for ln in self.calls_text().splitlines() if ln.startswith("run ") and alg in ln]
        return {arg for run in runs for arg in run.split() if arg.startswith("--DAM_ID=")}

    def test_flood_model_sends_each_new_dams_own_id(self):
        work = self.work_with_dem()
        for nid in ("NEW", ""):
            for dam in (dam_a(nid, isNew=True), dam_b(nid, isNew=True)):
                with self.subTest(nid=nid, dam=dam["name"]):
                    self.calls.unlink(missing_ok=True)
                    result = qr.run_model(dam, ANALYSIS, str(work), self.log)
                    self.assertTrue(result["ok"], self.lines)
                    self.assertEqual(Path(result["folder"]).name, dam["id"])
                    self.assertEqual(self.run_ids(":rundam"), {f"--DAM_ID={dam['id']}"})

    def test_screening_names_each_new_dam_by_its_own_id(self):
        work = self.root / "work"
        for nid in ("NEW", ""):
            for dam in (dam_a(nid, isNew=True), dam_b(nid, isNew=True)):
                with self.subTest(nid=nid, dam=dam["name"]):
                    result = qr.run_screening(dam, ANALYSIS, str(work), self.log)
                    self.assertTrue(result["ok"], self.lines)
                    self.assertEqual(Path(result["folder"]).name, dam["id"])
                    settings = json.loads((work / "damit_settings.json").read_text(encoding="utf-8"))
                    self.assertEqual((settings["only_ids"], settings["dam_ids"]), (dam["id"], [dam["id"]]))
                    point = json.loads((Path(result["folder"]) / "dam_point.geojson").read_text(encoding="utf-8"))
                    self.assertEqual(point["features"][0]["properties"]["dam_id"], dam["id"])
        self.assertEqual(sorted(p.name for p in (work / "dams").iterdir()), ["desk-aaaaaa", "desk-bbbbbb"])


class NdRunTests(nd.Base):
    """The DWR DamSafety plugins (North Dakota profile): nothing is refused, so every new dam must have its own id."""

    def test_flood_model_sends_each_new_dams_own_id(self):
        dem = self.root / "dem.tif"
        dem.write_bytes(b"x")
        for nid in ("NEW", ""):
            for dam in (dam_a(nid), dam_b(nid)):
                with self.subTest(nid=nid, dam=dam["name"]), profile_scope("nd"):
                    result = qr.run_model({**dam, "demPath": str(dem)}, ANALYSIS, str(self.root / "work"), self.log)
                    self.assertTrue(result["ok"], self.lines)
                    self.assertEqual(Path(result["folder"]).name, dam["id"])
                    run = self.runs()[-1]
                    self.assertTrue(run.startswith("run ndbreach:rundam "), run)
                    self.assertIn(f"--DAM_ID={dam['id']} ", run + " ")

    def test_screening_filters_on_each_new_dams_own_id(self):
        work = self.root / "work"
        for nid in ("NEW", ""):
            for dam in (dam_a(nid), dam_b(nid)):
                with self.subTest(nid=nid, dam=dam["name"]), profile_scope("nd"):
                    result = qr.run_screening(dam, ANALYSIS, str(work), self.log)
                    self.assertEqual(Path(result["folder"]).name, dam["id"])
                    chain = self.runs()[-1]
                    self.assertTrue(chain.startswith("run nddam:runchain "), chain)
                    self.assertIn(f"--DAM_ID={dam['id']} ", chain + " ")
                    settings = json.loads((work / "damit_settings.json").read_text(encoding="utf-8"))
                    self.assertEqual(settings["only_ids"], dam["id"])

    def test_screening_leaves_an_old_new_folder_alone_and_the_log_names_it(self):
        work = self.root / "work"
        old = old_new_folder(work)
        with profile_scope("nd"):
            result = qr.run_screening(dam_b(), ANALYSIS, str(work), self.log)
        self.assertEqual(Path(result["folder"]).name, "desk-bbbbbb")
        self.assertEqual((old / "dam.json").read_text(encoding="utf-8"), OLD_RECORD)
        self.assertEqual([p.name for p in old.iterdir()], ["dam.json"])
        said = [ln for ln in self.lines if names_old_folder(ln)]
        self.assertEqual(len(said), 1, self.lines)
        self.assertIn("Dam A", said[0])


class RunTimeKeyTests(unittest.TestCase):
    """The run-time estimate is "this dam's last run" only for this dam (jobtimes.py)."""

    def test_the_key_is_never_the_placeholder(self):
        for nid in NO_NID:
            self.assertEqual(jobtimes.dam_key({"id": "desk-cccccc", "nid": nid}), "desk-cccccc", repr(nid))
        # whatever else is in the NID box stays the key, as the page sends it (run-jobs.ts runTimeKey)
        self.assertEqual(jobtimes.dam_key({"id": "desk-cccccc", "nid": "ND00199"}), "ND00199")
        self.assertEqual(jobtimes.dam_key({"id": "desk-cccccc", "nid": " ND00199 "}), "ND00199")
        self.assertEqual(jobtimes.dam_key({"id": "desk-cccccc", "nid": "NEWDALE"}), "NEWDALE")
        # a box that holds only spaces is blank to the eye, and blank to the key
        for blank in (" ", "   ", "\t"):
            self.assertEqual(jobtimes.dam_key({"id": "desk-cccccc", "nid": blank}), "desk-cccccc", repr(blank))
        self.assertEqual(jobtimes.dam_key({"nid": "NEW"}), "")
        self.assertEqual(jobtimes.dam_key(None), "")

    def test_the_key_takes_off_the_same_blanks_as_the_page(self):
        # The page asks for the estimate under run-jobs.ts runTimeKey and the server keeps the run under dam_key.
        # JS trim() and Python str.strip() are not the same set: a byte order mark (U+FEFF) is blank to JS only,
        # U+001C to U+001F and U+0085 to Python only. The same boxes and keys are in src/lib/crest/job-errors.test.ts.
        boxes = [
            ("\ufeff", "desk-aaaaaa"),
            ("\ufeffND00199", "ND00199"),
            (" \ufeff ND00199\ufeff ", "ND00199"),
            ("\u0085", "desk-aaaaaa"),
            ("\u001c", "desk-aaaaaa"),
            ("ND00199\u001f", "ND00199"),
            ("\u001d\u001eND00199\u0085 ", "ND00199"),
            ("\u00a0ND00199\u2003", "ND00199"),
            ("\ufeffnew\u0085", "desk-aaaaaa"),
            ("ND\u001f00199", "ND\u001f00199"),
        ]
        for nid, key in boxes:
            self.assertEqual(jobtimes.dam_key({"id": "desk-aaaaaa", "nid": nid}), key, repr(nid))
        self.assertEqual(jobtimes.dam_key({"id": "desk-aaaaaa", "nid": 199}), "199")
        self.assertEqual(jobtimes.dam_key({"id": "desk-aaaaaa", "nid": 0}), "desk-aaaaaa")

    def test_a_second_new_dams_estimate_is_not_the_first_dams_run(self):
        def wait_rows(path: Path, count: int) -> list[dict]:
            # Read under the lock record() writes with: on Windows a file that is open here cannot be replaced there,
            # and the finished job's row would be lost.
            for _ in range(250):
                with jobtimes._lock:
                    rows = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else []
                if len(rows) >= count:
                    return rows
                time.sleep(0.02)
            self.fail(f"{path} did not get {count} row(s)")

        def slow_ok(*_args, **_kw):
            # A job is timed only when it took some time, and the row counts only when that time, rounded to 0.1 s,
            # is above 0 (jobtimes.record, jobtimes.estimate). 0.2 s still rounds to 0.2 on a clock that ticks every
            # 15.6 ms (time.time() on Windows before Python 3.13); 0.05 s could be measured as 0.047 and saved as 0.
            time.sleep(0.2)
            return {"ok": True}

        with tempfile.TemporaryDirectory() as d:
            times = Path(d) / "job_times.json"
            with mock.patch.object(m, "SETTINGS_FILE", Path(d) / "settings.json"), \
                    mock.patch.object(m, "run_model", side_effect=slow_ok):
                m.start_job("model", dam_a(), {}, None, model="lisflood")
                wait_rows(times, 1)
                second = m.start_job("model", dam_b(), {}, None, model="lisflood")
                basis = m.job_snapshot(second["id"])["estimate"]["basis"]
                rows = wait_rows(times, 2)
                again = m.start_job("model", dam_a(), {}, None, model="lisflood")
                basis_again = m.job_snapshot(again["id"])["estimate"]["basis"]
                wait_rows(times, 3)
        self.assertEqual([r["dam"] for r in rows], ["desk-aaaaaa", "desk-bbbbbb"])
        self.assertIn("other dams", basis)
        self.assertNotIn("this dam", basis)
        self.assertIn("this dam's last run", basis_again)


if __name__ == "__main__":
    unittest.main()
