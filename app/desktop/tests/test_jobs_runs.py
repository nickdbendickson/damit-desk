"""Jobs survive dam switches and reloads; one QGIS job at a time; Re-run from a step; a finished run's folders (open,
import, Open in QGIS); the native Choose... dialog (field test 2026-12-01).

    python3 damit_crest/desktop/tests/test_jobs_runs.py
"""

from __future__ import annotations

import http.client
import json
import os
import sys
import tempfile
import threading
import time
import types
import unittest
from pathlib import Path
from unittest import mock

DESKTOP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(DESKTOP))

import damit_desktop.__main__ as m  # noqa: E402
from damit_desktop import qgis_run, rerun, run_files  # noqa: E402


def wait_done(job_id: str, secs: float = 5.0) -> dict:
    end = time.time() + secs
    while time.time() < end:
        snap = m.job_snapshot(job_id) or {}
        if snap.get("done"):
            return snap
        time.sleep(0.02)
    raise AssertionError(f"job {job_id} did not finish")


class JobRecordTests(unittest.TestCase):
    def setUp(self):
        self.release = threading.Event()

    def tearDown(self):
        self.release.set()
        # let the blocked fakes finish so later tests start with no running job
        for job in m.jobs_list():
            if not job["done"]:
                wait_done(job["id"])

    def blocking(self, *_a, **_kw):
        self.release.wait(5)
        return {"ok": True, "folder": "/w/dams/X", "work": "/w"}

    def test_the_record_carries_kind_and_the_dam_it_started_for(self):
        with mock.patch.object(m, "run_model", side_effect=self.blocking):
            job = m.start_job("model", {"id": "dam-a", "name": "Swan"}, {}, None, dam_id="dam-a")
            listed = {j["id"]: j for j in m.jobs_list()}[job["id"]]
            self.assertEqual((listed["kind"], listed["damId"], listed["damName"], listed["state"]), ("model", "dam-a", "Swan", "running"))
            self.release.set()
            snap = wait_done(job["id"])
        self.assertEqual(snap["damId"], "dam-a")
        self.assertEqual(snap["folder"], "/w/dams/X")
        self.assertEqual({j["id"]: j for j in m.jobs_list()}[job["id"]]["state"], "ok")
        self.assertNotIn("log", m.jobs_list()[0])

    def test_a_second_qgis_job_is_refused_while_one_runs(self):
        with mock.patch.object(m, "run_model", side_effect=self.blocking), \
                mock.patch.object(m, "run_screening", side_effect=self.blocking), \
                mock.patch.object(m.qgis_run, "run_download_dem", side_effect=lambda *a, **k: self.blocking()), \
                mock.patch.object(m, "run_engine_job", side_effect=lambda *a, **k: self.blocking()):
            first = m.start_job("model", {"id": "a", "name": "Swan Buffalo 12"}, {}, None)
            refused = m.start_job("screen", {"id": "b", "name": "Other"}, {}, None)
            self.assertNotIn("id", refused)
            self.assertEqual(refused["error"], "A run is already going for Swan Buffalo 12 (flood model); wait for it or cancel it")
            # Engine install / locate and DEM download may run beside it, but not two of the same kind.
            dem = m.start_job("download_dem", {"id": "b"}, {}, None, options={})
            self.assertIn("id", dem)
            self.assertIn("error", m.start_job("download_dem", {"id": "c"}, {}, None, options={}))
            inst = m.start_job("install_anuga", {}, {}, None, options={})
            self.assertIn("id", inst)
            self.assertIn("Install ANUGA", m.start_job("install_anuga", {}, {}, None, options={})["error"])
            self.assertIn("id", m.start_job("locate_lisflood", {}, {}, None, options={}))
            self.release.set()
            wait_done(first["id"])
            for j in m.jobs_list():
                if not j["done"]:
                    wait_done(j["id"])
            again = m.start_job("screen", {"id": "b"}, {}, None)
            self.assertIn("id", again)
            wait_done(again["id"])

    def test_rerun_from_moves_then_screens(self):
        with tempfile.TemporaryDirectory() as d:
            work = Path(d)
            (work / "2_terrain").mkdir()
            (work / "2_terrain" / "X.tif").write_bytes(b"nodata")
            (work / "1_dams.gpkg").write_bytes(b"keep")
            calls = []

            def screen(*_a, **_kw):
                calls.append((work / "2_terrain").exists())
                return {"ok": True, "folder": str(work / "dams" / "X"), "work": str(work), "chainLog": str(work / "chain_log_1.txt")}

            with mock.patch.object(m, "run_screening", side_effect=screen), \
                    mock.patch.object(m.qgis_run, "work_dir", return_value=work):
                job = m.start_job("rerun_from", {"id": "x"}, {}, str(work), options={"step": "2"})
                snap = wait_done(job["id"])
            self.assertEqual(calls, [False])          # the terrain was moved before the chain ran
            self.assertTrue(snap["ok"], snap["log"])
            self.assertEqual(snap["rerunFrom"], "2")
            self.assertTrue((Path(snap["previous"]) / "2_terrain" / "X.tif").is_file())
            self.assertTrue((work / "1_dams.gpkg").is_file())
            self.assertTrue(snap["chainLog"].endswith("chain_log_1.txt"))


class RerunTests(unittest.TestCase):
    def test_moves_step_and_later_outputs_never_deletes(self):
        with tempfile.TemporaryDirectory() as d:
            work = Path(d)
            for rel in ("1_dams.gpkg", "3_dams_storage.gpkg", "3_dams_storage.gpkg-wal", "4_breach_points.gpkg",
                        "7_simulations.gpkg", "_logs/step_3.running", "_logs/step_1.running"):
                (work / rel).parent.mkdir(parents=True, exist_ok=True)
                (work / rel).write_text(rel)
            (work / "3_stage_storage").mkdir()
            (work / "Dams" / "ND00199").mkdir(parents=True)
            lines = []
            dest, moved = rerun.move_outputs(work, "3", lines.append, now=time.mktime((2026, 12, 1, 18, 5, 9, 0, 0, -1)))
            self.assertEqual(dest, work / "_previous" / "20261201-180509")
            for rel in ("3_dams_storage.gpkg", "3_dams_storage.gpkg-wal", "4_breach_points.gpkg", "7_simulations.gpkg",
                        "_logs/step_3.running"):
                self.assertFalse((work / rel).exists(), rel)
                self.assertEqual((dest / rel).read_text(), rel)
            self.assertTrue((dest / "3_stage_storage").is_dir())
            for rel in ("1_dams.gpkg", "_logs/step_1.running", "Dams/ND00199"):
                self.assertTrue((work / rel).exists(), rel)
            self.assertEqual(len(moved), 6)
            # a second move in the same second gets its own folder
            (work / "4_breach_points.gpkg").write_text("again")
            dest2, _ = rerun.move_outputs(work, "4", lines.append, now=time.mktime((2026, 12, 1, 18, 5, 9, 0, 0, -1)))
            self.assertEqual(dest2.name, "20261201-180509-2")

    def test_unknown_step_and_nothing_to_move(self):
        with self.assertRaises(rerun.RerunError):
            rerun.normalize_step("12")
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(rerun.move_outputs(Path(d), "7b", lambda _l: None), (None, []))
        self.assertEqual(rerun.steps_from("7")[:2], ("7", "7b"))

    def test_each_chain_run_gets_its_own_log_name(self):
        with tempfile.TemporaryDirectory() as d:
            t = time.mktime((2026, 12, 1, 9, 0, 1, 0, 0, -1))
            first = qgis_run.chain_log_path(Path(d), now=t)
            self.assertEqual(first.name, "chain_log_20261201-090001.txt")
            first.write_text("x")
            self.assertEqual(qgis_run.chain_log_path(Path(d), now=t).name, "chain_log_20261201-090001-2.txt")


class RunFilesTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name).resolve() / "DamITDams"
        self.folder = self.root / "dams" / "ND00199"
        (self.folder / "run1").mkdir(parents=True)
        (self.folder / "Depth (Max).tif").write_bytes(b"d")
        (self.folder / "run1" / "Velocity (Max).tif").write_bytes(b"v")
        (self.folder / "dam_line.geojson").write_text("{}")
        (self.folder / "outputs" / "Classification").mkdir(parents=True)
        (self.folder / "outputs" / "Classification" / "hazard.gpkg").write_bytes(b"g")
        self.roots = mock.patch.object(qgis_run, "allowed_work_roots", return_value=[self.root])
        self.roots.start()

    def tearDown(self):
        self.roots.stop()
        self.tmp.cleanup()

    def test_open_only_under_the_work_roots(self):
        opened = []
        self.assertTrue(run_files.open_path(str(self.folder), opener=opened.append)["ok"])
        self.assertEqual(opened, [self.folder])
        with self.assertRaises(run_files.RunFilesError):
            run_files.open_path(self.tmp.name, opener=opened.append)
        with self.assertRaises(run_files.RunFilesError):
            run_files.open_path(str(self.folder / ".." / ".." / ".." / ".."), opener=opened.append)
        self.assertEqual(len(opened), 1)

    def test_run_rasters_and_one_file(self):
        found = run_files.run_rasters(str(self.folder))
        self.assertEqual([f["name"] for f in found["files"]], ["Depth (Max).tif", "Velocity (Max).tif"])
        self.assertEqual(run_files.run_file(str(self.folder / "run1" / "Velocity (Max).tif")).name, "Velocity (Max).tif")
        with self.assertRaises(run_files.RunFilesError):
            run_files.run_file(str(self.folder / "dam_line.geojson"))

    def test_a_raster_listed_by_its_lower_case_name_is_sent(self):
        # audit #77: run_rasters finds the rasters case-insensitively; run_file must accept the same files.
        folder = self.root / "dams" / "ND00200"
        (folder / "run").mkdir(parents=True)
        odd = folder / "run" / "velocity (max).tif"
        odd.write_bytes(b"v")
        found = run_files.run_rasters(str(folder))
        self.assertEqual([f["name"] for f in found["files"]], ["Velocity (Max).tif"])
        self.assertEqual(found["files"][0]["path"], str(odd))
        self.assertEqual(run_files.run_file(found["files"][0]["path"]).name, odd.name)
        with self.assertRaises(run_files.RunFilesError):
            run_files.run_file(str(folder / "run" / "velocity (max).tiff"))

    def test_open_in_qgis_uses_the_suite_launcher_with_a_startup_script(self):
        prefix = Path(self.tmp.name) / "suite"
        prefix.mkdir()
        ext = ".cmd" if os.name == "nt" else ".sh"
        env = {"DAMSUITE_PREFIX": str(prefix)}
        with mock.patch.object(Path, "home", return_value=Path(self.tmp.name) / "nohome"):
            self.assertIsNone(run_files.find_qgis_launcher("us", env))
            with self.assertRaises(run_files.RunFilesError):
                run_files.open_qgis(str(self.folder), "us", spawn=lambda c: None, environ=env)
            (prefix / f"open-damit-qgis{ext}").write_text("rem")
            (prefix / f"open-damsafety-qgis{ext}").write_text("rem")
            self.assertEqual(run_files.find_qgis_launcher("nd", env).name, f"open-damsafety-qgis{ext}")
            spawned = []
            out = run_files.open_qgis(str(self.folder), "us", spawn=spawned.append, environ=env)
        self.assertEqual(Path(out["launcher"]).name, f"open-damit-qgis{ext}")
        cmd = spawned[0] if isinstance(spawned[0], str) else " ".join(spawned[0])
        self.assertIn("--code", cmd)
        self.assertIn("open-damit-qgis", cmd)
        names = [Path(p).name for p in out["layers"]]
        self.assertEqual(names, ["Depth (Max).tif", "Velocity (Max).tif", "hazard.gpkg", "dam_line.geojson"])
        script = Path(out["script"]).read_text(encoding="utf-8")
        self.assertIn("addMapLayer", script)
        compile(script, "open_in_qgis.py", "exec")
        self.assertIn("dam_line.geojson", script)


class FakeWindow:
    def __init__(self, answer):
        self.answer = answer
        self.calls = []

    def create_file_dialog(self, kind, **kw):
        self.calls.append((kind, kw))
        return self.answer


class PickPathTests(unittest.TestCase):
    def test_native_choose_returns_the_path(self):
        fake = types.SimpleNamespace(FileDialog=types.SimpleNamespace(OPEN=10, FOLDER=20, SAVE=30), windows=[])
        with mock.patch.dict(sys.modules, {"webview": fake}):
            api = m.Api()
            api._window = FakeWindow(("C:/dem/a.tif",))
            self.assertEqual(api.pick_path("dem", "Choose the DEM"), {"path": "C:/dem/a.tif"})
            self.assertEqual(api._window.calls[0][0], 10)
            api._window = FakeWindow("C:/work")
            self.assertEqual(api.pick_path("folder", "Folder"), {"path": "C:/work"})
            self.assertEqual(api._window.calls[0][0], 20)
            api._window = FakeWindow(None)
            self.assertEqual(api.pick_path("csv", "CSV"), {"cancelled": True})


class HttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        web = Path(cls.tmp.name) / "web"
        web.mkdir()
        (web / "index.html").write_text("<!doctype html><html><head><title>t</title></head><body></body></html>")
        cls.server = m.serve(web, port=0)
        cls.port = cls.server.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.tmp.cleanup()

    def req(self, method, path, body=None, token=True):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        h = {"Host": f"127.0.0.1:{self.port}"}
        if token:
            h[m.TOKEN_HEADER] = m.API_TOKEN
        if body is not None:
            h["Content-Type"] = "application/json"
        conn.request(method, path, body=json.dumps(body).encode() if body is not None else None, headers=h)
        r = conn.getresponse()
        data = r.read()
        conn.close()
        return r.status, data

    def test_jobs_needs_the_token(self):
        self.assertEqual(self.req("GET", "/api/jobs", token=False)[0], 403)
        status, data = self.req("GET", "/api/jobs")
        self.assertEqual(status, 200)
        self.assertIsInstance(json.loads(data)["jobs"], list)

    def test_busy_is_409_with_the_message(self):
        with mock.patch.object(m, "start_job", return_value={"error": "A run is already going for X (screening); wait for it or cancel it", "busy": True}):
            status, data = self.req("POST", "/api/model", {"dam": {"id": "x"}})
        self.assertEqual(status, 409)
        self.assertIn("already going", json.loads(data)["error"])

    def test_dam_id_and_rerun_step_reach_start_job(self):
        with mock.patch.object(m, "start_job", return_value={"id": "j"}) as sj:
            self.req("POST", "/api/rerun_from", {"dam": {"id": "x"}, "damId": "desk-7", "step": "3"})
        self.assertEqual(sj.call_args.kwargs["dam_id"], "desk-7")
        self.assertEqual(sj.call_args.kwargs["options"], {"step": "3"})
        self.assertEqual(sj.call_args.args[0], "rerun_from")
        self.assertEqual(self.req("POST", "/api/rerun_from", {"dam": {"id": "x"}, "step": "99"})[0], 400)

    def test_open_refuses_outside_the_roots(self):
        with mock.patch.object(qgis_run, "allowed_work_roots", return_value=[Path(self.tmp.name) / "only"]):
            status, data = self.req("POST", "/api/open", {"path": str(Path(self.tmp.name) / "web")})
        self.assertEqual(status, 400)
        self.assertIn("work folders", json.loads(data)["error"])
        self.assertEqual(self.req("POST", "/api/open_qgis", {"damFolder": "x"}, token=False)[0], 403)


if __name__ == "__main__":
    unittest.main()
