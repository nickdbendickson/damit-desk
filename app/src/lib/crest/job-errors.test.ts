// Errors that say what to do (job-errors.ts; field test 2026-12-01) and the run panel's jobs across dam switches and
// reloads (run-jobs.ts): the log → cause / fix mapping, the job list, reattach, and per-dam raster paths.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { explainFailure, firstErrorLine } from "./job-errors.ts";
import { damFolderName, insideDamFolder, parseJobs, reattachJob, staleRasterPaths } from "./run-jobs.ts";
import { DEFAULT_RUN_FIELDS } from "./run-setup.ts";

describe("explainFailure", () => {
  const cases: [string, string, string | RegExp][] = [
    ["ERROR: LISFLOOD-FP not found (set NDBREACH_LISFLOOD)", "install_lisflood", /LISFLOOD-FP is not installed/],
    ["ERROR: ANUGA not found: no python with anuga", "install_anuga", /ANUGA is not installed/],
    ["Read from the DEM: the DEM elevation units are not tagged", "units", /elevation units/],
    ["ERROR: Give the dam point (DAM_POINT) or a dam line", "pick_on_map", /pick it on the map/],
    ["3DEP request failed: HTTP Error 502: Bad Gateway", "retry_dem", "USGS 3DEP is not answering (502); Retry, or Download DEM… / choose a local DEM."],
    ["urlopen error: 3DEP tile 4 timed out", "retry_dem", /USGS 3DEP is not answering/],
    ["Step 3 (Stage-storage) cannot run: Stage-storage curve folder (from tool 3) is empty", "terrain", "No terrain at the dam (step 2/3 failed): check the DEM (Terrain row)."],
    ["ValueError: water mask does not overlap valid DEM cells", "terrain", /No terrain at the dam/],
    ["ERROR: DWR-2801 is not an NID ID", "pick_nid", /pick the dam from the NID/],
    ["URLError: <urlopen error [Errno 8] nodename nor servname provided, or not known>", "internet", "No internet connection to the data service."],
    ["socket.gaierror: [Errno 11001] getaddrinfo failed", "internet", /No internet/],
  ];
  for (const [log, fixId, cause] of cases) {
    it(`${fixId}: ${log.slice(0, 40)}`, () => {
      const f = explainFailure(`Starting…\n${log}\nThe job stopped.`);
      assert.ok(f);
      assert.equal(f.fixId, fixId);
      if (typeof cause === "string") assert.equal(f.cause, cause);
      else assert.match(f.cause, cause);
    });
  }

  it("terrain failures offer a re-run from step 2", () => {
    assert.equal(explainFailure("water mask does not overlap valid DEM cells")?.rerunStep, "2");
  });

  it("a chain that stopped at step 7 shows sim_status / sim_notes and re-runs from 7", () => {
    const log = [
      ">>> Step 7 - 2D screening simulation",
      "    sim_status: FAILED",
      "    sim_notes: solver diverged at t=1.2 h",
      "QgsProcessingException: the chain did not finish: Ran step(s) 2, 3, 4, 5, 6, but step 7 failed for 1 dam. See sim_status / sim_notes in step 7's layer.",
    ].join("\n");
    const f = explainFailure(log)!;
    assert.equal(f.rerunStep, "7");
    assert.match(f.detail, /sim_status: FAILED · sim_notes: solver diverged/);
    assert.match(f.firstError, /chain did not finish/);
  });

  it("another step that did not finish re-runs from that step", () => {
    const f = explainFailure("Step 4 (Breach points and flow direction) did not finish: no outlet")!;
    assert.equal(f.rerunStep, "4");
    assert.equal(f.cause, "Screening step 4 did not finish.");
  });

  it("an unknown error still shows its first ERROR line; FAIL_ON_ERROR is not one", () => {
    const f = explainFailure("qgis_process run x --FAIL_ON_ERROR=true\nsomething\nERROR: the frobnicator broke\nERROR: second")!;
    assert.equal(f.cause, "");
    assert.equal(f.fixId, "none");
    assert.equal(f.firstError, "ERROR: the frobnicator broke");
    assert.equal(explainFailure("all fine\n--FAIL_ON_ERROR=true"), null);
    assert.equal(firstErrorLine("x\n  Traceback (most recent call last):\n"), "Traceback (most recent call last):");
  });

  it("a slow qgis_process help is not a 3DEP outage", () => {
    assert.notEqual(explainFailure("qgis_process help timed out after 600 s")?.fixId, "retry_dem");
  });

  it("a screening preflight that stops on Boann or on missing data layers says so (e2e 2026-12-01)", () => {
    const preflight = [
      "OK   Work folder: C:\\ds\\work\\e2e\\work",
      "FAIL Flood engine: Boann (GPU engine): no Metal GPU (not macOS), no CPU build shipped for this computer and no C++ compiler",
      "FAIL ND DWR dams: no layer chosen (and none in the suite folder or the offline pack)",
      "FAIL Water bodies: NHD waterbodies are not in the suite folder or the offline pack",
      "WARN Roads: no layer chosen (and none in the suite folder or the offline pack)",
      "Preflight did not pass. nddam:runchain was not started.",
    ].join("\n");
    assert.match(explainFailure(preflight)!.cause, /^Boann cannot run on this computer/);
    const data = explainFailure(preflight.replace(/^FAIL Flood engine.*\n/m, ""))!;
    assert.equal(data.cause.split(":")[0], "The screening's data layers are not on this computer (ND DWR dams, Water bodies)");
    assert.match(data.cause, /offline pack/);
  });
});

describe("run jobs", () => {
  const raw = {
    jobs: [
      { id: "a", kind: "model", damId: "d1", damName: "Swan", startedAt: 100, state: "running", step: "Step 7" },
      { id: "b", kind: "install_anuga", damId: "", damName: "", startedAt: 200, state: "running", step: "" },
      { id: "c", kind: "screen", damId: "d2", damName: "B", startedAt: 300, state: "failed", step: "" },
      { id: "d", kind: "bogus", state: "running" },
      "junk",
    ],
  };

  it("parses the job list and drops unknown kinds", () => {
    const jobs = parseJobs(raw);
    assert.deepEqual(jobs.map((j) => j.id), ["a", "b", "c"]);
    assert.equal(jobs[0].damId, "d1");
    assert.deepEqual(parseJobs(null), []);
  });

  it("reattaches to the running dam job before a running engine install", () => {
    assert.equal(reattachJob(parseJobs(raw))?.id, "a");
    assert.equal(reattachJob(parseJobs({ jobs: [raw.jobs[1]] }))?.id, "b");
    assert.equal(reattachJob(parseJobs({ jobs: [raw.jobs[2]] })), null);
    assert.equal(reattachJob(parseJobs({ jobs: [{ id: "x", kind: "download_dem", state: "running" }] })), null);
  });
});

describe("per-dam raster paths", () => {
  it("keeps paths inside the dam's own folder and clears the rest", () => {
    const fields = {
      ...DEFAULT_RUN_FIELDS,
      depth: "C:\\Users\\n\\DamITDams\\dams\\ND00199\\Depth (Max).tif",
      velocity: "/home/n/DamITDams/dams/ND00200/Velocity (Max).tif",
      wse: "D:/models/wse.tif",
      arrival: "",
    };
    assert.deepEqual(staleRasterPaths(fields, ["ND00199", "dam-17"]), { velocity: "", wse: "" });
    assert.deepEqual(staleRasterPaths(fields, ["ND00200"]), { depth: "", wse: "" });
  });

  it("names the folder as the server does and matches case-insensitively", () => {
    assert.equal(damFolderName("DWR-2801/x"), "DWR-2801_x");
    assert.ok(insideDamFolder("c:/w/DAMS/dwr-2801_x/run/a.tif", ["DWR-2801/x"]));
    assert.ok(!insideDamFolder("c:/w/dams/ND00199", ["ND00199"]));
  });
});

describe("a dam added by hand: the NEW in its NID box is not its folder or its key", () => {
  // DWR_Plugins #811: an older desk put "NEW" in the NID box of every dam added by hand, so <work>/dams/NEW held
  // whichever of them ran last. The desk server files each one under its own id now (handoff.py dam_folder_name).
  it("a path in <work>/dams/NEW is from another dam, for a dam whose NID box says NEW", async () => {
    const { damFolderKeys, foreignRasters } = await import("./run-jobs.ts");
    assert.deepEqual(damFolderKeys({ id: "desk-aaaaaa", nid: "NEW" }), ["desk-aaaaaa"]);
    assert.deepEqual(damFolderKeys({ id: "desk-aaaaaa", nid: " new " }), ["desk-aaaaaa"]);
    assert.deepEqual(damFolderKeys({ id: "desk-aaaaaa", nid: "" }), ["desk-aaaaaa"]);
    assert.deepEqual(damFolderKeys({ id: "nid-nd00199-1", nid: "ND00199", nidId: "ND00199" }), ["nid-nd00199-1", "ND00199"]);
    assert.deepEqual(damFolderKeys({ id: "desk-aaaaaa", nid: "", nidId: "ND00199" }), ["desk-aaaaaa", "ND00199"]);
    assert.deepEqual(damFolderKeys({ id: "desk-aaaaaa", nid: "DWR-16431" }), ["desk-aaaaaa", "DWR-16431"]);
    const fields = {
      ...DEFAULT_RUN_FIELDS,
      depth: "C:\\w\\dams\\NEW\\storm\\Depth (Max).tif",
      velocity: "C:\\w\\dams\\desk-aaaaaa\\storm\\Velocity (Max).tif",
    };
    const found = foreignRasters(fields, damFolderKeys({ id: "desk-aaaaaa", nid: "NEW" }));
    assert.deepEqual(found.map((f) => [f.key, f.folder]), [["depth", "NEW"]]);
    assert.deepEqual(foreignRasters(fields, damFolderKeys({ id: "desk-bbbbbb", nid: "NEW" })).map((f) => f.key), ["depth", "velocity"]);
  });

  it("the run-time estimate of a dam is not kept under NEW", async () => {
    const { runTimeKey } = await import("./run-jobs.ts");
    // A box that holds only spaces is blank to the eye, and blank to the key.
    for (const nid of ["NEW", " new ", "", " ", "   "]) assert.equal(runTimeKey({ id: "desk-aaaaaa", nid }), "desk-aaaaaa", JSON.stringify(nid));
    assert.notEqual(runTimeKey({ id: "desk-aaaaaa", nid: "NEW" }), runTimeKey({ id: "desk-bbbbbb", nid: "NEW" }));
    assert.notEqual(runTimeKey({ id: "desk-aaaaaa", nid: "  " }), runTimeKey({ id: "desk-bbbbbb", nid: "  " }));
    // whatever else is in the NID box stays the key, as the desk server keeps it (jobtimes.py dam_key)
    assert.equal(runTimeKey({ id: "desk-aaaaaa", nid: "ND00199" }), "ND00199");
    assert.equal(runTimeKey({ id: "desk-aaaaaa", nid: " ND00199 " }), "ND00199");
    assert.equal(runTimeKey({ id: "desk-aaaaaa", nid: "NEWDALE" }), "NEWDALE");
    // The page and the desk server take the same blanks off the box, or the page asks for the estimate under one
    // key and the server keeps the run under another. JS trim() and Python str.strip() are not the same set: a byte
    // order mark (U+FEFF, as a paste from a file can bring) is blank to JS only, U+001C to U+001F and U+0085 to
    // Python only. The same boxes and keys are in desktop/tests/test_new_dam_ids.py (RunTimeKeyTests).
    const BOXES: [string, string][] = [
      ["\ufeff", "desk-aaaaaa"],
      ["\ufeffND00199", "ND00199"],
      [" \ufeff ND00199\ufeff ", "ND00199"],
      ["\u0085", "desk-aaaaaa"],
      ["\u001c", "desk-aaaaaa"],
      ["ND00199\u001f", "ND00199"],
      ["\u001d\u001eND00199\u0085 ", "ND00199"],
      ["\u00a0ND00199\u2003", "ND00199"],
      ["\ufeffnew\u0085", "desk-aaaaaa"],
      ["ND\u001f00199", "ND\u001f00199"],
    ];
    for (const [nid, key] of BOXES) assert.equal(runTimeKey({ id: "desk-aaaaaa", nid }), key, JSON.stringify(nid));
    // A box that is not text cannot come in from a desk file (desk-file.ts shortText); one that did must not stop
    // the estimate line with an error.
    assert.equal(runTimeKey({ id: "desk-aaaaaa", nid: 199 as unknown as string }), "199");
    assert.equal(runTimeKey({ id: "desk-aaaaaa", nid: 0 as unknown as string }), "desk-aaaaaa");
  });

  it("the desk asks for the estimate, and for another dam's rasters, by those keys", () => {
    // Both rules above are only as good as their call sites: with `dam.nid || dam.id` back in either estimate line,
    // or the record's id alone as its folder, every test of the rules still passed.
    const src = (f: string) => readFileSync(new URL(`../../components/crest/${f}`, import.meta.url), "utf8");
    for (const f of ["desk.tsx", "NewStudy.tsx"]) {
      const s = src(f);
      assert.match(s, /damKey=\{runTimeKey\(dam\)\}/, f);
      assert.doesNotMatch(s, /damKey=\{dam\.(nid|id)\b/, f);
    }
    assert.match(src("desk.tsx"), /foreignRasters\(runFields\(dam\.id\), damFolderKeys\(\{ id: dam\.id, nid: dam\.nid, nidId: dam\.nidId \}\)\)/);
    assert.doesNotMatch(src("desk.tsx"), /foreignRasters\(runFields\(dam\.id\), \[/);
  });
});

describe("run-panel fields are kept per dam", () => {
  it("a path typed for one dam is not in another dam's fields", async () => {
    const { runFields, setRunFields } = await import("./run-store.ts");
    setRunFields("dam-a", { depth: "C:/w/dams/dam-a/Depth (Max).tif", wse: "D:/elsewhere/wse.tif" });
    assert.equal(runFields("dam-b").depth, "");
    assert.equal(runFields("dam-b").wse, "");
    assert.equal(runFields("dam-a").wse, "D:/elsewhere/wse.tif");
    // switching to dam-a clears only what is outside its own folder
    assert.deepEqual(staleRasterPaths(runFields("dam-a"), ["dam-a"]), { wse: "" });
  });
});

describe("failureFixes", () => {
  it("gives each cause its button", async () => {
    const { failureFixes } = await import("./run-setup.ts");
    assert.deepEqual(failureFixes("install_lisflood").map((f) => f.action), [{ kind: "engine", job: "install_lisflood" }]);
    assert.deepEqual(failureFixes("retry_dem").map((f) => f.label), ["Retry", "Download DEM…", "Choose a local DEM"]);
    assert.equal(failureFixes("pick_nid")[0].action.kind, "focus");
    assert.equal(failureFixes("units")[0].action.kind, "focus");
    assert.deepEqual(failureFixes("none"), []);
  });
});

describe("raster paths from another dam: Keep / Clear", () => {
  it("names where a path comes from and asks only for the flagged paths still in their field", async () => {
    const { foreignRasters, flagOf, unansweredRasters, clearPatch, rastersRow, rasterOrigin, foreignText } = await import("./run-jobs.ts");
    const fields = {
      ...DEFAULT_RUN_FIELDS,
      depth: "C:\\w\\dams\\ND00200\\Depth (Max).tif",
      velocity: "C:\\w\\dams\\ND00199\\Velocity (Max).tif",
      wse: "D:/models/run7/wse.tif",
    };
    const found = foreignRasters(fields, ["ND00199"]);
    assert.deepEqual(found.map((f) => [f.key, f.folder]), [["depth", "ND00200"], ["wse", "D:/models/run7"]]);
    assert.equal(rasterOrigin("wse.tif"), "wse.tif");
    assert.equal(foreignText(found[0]), "Depth raster is from another dam (ND00200)");
    const flagged = flagOf(found);
    assert.deepEqual(unansweredRasters(fields, flagged).map((f) => f.key), ["depth", "wse"]);
    // typing another path is an answer: only the untouched one is still asked
    assert.deepEqual(unansweredRasters({ ...fields, depth: "C:\\w\\dams\\ND00199\\Depth (Max).tif" }, flagged).map((f) => f.key), ["wse"]);
    assert.deepEqual(unansweredRasters(fields, undefined), []);
    assert.deepEqual(clearPatch(found), { depth: "", wse: "" });
    const row = rastersRow(found)!;
    assert.equal(row.tone, "amber");
    assert.match(row.text, /^Depth raster is from another dam \(ND00200\): Keep or Clear\. Run clears them if not answered\.$/);
    assert.deepEqual(row.fixes.map((f) => f.action.kind), ["keep-rasters", "clear-rasters"]);
    assert.equal(rastersRow([]), null);
  });

  it("the flags live per dam and Keep forgets them", async () => {
    const { setForeignRasters, useRunStore } = await import("./run-store.ts");
    setForeignRasters("dam-x", { depth: "D:/a.tif" });
    assert.deepEqual(useRunStore.getState().foreign["dam-x"], { depth: "D:/a.tif" });
    setForeignRasters("dam-x", {});
    assert.equal(useRunStore.getState().foreign["dam-x"], undefined);
  });
});
