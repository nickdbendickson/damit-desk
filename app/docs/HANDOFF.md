# DamIT Crest hand-off: algorithm ids and how to point the app at them

DamIT Crest does not classify dams, run a screening chain or run a breach model itself. From the **Report** step it
writes the dam folder and hands it to the DamIT QGIS plugins through `qgis_process` (or, for one dam with a DEM point,
the DamIT runner's command-line script). This page lists the ids it calls, which ones are confirmed, and how to change
them without a code change.

## Algorithm ids

| Role | Default id | Provided by | Status | ND suite analog (never called) |
|---|---|---|---|---|
| `classify` | `damit:classify` | `damit_hazard` (QGIS Dev, PR #1) | **published**: hazard classification from a model's rasters and receptors; runs no breach model | (new in DamIT) |
| `preflight` | `damit_screen:preflight` | `damit_screener` 0.2.0 | **published** | `nddam:preflight` |
| `runchain` | `damit_screen:runchain` | `damit_screener` 0.2.0 | **published**; runs the 2D screening flood (built-in engine) and writes a preliminary class | `nddam:runchain` |
| `rundam` | `damit_run:rundam` | `damit_runner` 0.2.0 | **published**; 0.2.0 launches the model (LISFLOOD-FP, the built-in engine, or LISFLOOD-FP then ANUGA) with the DamSafety Runner's parameters and copies Depth (Max), hmax and the flood polygons into the dam folder; HEC-RAS is refused | `ndbreach:rundam` |
| `batch` | `damit_run:batch` | — | **not published**; a name only, **never started by the app** | `ndbreach:batch` |

Both PRs were open (not merged) when this was written; the ids are the ones their providers register. They stay
overridable (below) in case review renames them.

One-dam runner CLI: `damit_cli.py` (or `damit_runner_cli.py`), searched in DamIT plugin folders (`damit_runner`,
`damit_*`, `damit`, each in `scripts/` or at the plugin root) under the QGIS profiles on macOS
(`~/Library/Application Support/QGIS/QGIS3/profiles/*/python/plugins`), Linux (`~/.local/share/QGIS/QGIS3/...`) and
Windows (`%APPDATA%\QGIS\QGIS3\...`) by `find_damit_cli`; the flood model button searches only the `profiles`
folder of the `QGIS_CUSTOM_CONFIG_PATH` the `qgis_process` launcher sets, never those OS profile folders (field test
2026-12-01), and runs `rundam` when it is not there. ND analog: `ndbreach_cli.py` (North Dakota profile, below).

The compiled-in defaults live in `desktop/damit_desktop/algorithms.py` (`DEFAULT_ALGORITHMS`) and, for what the page
shows before the desktop server answers, `src/lib/crest/handoff.ts`. Tests pin both.

## North Dakota profile: the DWR DamSafety suite

In the North Dakota profile (*Settings > Dam inventory profile*, or `?profile=nd`; `src/lib/crest/profile.ts`) the
page sends `profile: "nd"` with every job and `?profile=nd` with `/api/handoff`, and the server runs the job under it
(`desktop/damit_desktop/profile.py`). The buttons then hand off to the DWR DamSafety plugins, as the old dwr_crest desk
did (PierreD, 2026-11-22: damit-desk is the one desk). The US profile above is unchanged, and still refuses ND ids.

| Role | ND default id | Provided by |
|---|---|---|
| `classify` | `ndhazard:classify` | DamSafety Hazard: takes the dam folder (`DAM_FOLDER`) and the flood rasters, finds the structures itself (NSI, ND 911 address points, roads, rail) and gives the ND class and the ACER TM 11 class. The desk's receptor layers and jurisdiction choice are not sent. |
| `preflight` | `nddam:preflight` | DamSafety Screening |
| `runchain` | `nddam:runchain` | DamSafety Screening. It names a dam in the DWR layer by its DWR id (ND00199 is DWR-2801); a work folder that already ran the chain sends both in `DAM_ID` / `only_ids`, and the results are read under the DWR name. |
| `rundam` | `ndbreach:rundam` | DamSafety Runner; CLI `ndbreach_cli.py` (searched under `DamSafety_Runner`), sent no `failure_mode` or `classification` (the CLI refuses unknown keys) |
| `batch` | `ndbreach:batch` | never started by the app |
| `data` | (none) | DamSafety Data publishes no download algorithm; the button is hidden and the layers come from the ND offline pack |
| `pmp` | `ndpmp:atlas14_point` | DamSafety PMP |
| `finder` | `ndfind:embankments` | DamSafety Finder |

- **Dam ids.** A DWR dam, dugout or unknown structure picked from the ND structures list goes as its DWR id
  (`DWR-16431`, `DUG-…`, `UNK-…`); the DamIT NID-ID rule is not applied, since the DWR plugins apply their own.
- **qgis_process.** `DAMIT_ND_QGIS_PROCESS`; else `<DAMSAFETY_PREFIX or ~/dwr-dam-suite>/qgis-process-dwr.sh`;
  else, from the DWR installer's `damsafety_env.sh` there, a `qgis-process-dwr.sh` the desk writes in its settings
  folder (it sources the env file, sets `QGIS_CUSTOM_CONFIG_PATH` to the install's headless configuration, whose
  default profile links to the `damsafety` QGIS profile, and runs that install's `qgis_process`); else
  `QGIS_PROCESS` / PATH / the Mac QGIS apps. Never the DamIT suite's `qgis-process-damit.sh`.
- **Data folder.** `NDSUITE_DATA`, else `ndsuite/data_folder` in `~/.ndsuite/config.json`, else the DamIT data folder.
- **Overrides.** `DAMIT_ND_ALG_<ROLE>` and `DAMIT_ND_CLI`, or an `"nd"` section in `damit-handoff.json` with the same
  `algorithms` / `cli` / `cliNames` keys. A DamIT id is refused there (the two suites live in separate QGIS profiles).
- **dam.json.** Written as `nd_dam_suite/dam_record` (the DWR plugins load no other format; same layout as
  `damit/dam_record`), in the US profile too since 2026-12-01: the installed DamIT Runner 0.14.0
  (`damit_runner/compat/dam_record.py`) also accepts only `nd_dam_suite/dam_record`. A `damit/dam_record` the desk
  wrote earlier is relabelled in either profile, its contents unchanged. Its
  location (`lon` / `lat`, which the Runner takes as the dam point when none is given) is the drawn breach point,
  else the middle of the drawn dam line, else the dam's own location, the reservoir point last. A top of dam with no
  stated datum gets no `top_of_dam_datum` (field test 2026-12-01). `test_field_test_handoff.py` checks the file
  against DamSafety Core's `dam_record.load` rules (ported). On a re-run the desk's own fields (name, NID ID,
  height, storage, area, top of dam, streambed, their datums, location) take the desk's current value; a plugin's
  value replaced that way is kept in `conflicts` (`applied: true`) and each change is one log line
  (`height_ft 27.5 → 28.0 (desk)`). Other fields and the plugins' status entries are left as they are (code audit
  2026-12-01). The same applies in the US profile.
- **Flood model (`ndbreach:rundam`).** Besides the dam values it gets `DAM_NAME`, `DAM_LINES` (the drawn line),
  `DAM_POINT=<lon>,<lat> [EPSG:4326]` (the drawn breach point, else the middle of the dam line, else the dam's
  location; never the reservoir point; Point X / Point Y as `x,y [EPSG:<DEM>]` when they are filled in and the runner
  CLI is not used), `ELEV_DATUM` for `TOP_FT` (the datum of the desk's tied crest: NAVD88, or NGVD29 / local when the
  tie did not shift it) and `DEM_Z` when the DEM's elevation units are chosen under the DEM field (a VRT mosaic has no
  unit tag, and "Read from the DEM" then stops the Runner). Each is sent by option text, only when the installed
  Runner lists it. A top of dam whose datum the record does not state sends no `ELEV_DATUM`; the job log and the
  result's `warnings` say the Runner will take it as NGVD29 and add the VERTCON shift (field test 2026-12-01).
- **Runner CLI (`ndbreach_cli.py`).** Searched only under `<QGIS_CUSTOM_CONFIG_PATH>/profiles` of the `qgis_process`
  launcher (a suite or sandbox install), so it is the same Runner `qgis_process` loads; never in the computer's own
  QGIS profile folders (field test 2026-12-01: the Mac ran an older Runner from there). Without it the button runs
  `rundam` and the log says why. Every `qgis_process` and CLI child gets the launcher's `QGIS_CUSTOM_CONFIG_PATH`. Run
  with the desk's own Python when the desk runs in a QGIS conda env (the suite's `ndqgis`). Its config gets
  `dem.z_units`, `model.elev_datum`, `dam.surface_area_top_ac`, `model.sim_time_hr` (the run's hours),
  `model.lisflood_exe` / `model.anuga_python` (the engines the pre-run gate checked) and the dam line as
  `layers.dam_lines` (with `layers.vector_crs` EPSG:4326; the installed CLI reads it in `batch` only, its one-dam run
  places the dam by `dam.point`). A Point X / Point Y more than 1,000 DEM units from the desk's crest point (taken
  into the DEM's CRS with GDAL) is a warning. It has no longest-duration key: a typed one is a warning.
- **Classify (`ndhazard:classify`).** Also gets `SUBJECT_NID` (so the dam is not listed as a dam in series below
  itself) and, when the depth raster is the flood model's own, its `Velocity (Max).tif` and `Arrival Time.tif`.

## Overriding

For every role the first of these wins:

1. **Environment variable**: `DAMIT_ALG_CLASSIFY`, `DAMIT_ALG_PREFLIGHT`, `DAMIT_ALG_RUNCHAIN`, `DAMIT_ALG_RUNDAM`,
   `DAMIT_ALG_BATCH`; `DAMIT_CLI` for the full path of the runner CLI.
2. **Config file**: the path in `DAMIT_HANDOFF_CONFIG`, else `damit-handoff.json` in the app's settings folder
   (Windows `%APPDATA%\DamIT Crest`, macOS `~/Library/Application Support/DamIT Crest`, Linux
   `~/.local/share/damit-crest`). See [`damit-handoff.example.json`](damit-handoff.example.json):

   ```json
   { "algorithms": { "preflight": "damit_screen:preflight", "rundam": "damit_run:rundam" }, "cli": "" }
   ```

3. The DamIT default above.

The file is re-read for every job, so an edit applies without restarting. The Report step shows the ids in use
(`GET /api/handoff`) and any override that was refused.

**Guard rails.** An override must be a `provider:name` id. An id from the North Dakota suite's providers (`nddam`,
`ndbreach`, `nd_*`, …) is refused with a message and the DamIT default is kept; there is no fallback to the ND ids. A
`*:batch` id is refused for every role except `batch`, and the app never starts `batch`. Before each run the app asks
`qgis_process help <id>`; if the algorithm is not installed the job stops with a message naming the variable to set,
and nothing is started.

**Check QGIS hand-off (damit #121).** The Report step's *Check QGIS hand-off* button checks the link without running a
dam: which `qgis_process` the desk found, which QGIS profile it reads (`QGIS_CUSTOM_CONFIG_PATH`, and where the
dam-suite launcher's `profiles/default` link points), and whether each algorithm the buttons call (`preflight`,
`runchain`, `rundam`, `classify`: the DamIT defaults or the `damit-handoff.json` overrides) is registered there
(`qgis_process help <id>`). It writes nothing. Server: `POST /api/check` (`damit_desktop/qgis_run.run_check`). Each
`qgis_process help` (and the screening's preflight) may take `DAMIT_HELP_TIMEOUT_S` seconds, 600 by default:
qgis_process loads every plugin first, which took up to 516 s on a PC busy with another model run (install test
2026-11-30). An algorithm that gets no answer in time is shown as **NO ANSWER**, not missing, and the job says to
check again; a timed-out help is asked again after a minute rather than kept until the desk restarts.
For the buttons' jobs only one help per algorithm runs at a time: a job that needs the same answer waits for it (or,
after a timeout, is told there was no answer yet) rather than loading QGIS again. Check QGIS hand-off always asks
afresh and keeps nothing. Cancel stops a help that is still waiting, and the
job ends as cancelled, not as a missing plugin. The job's result lists `missing` (ids qgis_process said are not there)
and `timedOut` (ids it gave no answer for: "timed out after N s — qgis_process is slow on this computer; check again
or raise DAMIT_HELP_TIMEOUT_S"), and ends with the flood engines block (`engines`, below).

**Flood engines (PierreD, 2026-12-01: "default to boann").** Boann, which the plugins carry, is the default flood model
and screening engine. `damit_desktop/engines.py` reports what else this computer has, without qgis_process:
LISFLOOD-FP (the desk's own setting, `DAMIT_LISFLOOD_EXE`, `LISFLOOD_EXE`, `NDBREACH_LISFLOOD`, the QGIS profile's
Runner setting, `<DAMSUITE_PREFIX>/bin`, PATH; it must carry the Runner patch's `inittm_depth` and print LISFLOOD for
`-version`), ANUGA (the desk's setting, `NDBREACH_ANUGA_PYTHON`, `DAMIT_RUN_ANUGA_PYTHON`, the profile's setting,
`<conda base>/envs/ndanuga`; `import anuga, gmsh` must work, cached per file), Boann (the profile's plugin versions,
and whether it can run here by the plugins' own rule: a Mac's Metal GPU, else a CPU build in
`<plugin>/boann/hydro/prebuilt/<platform>/`, else a C++ compiler on PATH; plugins installed from git on a Windows PC
with no compiler have none, e2e test 2026-12-01, and a Boann flood model then stops before qgis_process with
`fix: choose_lisflood`, "Use LISFLOOD-FP") and HEC-RAS (Ras.exe versions on Windows; the Runner's HEC-RAS tier needs Linux with Wine for now). `GET /api/engines`
answers at once (an ANUGA check not cached yet runs in the background: `"checking": true`); Check QGIS hand-off tests a
failed engine again. Jobs `POST /api/engines/locate_lisflood` and `/locate_anuga` (`{"path"}`) check and keep a path
in `damit-desk-settings.json`; `/install_lisflood` copies the suite package's build to `<DAMSUITE_PREFIX>/bin` (macOS:
the suite installer builds it), `/install_anuga` runs the installer's offline `mamba create` of `ndanuga` (about
355 MB download by the suite downloader, 1.7 GB on disk). The package is the `{"package"}` given, else
`DAMIT_SUITE_PACKAGE` / `DAMSUITE_PACKAGE`, else the one the install log names. A failed job carries `fix` (the next
job to offer) or `needs` (`package`, `download`).

## Run setup (field test 2026-12-01)

The run panel is the **Run** step of the step line (layout 2026-12-30; it led the Export & Hand-off tab before, and
is still the record's Report step, shown in three parts: Run, Results' class view, Report). The header's **Run…** and
the palette open it there; it names the dam and the profile (ND / US) in its header and offers **Back to <step>**. Run
and its progress lead the panel, with the rule choice and the model beside the readiness rows; the rows that are ready
fold into one line. A readiness checklist (`src/lib/crest/run-setup.ts`) has one row each, green / amber / red with its
Fix: **QGIS & profile** (Check QGIS hand-off; "timed out — check again" is amber, a missing algorithm red),
**Engines** (`GET /api/engines`, polled while ANUGA is being checked; Install / Locate jobs, ANUGA's size shown with a
confirm, a path box when a job answers `needs: "package"`), **Dam** (`runBlockers`, Fix jumps to the field),
**Terrain** (`GET /api/dem/check`), **Model** (Purpose *Final* needs the LISFLOOD-FP or ANUGA tier, a stated datum and
known DEM units; the height-multiple breach and an unusable HEC-RAS grey the flood model out) and **Output**
(`GET /api/work/check`; on Windows a path with spaces or over 80 characters is a warning). **Run** is disabled with the
first red row's reason; it runs Write folder → Screening → Flood model → Classify as four jobs in turn, each with its
own log, and stops at the first that fails (a partial screening goes on). The single steps (1-4) are under *Run one
step*; Get layers, Download layers, Atlas 14, Find fills, Download DEM and Check QGIS hand-off under *More tools*.
Every run-panel field is kept per dam in this browser (`run-store.ts`); the work folder and the DEM units are
desk-wide. A saved "lisflood" / "builtin" model from before is moved to Boann once, with a note and *Switch back*.

**One terrain choice.** The run panel's DEM field is gone: the flood model gets the Flood step's terrain choice (a
local DEM, sent as `dem`; with USGS 3DEP the server's own fallbacks apply), with one **Elevation units** control beside
it (sent as `demUnits`; the desk's own reads of a DEM in feet are scaled to metres). Both apply to all dams.

- **`POST /api/dem/download`** (job `download_dem`, `qgis_run.run_download_dem`; body `download: {area: "auto" |
  "buffer", bufferMi, bearing, cell: 10 | 5 | 3 | 1, use}`). In the ND profile `nddam:downloaddem` runs when it is
  installed (`SOURCE` 0 with `CELL`, or 2 with `LIDAR_DOWNLOAD` and `DAM_FOLDER` for the 1 m lidar tiles;
  `DAMIT_ND_ALG_DOWNLOADDEM` overrides the id); when it is missing, or stops on an HTTP 5xx, the desk's own fetch runs
  (`dem_fetch.py`: 3DEP ImageServer `exportImage`, EPSG:5070, 1,200 px F32 tiles, up to 30 tries a tile with a growing
  pause, finished tiles kept for the next try, one GeoTIFF mosaic with band unit `metre`). The DEM goes to
  `<work>/dem/<id>/`, never `2_terrain`; `use` makes it the desk's terrain. Result: `dem`, `extent` (lon/lat), `cell`,
  `units`, `via`. Get layers' download uses the same fetch (it was one 1,500 px request capped at 0.2°).
- **`GET /api/dem/check?path=&lat=&lon=&crest_ft=`** (`dem_fetch.dem_check`): `{ok, value, value_m, units, guess, crs,
  extent_lonlat, cell, problem}`. A VRT whose source tiles are missing ("a source file is missing: …; plug in the drive
  or choose another DEM"), an all-nodata clip, a dam outside the DEM and a file in a `2_terrain` folder are problems.
  Without a unit tag, `guess` compares the value with the crest. Only the chosen DEM or files under the desk's read
  folders are opened.
- **`GET /api/work/check?path=`**: the work folder a job would use, whether the desk can write there, and warnings.
- `run_model`'s `warnings` now reach the job record; the panel shows them, and `engineProblem` with the `fix` button.

## Jobs, results and errors (field test 2026-12-01, second pass)

- **Jobs survive dam switches and reloads.** Every job record carries `kind`, `damId` (the desk's id of the dam it
  started for; the page sends `damId`), `damName` and `profile`. The page polls a job at module level
  (`desk.tsx pollJob`), so switching dams or steps never stops it, and saves its results (`screeningResult`,
  `hazardResult`, the review outcome) to that dam with `useDesk.updateDam(id, …)`, whichever dam is open.
  **`GET /api/jobs`** (token-protected) lists the running and recent jobs without their logs: `{jobs: [{id, kind,
  label, damId, damName, profile, startedAt, state: running | ok | failed | cancelled | partial, done, step}]}`. After
  a reload the page takes up the newest running job again (`run-jobs.ts reattachJob`: progress, log, Cancel); the Run
  chain's later steps do not start by themselves after a reload.
- **One run at a time.** The server refuses a second QGIS / CLI job while one runs: HTTP 409 `{"error": "A run is
  already going for <dam> (<kind>); wait for it or cancel it", "busy": true}`, shown in the log. Engine Install /
  Locate and Download DEM jobs may run beside a run, but not two of the same kind (`__main__.job_conflict_locked`).
- **Typed paths do not leak across dams.** The run panel's fields were already kept per dam (`run-store.ts`). When the
  active dam changes, its raster paths (depth, velocity, dv, wse, nonbreach, arrival) that are not inside its own dam
  folder (`<work>/dams/<id>/`) are no longer cleared silently (2026-12-01 follow-up): they are flagged
  (`run-jobs.ts foreignRasters`, `run-store.ts foreign`), the panel asks inline "Depth raster is from another dam
  (<folder>): Keep / Clear", and the Run checklist shows an amber **Rasters** row with the same Keep / Clear. Typing
  another path is an answer too. If nobody answered, Classify (and Save and reclassify) clears the flagged paths before
  it starts and says so at the top of the log (the default answer is Clear).
- **Finished banner.** It names the dam folder and the work folder (`folder` / `work` of the job record), each with
  **Open folder** (**`POST /api/open {path}`**: `os.startfile` on Windows, `open` on macOS, `xdg-open` on Linux; only
  paths under the allowed work roots, `run_files.open_path`), **Import this run** after a flood model (the dam folder's
  `Depth (Max).tif`, `Velocity (Max).tif`, `WSE (Max).tif`, `Arrival Time.tif`, found up to three folders deep, go
  into the Results step's LISFLOOD-FP card as "Load a LISFLOOD-FP run…" would load them: `GET /api/run/files?folder=`,
  `GET /api/run/file?path=` serves only those names under the work roots) and **Open in QGIS**.
- **Open in QGIS** (**`POST /api/open_qgis {damFolder, profile}`**, `run_files.open_qgis`): only through the suite's
  launcher for the profile, `open-damsafety-qgis` (ND) or `open-damit-qgis` (US), `.cmd` on Windows, `.sh` elsewhere,
  in `DAMSUITE_PREFIX` / `DAMSAFETY_PREFIX` / `DAMSUITE_SANDBOX`, else `~/dam-suite`, `~/dwr-dam-suite`. The launcher
  names its own QGIS profile and profiles folder, so the computer's default QGIS profile is never used. It is started
  detached with `--code <dam folder>/_desk/open_in_qgis.py`, a PyQGIS startup script the desk writes that loads the run
  rasters, `Model Terrain (LISFLOOD).tif`, `outputs/Classification/*.gpkg`, `dam_line.geojson` and
  `dam_point.geojson` when present. `/api/handoff` answers `qgisLauncher`; the button is hidden without one.
- **Errors that say what to do** (`src/lib/crest/job-errors.ts explainFailure`: log text → `{cause, fixId,
  firstError, detail, rerunStep}`). The banner shows the plain cause, its fix button (`run-setup.ts failureFixes`) and
  the log's first ERROR line: LISFLOOD-FP / ANUGA not found → Install; "DEM elevation units" → the Units control;
  "Give the dam point" → Pick on map; 3DEP HTTP 5xx / Bad Gateway / a 3DEP time-out → "USGS 3DEP is not answering
  (502); Retry, or Download DEM… / choose a local DEM"; an empty stage-storage folder or "water mask does not overlap
  valid DEM cells" → "No terrain at the dam (step 2/3 failed): check the DEM (Terrain row)"; "is not an NID ID" →
  Pick from the NID; the chain stopping at step 7 → step 7's `sim_status` / `sim_notes` from the log; "nodename nor
  servname" / "getaddrinfo failed" → "No internet connection to the data service".
- **Re-run from step N** (job **`POST /api/rerun_from {step, …}`**, kind `rerun_from`, `rerun.py`): offered when a
  screening step failed and left outputs. The outputs of step N and every later chain step (DamSafety Core
  `damsuite/layout.py STEP_OUTPUTS`, the table behind DamSafety Screening's `LAYOUT` / `DONE_MARK`; GeoPackage side
  files and the `_logs/step_<n>.running` marks included, the `Dams` folder never) move to
  `<work>/_previous/<yyyymmdd-hhmmss>/` (nothing is deleted), then the screening runs again. Each chain run writes its
  own `chain_log_<yyyymmdd-hhmmss>.txt` (was `chain_log.txt`), so a re-run cannot overwrite the earlier log; the job
  record has `chainLog`, `previous` and `rerunFrom`.
- **Choose… in the desktop window** uses the system Open dialog (`Api.pick_path(mode, title, start)`: `dem`, `csv`,
  `file`, `folder`; pywebview `create_file_dialog`); a browser page keeps the desk server's chooser.
- **Words.** Environment variables and algorithm ids moved under "Details"; the batch id is not listed. Glossary:
  Terrain (DEM), dam folder (`<work>/dams/<id>`) vs work folder, downstream area, failure mode, breach method; blank
  means auto / unknown (0 is still read as such in old records).

## Review: structures and judgment items (2026-12-01)

After an ND classify (`ndhazard:classify`) the **Review: structures and judgment items** card on the **Results** step
(its "Class and receptors" view; layout 2026-12-30) opens the review screen. Save and reclassify is a run-panel job:
the panel stays mounted on every part of the Report step, so the job starts from here, the status bar says it is
running, and its log, progress and Cancel are on the Run step. The page has no side panels now, so the list, the map
and the decision always have the whole width.

- **Structures** (`GET /api/review/structures`, `structure_review.review_list`): the wet structures of
  `outputs/Classification/Habitable_Structures.gpkg`, unverified ones in the high-danger or judgment zone first, then
  habitable only by Hazard's existing rule (not a 911 point, not reviewed: the "rule differs" ones), then the other
  unverified / flagged ones, then the reviewed ones; with depth, velocity, ACER zone, source (NSI / 911 / footprint),
  the 911 record's date (ND GIS Hub `DateUpdate` joined by `ND_Site_NGUID` from the run's
  `outputs/_downloads/NDGISHUB_address_points_*.geojson`), Hazard's reasons and the saved decision. The map opens on
  the aerial ("Aerial (high-res)"; USGS Imagery and the topo maps are in the layers control), zooms to the selected
  structure and draws its footprint (`shape`), with the flood depth overlay (`GET /api/review/depth`) when ticked.
- **Decisions and keys:** Habitable - house on foundation (H), Habitable - mobile home (M), Not habitable (N), Unsure
  (U), People work there, not a dwelling (D), persons (P), note (E), up/down or J/K, Enter = next not decided, Z undo,
  X remove the saved decision, Ctrl+S save. Unsure is saved as Hazard's category `Unverified` (it stays out of the
  class under either rule). Reviewer: the name in Settings, "Your name (reviewer)" (or typed on the screen; one value
  in this browser), else the computer's login name.
- **Judgment items** (`GET /api/review/judgment?gpkg=&nid=`, `judgment_review.judgment_list`), from Hazard's own
  layers: rail stretches (`Rail_Inundated.gpkg`: confirm trains/day and overtopping (C), set trains/day (T), not
  overtopped (N)), dams in series (`Dams_In_Series.gpkg`, Flooded = Yes: confirm (C) / dismiss (D); a listed dam whose
  `NID_ID` is this dam's own is dismissed automatically with a note, saved with the next save), bridges / culverts /
  crossings (`Bridges_Culverts_Crossings.gpkg`, Flooded = Yes: overtopped (O) / washed out (W) / not overtopped (N))
  and lone 911 points (wet structures Hazard notes "911 point with no building": built (B) / not built (N)).
- **Where the decisions go (one store the desk and QGIS share):**
  - structures and lone 911 points: `<dam>/outputs/Structure_Review_Decisions.csv`, written through DamSafety
    Hazard's own `review.ReviewStore` under `qgis_process` (as before), plus the extra columns `Saved_By = DamIT Desk`
    and `Saved_At` (date and time; ReviewStore keeps extra columns). Built = Dwelling / House on foundation; not built
    = Not habitable. Classify applies the file on every run (`structures._apply_review`), and with
    `habitable_rule = reviewed` Hazard's `dvchart.structs_for_rule` counts a reviewed-habitable structure.
  - rail and bridges: `<dam>/outputs/Facility_Review_Decisions.csv`, Hazard's road / facility review file
    (`facility_review.py`), written by the desk in Hazard's format (`facility_review.FIELDS`, UTF-8 with BOM, rows the
    user added and their extra columns kept, never overwritten when it cannot be read; one row per item: a saved row of
    the same kind within 50 ft of the stretch / 30 ft of the point is replaced). Rail: `Confirmed`, `Set trains per
    day` (Value; the same count as Hazard's is saved as Confirmed) or `Excluded` (note "not overtopped"). Crossings:
    `Overtopped: yes` (washed out: the same, with "washed out" in the note: Hazard has no washed-out decision) or
    `Overtopped: no`. Lon / Lat are a point on the item (half-way along a stretch), so `FacilityReviewStore.match`
    finds it on the next run; classify applies these before classifying.
  - dams in series: **Hazard keeps no decision for them**, so the desk writes `<dam>/reviews/judgment_reviews.json`
    (`{"format": "damit-desk-judgment-reviews", "version": 1, "items": [{kind: "dam", key: "dam:<NID>", nid, name,
    decision: confirmed | dismissed, note, reviewer, date, time, auto, at: [lon, lat]}]}`) and the same rows as
    `judgment_reviews.csv`. **This is the shared store for a later plugin change**: DamSafety Hazard does not read it
    yet, so a dismissed dam in series still appears in its summary.
- **Save and reclassify** (job `/api/review`, `structure_review.run_review`; `review = {gpkg, reviewer, decisions,
  judgment, habitableRule}`): the figures before, the structure decisions through Hazard, the judgment decisions, then
  Classify again. "Count only 911 points and reviewed structures (habitable_rule = reviewed)" sends
  `HABITABLE_RULE=1` to `ndhazard:classify` (its enum: 0 existing rule (default, not sent), 1 "Only ND 911 address
  points and engineer-reviewed structures"); the dam keeps `habitableRule: "reviewed"` for the next Classify. With the
  box changed and no decision the button is just **Reclassify**. The result shows before / after with what changed
  highlighted and in one line: ND class, TM 11 class, lives in jeopardy, the habitability rule applied (the summary's
  "rule applied:" line), wet / habitable flooded / unverified / reviewed structures, habitable in the high-danger and
  judgment zones, persons, overtopped roads (all, ND High), inundated rail (all, ND High), flooded bridges and dams in
  series (`structure_review.run_summary`, `other_counts`).

## What each button sends

Every `qgis_process` call sends **only the parameters the installed algorithm's `qgis_process help <id>` lists**, so
a renamed or missing parameter is skipped, never guessed. The candidates cover the published DamIT interfaces
(below) and an ND-style port (`DAM_ID`, `DAMS_FOLDER`, `DEM`, `METHOD`, `TIER`, `LOG`, …), so an override pointing at
such a port also works. Enums are sent as the option index read from `help` (QGIS 3.34 rejects option text).

| Button | Calls | Arguments sent to the published algorithms |
|---|---|---|
| Get layers | nothing in QGIS | Downloads USGS 3DEP (the tiled fetch above) + NHD for the area, or points `damit_settings.json` at the DamIT data folder |
| Write the dam folder | nothing in QGIS | `<work>/dams/<id>/dam.json` (`nd_dam_suite/dam_record`), geometries, hydrographs, LISFLOOD package, flood strip |
| Write folder and run screening | `preflight`, then `runchain` **only if READY** | `--WORK --DAMS=<dam folder>/dam_point.geojson --MODE --PRESET` (preset) or `--SCENARIOS --METHODS` (custom) `[--TERRAIN] [--APPLY_ADVISORIES] --SETTINGS`; preflight adds `--REPORT`, runchain `--PREFLIGHT=true --FAIL_ON_ERROR=true` |
| Run the flood model | `rundam` (one dam) or the runner CLI | `--HANDOFF=<work>/handoff/<id>/damit_handoff.json` when the screening wrote it, else `--DAM_ID --X --Y --CRS=EPSG:4326 --HEIGHT_FT --STORAGE_ACFT --MODE --PRESET/--SCENARIOS/--METHODS [--TERRAIN] [--HYDROGRAPH]`; always `--OUTPUT_FOLDER=<work>/runs --DRY_RUN=true`, never `ENGINE`; CLI: `run runner_config.json` |
| Classify | `classify` | `--PRESET=<index>` (0 = custom, else the option whose text is the preset's catalog label) `[--METHODS --SCENARIOS --MODIFIERS] [--APPLY_ADVISORY] --DEPTH [--VELOCITY] [--DV] [--WSE] [--NONBREACH] [--ARRIVAL]` + the receptor layers `[--STRUCTURES] [--ROADS] [--RAIL] [--FACILITIES] [--LIFELINES] [--ENVIRONMENT]=<dam folder>/classify_inputs/<layer>.geojson` (at least one) `[--DOMAIN=<dam folder>/classify_inputs/domain.geojson] --DAM_JSON=<dam folder>/damit_dam.json --DAM_NAME --OUTPUT=<dam folder>/classify` |
| Download layers | `data` (`damit_data:download`) | `--FOLDER=<DamIT data folder or <work>/data>` `[--STATE=<index of the NID postal code>]` `[--EXTENT=<drawn area>]` |
| Atlas 14 point | `pmp` (`damit_pmp:pointpf`) | `--POINT=<lon>,<lat> [EPSG:4326] --OUTPUT_CSV=<work>/pmp/<id>_atlas14.csv --OUTPUT_JSON=<work>/pmp/<id>_atlas14.json` |
| Find fills | `finder` (`damit_find:embankments`) | `--DEM=<local DEM> --OUT=<work>/finder/<id>_embankments.gpkg` `[--EXTENT=<drawn area>]` |

Details:

- **NID IDs.** The dam inventory is the NID only. `dam_id` **is the NID ID** (e.g. `ND00199`) and `nid_id` the same,
  in `dam.json`, the DAMS layer, `damit_dam.json`, `only_ids` and `DAM_ID`. A record without a real NID ID is never
  given one: `nid_id` is left out and `dam_id` is the desk record's own id. Such a record is handed off only when it
  is a **new (proposed) dam** (`is_new: true`, the *New dam* box) or one of the built-in fictional **samples**
  (`is_sample: true`; `SAMPLE-4031` and `DESK-014` are not NID IDs); otherwise the job stops before `qgis_process`
  with "… is not an NID ID". One id names everything the desk keeps for a dam (`handoff.py dam_folder_name`):
  `<work>/dams/<id>/` with its `storm/` and `river/` studies, `<work>/dem/<id>/`, `<work>/landcover/<id>/` and
  `<work>/handoff/<id>/`. `NEW`, which an older desk put in the NID box of every dam added by hand (and which a
  `dam.json` with no id still opens as), is a placeholder and never that id: two such dams get two folders, two
  `DAM_ID`s and two `only_ids`. A `<work>/dams/NEW` left by an earlier Crest or DamIT Desk is not read or written;
  the log names it, and the dam on its `dam.json`, when a dam whose box says NEW is handed off or run, and the run
  panel asks about a raster path inside it like any other dam's (`run-jobs.ts damFolderKeys`). The run-time
  estimate is not kept under `NEW` either (`jobtimes.py dam_key`, `run-jobs.ts runTimeKey`).
  DWR-, DUG- or other inventory ids are never sent or substituted: when a screener's
  outputs name the dam by another id, the log says so and the results are read by the NID ID only. The DamIT
  plugins apply the same rule (a non-NID id is a FAIL; new / sample records pass with a warning). It is one rule, not a
  copy: the desktop server loads DamIT Catalog's `nid_rule` from `damit_catalog/handoff.py` (`damit_desktop/nid_rule.py`;
  the PyInstaller build ships that file) and stops a job when that rule refuses the fields it would hand off. So a new
  dam or sample whose desk id is another inventory's (`DWR-2801`, `DWR_2801`, `DUG-130`) is stopped too; desk-made new
  dams are `desk-…`, so this only catches old records. The browser's NID ID format check (`nid-dams.ts`) is tested
  against Catalog's `NID_ID_RE`. A Runner whose
  `damit_run:rundam` lists `NID_ID`, `IS_NEW` and `IS_SAMPLE` gets them too (the NID ID, or `IS_NEW=true` /
  `IS_SAMPLE=true` for a record without one); older Runners simply do not get them.
- **DAMS layer.** `dam_point.geojson` is this dam alone as a point (EPSG:4326: breach point, else reservoir point,
  else the record's lon/lat) with DamIT Screener's field names (`dam_id`, `name`, `nid_id`, `is_new`, `is_sample`, `height_ft`, `storage_acft`,
  `top_of_dam_elev_ft`, `normal_pool_elev_ft`, `surface_area_ac`, `hydrograph_csv` = `inputs/breach_hydrograph.csv`,
  `failure_mode`), so no `FIELD_MAP` is needed. Without a position no layer is written and the preflight reports it.
- **One dam.** `damit_settings.json` carries `dam_ids` (DamIT Screener's filter) and `only_ids`, so `runchain`
  screens this dam only. It also carries `data_folder` (and `suite_folder`), `terrain` / `local_dem` when a DEM is
  known, and `classification`.
- **Screening flood engine.** A choice in the hand-off panel; Boann is the default (2026-12-01). The screener's own
  built-in engine, when chosen (`"screenEngine": "builtin"`), names no engine in the settings. Boann writes both
  screeners' keys: `"engine": 4` (DamSafety Screening 0.21.0+: the index of `gpu` in its `core/runner.py` ENGINES; it
  must be the number) and `"engine2d": "gpu"` (DamIT Screener 0.3.9+). Each screener ignores the other's key. Neither
  falls back to another engine: if Boann cannot run, the DWR preflight refuses the chain, or DamIT Screener's flood
  fails, and says why. DamIT Screener before 0.3.5 finishes the chain OK even when its flood failed, so after a Boann
  screening that exits 0 the app also reads this run's `steps.json`: an `engine2d` step with status `fail` (or chain
  output saying `unknown engine2d setting` / `unknown screening engine`) makes the screening a failure, not a result.
  (Install test 2026-11-30: Absaraka, DWR-2801, did not finish on the built-in engine inside the 2-hour per-dam limit
  and took about 3 minutes on Boann.)
- **READY.** Read from the preflight's `READY:` output, else `FAILS:`, else the report's first line. Anything else
  stops before `runchain`.
- **Read-back.** After the chain the app reads `screening` from this dam's `damit_handoff.json` (preliminary label,
  ordinal, flags; logged as a screening suggestion, not an official class), and the dam's row of
  `10_reports/summary.csv`, both by the NID ID.
- **Screening.** The record's mapped structures (or the desk's receptor payload, when the screen job carries one)
  go to the chain as one point layer, `<dam folder>/screen_inputs/receptors.geojson` (`RECEPTORS`), so DamIT
  Screener 0.2.0's 2D screening flood samples them and the hand-off package carries a preliminary class.
- **Flood model.** Like the original Crest's `ndbreach:rundam` call: `DRY_RUN=false`, `DAMS_FOLDER=<work>/dams`,
  `DEM`, `METHOD` (the failure mode's DamSafety label), `TIER` (LISFLOOD-FP only, or then ANUGA), `LISFLOOD_EXE=builtin`
  only for the built-in engine (else the dam's `lisflood.exe`, the desk's Locate / Install setting,
  `DAMIT_LISFLOOD_EXE` or `LISFLOOD_EXE` when set; empty = the Runner's own search: the DamSafety Runner stops with an
  error when it finds none, the DamIT Runner falls back to its built-in engine with a warning). Before a LISFLOOD-FP
  or ANUGA run the desk checks the engine (`engines.py`): in the ND profile a missing LISFLOOD-FP, and in both a
  missing ANUGA for the ANUGA tier, stop the run before qgis_process with `fix` (`install_lisflood`, ...); a checked
  ANUGA interpreter goes as `ANUGA_PYTHON` (when rundam lists it) and `NDBREACH_ANUGA_PYTHON`. `HEIGHT_FT`, `STORAGE_ACFT`, `TOP_FT`, `AREA_AC`,
  and the DamSafety Runner's run settings with its defaults: `CELL` 10, `MAX_RUNS` 6, `DURATION_HR` 0 (automatic),
  `DURATION_MAX_HR` 96 (the dam's `lisflood.cellSizeM` / `maxRuns` / `durationHr` / `durationMaxHr`, else
  `DAMIT_RUN_CELL` / `DAMIT_RUN_MAX_RUNS` / `DAMIT_RUN_DURATION_HR` / `DAMIT_RUN_DURATION_MAX_HR`, override them),
  plus the hand-off package. A missing DEM stops before the runner; HEC-RAS 2D is not asked for. **Boann** (the flood
  model default since 2026-12-01) is asked for when chosen or when the request names no model: `FLOOD_ENGINE` = the index of the option
  that starts "Boann, fast (" read from `qgis_process help` (DamSafety Runner 3.44.0+; the text in the bracket has
  changed since, so only the start is matched), else,
  for DamIT Runner's rundam, which has no `FLOOD_ENGINE`, `LISFLOOD_EXE=gpu` (DamIT Runner 0.7.15+). A rundam that
  cannot be asked for Boann that way (no `FLOOD_ENGINE` with that option, or for DamIT no `LISFLOOD_EXE` either) is
  not started, and the log names the version that adds Boann. The DWR runner CLI gets
  `model.lisflood_exe: "gpu"`; no DamIT runner CLI is published, so Boann in the US profile always goes through
  rundam. Nothing falls back to another engine when Boann cannot run. **Boann solver** (`boannSolver`, shown when
  the flood model is Boann; `fast` the default): `fast` (the option above, word `gpu`), `shock` (the option that starts
  "Boann, shock-capturing (HLLC", `gpu-fv`) or `auto` (the option that starts "Recommended (auto)", `auto`: Boann
  on a Mac GPU, else LISFLOOD-FP when installed). A saved `subgrid` reads as `fast`: Boann retired the sub-grid
  channel solver. The option's index goes to `FLOOD_ENGINE`, the word to DamIT's
  `LISFLOOD_EXE` or the CLI's `model.lisflood_exe`; a Runner that does not list the option is not started. The
  research solvers (MUSCL, DG2, sub-grid FV, sub-grid local inertial, the quadtree ones) stay in QGIS. **Run settings** (`run.maxRuns`, `run.durationMaxHr`
  from the run panel's Model section) fill the dam's `lisflood` box when positive; a line under the selects summarises
  engine, solver, cell size, runs and hours before Run. On the runner CLI route (Point X and Point Y) the DWR CLI
  gets `model.cell_size_m`, `model.max_iterations` and `model.sim_time_hr` when they differ from its defaults (10 m,
  6, automatic); it has no longest-duration key, so a typed one is a warning (log and `warnings`), and the summary
  says the CLI sets it. The
  DamIT runner CLI gets none of them, and the log says so. DamIT Runner 0.2.0
  writes the run under `<work>/runs` and copies `Depth (Max).tif`, `Velocity (Max).tif`, `hmax_ft.tif` and the flood
  polygons into the dam folder; the app reports `RUN_FOLDER` and those paths.
- **Rail trains per day.** When the dam has `railTrainsLookup` or `DAMIT_RAIL_TRAINS_LOOKUP` names a CSV (`field,
  value, trains_per_day, source`), classify gets it as `RAIL_TRAINS_LOOKUP` (DamIT Hazard 0.1.2). No default is sent;
  values from it are flagged in the report as needing PierreD's ruling.
- **Classify** needs the model run's maximum depth raster: the dam folder's `Depth (Max).tif` (and `Velocity
  (Max).tif`) from the Runner when *Depth raster* is blank, else type its path under *Depth raster* (velocity, depth ×
  velocity, water-surface elevation, non-breach depth and arrival-time rasters are optional and sent as `VELOCITY`,
  `DV`, `WSE`, `NONBREACH`, `ARRIVAL` when typed). It also needs at least one downstream receptor layer (see
  *Downstream receptors for classify* below). Without a depth raster, without a receptor it can place, when the
  installed algorithm lists none of the receptor layers, or when it does not list the chosen preset, the job stops
  before running and the log says why.
  `damit_dam.json` is a flat record: `dam_id`, `nid_id`, `name`, `storage_acft`, `height_ft`, `current_class`, `is_new`, `is_sample` (samples only),
  `failure_mode`, and `class_of_record_text` (the original class-of-record text, for people; classify ignores it).
  See *Class of record and new dams* below.

## Downstream receptors for classify (the chosen jurisdiction judges them)

`damit:classify` applies the chosen preset's methods (or the ticked custom methods) to **receptor layers**; it refuses
a run without one. The Classify button therefore sends the dam's downstream receptors, so the selected state, agency
or custom method set, not the desk's ND / ACER TM 11 screen, judges the downstream consequences.

**Built in the page** (`src/lib/crest/classify-receptors.ts`, `classifyReceptors`) and sent with the job as
`receptors` (`"format": "damit_crest/classify_receptors"`); the server checks every feature
(`desktop/damit_desktop/receptors.py`) and writes, in `<dam folder>/classify_inputs/`:

| File | Classify parameter | From | Geometry |
|---|---|---|---|
| `structures.geojson` | `STRUCTURES` | house, mobile home, barn seeds (911 points added for review included) | Point |
| `roads.geojson` | `ROADS` | road seeds | LineString: the crossing drawn across the valley (perpendicular to the downstream direction, the desk half-width each side, at least 50 m) |
| `rail.geojson` | `RAIL` | a `rail` seed, if a record carries one | LineString, as roads |
| `domain.geojson` | `DOMAIN` | the drawn downstream area (Flood step AOI), when one is drawn | Polygon / MultiPolygon |
| `receptors_manifest.json` | — | counts, placement, the downstream-direction note, every receptor **not** sent and why | — |

All files are EPSG:4326 (GeoJSON CRS84); classify reprojects them to the depth raster's CRS. A layer file is written
only when it has at least one feature with a usable geometry, and only layers the installed algorithm lists in
`help` are sent. The desk has no critical-facility, lifeline or environmental receptors, so `FACILITIES`,
`LIFELINES` and `ENVIRONMENT` are not written from the desk (classify accepts them; add them in QGIS for now).

**Attributes** (named for Hazard's receptor reader, `damit_hazard/engine/receptors.py`): `crest_id`, `name`, `kind`
(the Crest kind), `type` (house → `home`, mobile → `mobile_home`, barn → `farm_unoccupied`; a structure marked not
habitable → `outbuilding`, a barn marked habitable → `farm_occupied`), `habitable`, `placed`, `distance_km`, `pad_ft`
(pad above the channel bed; informational, not a floor elevation), `source` / `source_ref` (`nd911` and the NG911
Site_NGUID); roads add `road_class` (`interstate`, `us_state`, `other`) and `aadt`, and `geom_basis`.

**Where each receptor goes** (`placed`), first that applies:

1. `mapped`: the seed's own longitude/latitude;
2. `911 address point`: a 911 seed's address point from the record's NG911 cache (by Site_NGUID);
3. `desk valley`: where the desk's straight valley puts it: from the breach (breach point, else the record's lat/lon,
   dam line or reservoir point) along the downstream direction (across the dam line away from the reservoir point, or
   reservoir point → breach) at its distance, `lateral` across the desk half-width. This is schematic: the real
   stream bends, so the log says how many receptors were placed this way.

A receptor none of these can place (no lon/lat, and no breach location or no downstream direction) is **skipped**,
listed in the job log and the manifest with the reason. A road also needs the downstream direction to be drawn as a
line. If nothing can be placed, classify is not started. Without the page's payload (an older page or a scripted
call) the server uses mapped and 911 seeds only, as structures.

**Result.** The job returns `CLASS`, `ORDINAL`, `REPORT` and `GPKG` (receptors by class) and the app reads the run's
`damit_hazard_report.json` for the preset/mode it ran, the hits that set the class and its warning count (a ran
preset other than the chosen one is logged). The Report step stores this on the record (`hazardResult`) with the
choice and receptors it was made for and **leads with it** as *DamIT classification (<preset or custom methods>)*; the
paper sheet's stamp becomes `DAMIT CLASSIFY: <class>`. A result for another preset, other methods or changed
receptors is shown as out of date, never as the new choice's class. The desk screen stays on the Screen step, the
dashboard and the paper sheet only as a *schematic preview* on the ND / ACER TM 11 desk rules, labeled as not the DamIT
classification.

## Class of record and new dams (`damit_dam.json`)

`damit:classify` reads `current_class` and `is_new` from `DAM_JSON`: S6 looks up `by_current_class` with `"new"`
when `is_new` is true, else `str(current_class)`; R8's lowering-from-High rule does `int(current_class)`; R6
(new-dam proximity) runs only when `is_new` is true.

**`current_class`** is the dam's class of record as the catalog ordinal (0 Minimal, 1 Low, 2 Significant, 3 High,
4 Extremely High), mapped in one place, `desktop/damit_desktop/hazard_class.py` (`class_ordinal`):

- an int, or a string `"0"`–`"4"`, is used as is; anything outside 0–4 (or a bool, NaN) is not mapped;
- otherwise the text is matched against known labels and the **earliest** match wins, so the primary class leads:
  `"ND MEDIUM (NID hazard Significant)"` → 2. Longer phrases are listed before the words they contain
  (`extremely high` before `high`, `very low` before `low`). Labels: Minimal / Very Low / No Public Hazard → 0,
  Low → 1, Significant / Medium / Intermediate / Moderate → 2, High → 3, Extremely High → 4, and Class A → 1,
  Class B → 2, Class C → 3 (New York style; classify already reads "class c" as 3);
- text that says there is no class (Undetermined, Unknown, Not rated / classified, cleared, Review, N/A) or that
  matches no label gives no ordinal, and **`current_class` is omitted** — the raw text is never sent as the class.

**`is_new`** is always written as a boolean. It is `true` only when the **New dam** box on the Record step (under the
dam fields) is ticked (`DamRecord.isNew`, persisted with the dam). It defaults to unticked / `false`, is never inferred
from a missing class of record, is cleared when the record is filled from another NID dam, and is `false` on every
sample dam. The desk's `dam.json` export carries it too (`is_new`).

## Failure mode default

A failure mode the user did not choose (missing, blank or unknown) is **piping**, never overtopping (PierreD,
2026-11-05, carried over from Crest): in the desk (`blankDam`, the engine), in what the page sends (`handoff.ts`), in
`dam.json` (`failure_mode`), in the `rundam` `METHOD` option and in the CLI's `runner_config.json`
(`breach.failure_mode`).

## Jurisdiction context (preset vs custom)

The Report step's *Jurisdiction and classification methods* panel sets `dam.classification`, written into `dam.json`
and `damit_settings.json`, and sent to the screener as `MODE` + `PRESET` or `SCENARIOS` / `METHODS`, and to
`classify` as the `PRESET` option or `METHODS` / `SCENARIOS` / `MODIFIERS`:

```json
{ "mode": "preset", "preset": "FEMA333", "catalog_version": "2026-11-09", "tool": "damit_crest", "when": "…" }
{ "mode": "custom", "methods": ["S1", "M2", "M8a", "R7"], "apply_advisory": true, "tool": "damit_crest", "when": "…" }
```

Default: preset mode, **FEMA 333 baseline** (national, not a state). No threshold is written or shown by the app; the
thresholds live in the hazard catalog data file `damit:classify` reads (Appendix A.7). The desk's preset list is a
display index, `src/lib/crest/data/jurisdictions.json`, generated from DamIT Catalog (`damit_catalog/data/`, through
`python3 -m damit_hazard.engine.catalog --export`) by `node scripts/sync-jurisdictions.mjs` (`--check` fails when it
is out of date).

## Open points for review

1. **Preset ids (resolved).** DamIT Hazard reads DamIT Catalog, whose stored Reclamation id is `USBR` with
   `USBR_TM11` as an alias, so the desk's `USBR` passes Screener preflight and `damit:classify`.
2. **One catalog (resolved).** The desk index is generated from DamIT Catalog; `damit_hazard/data/catalog.json` is gone.
3. No batch algorithm and no runner CLI are published; the CLI search and the `batch` name stay for a later runner.
4. If review renames any id or parameter: change `DEFAULT_ALGORITHMS` in `desktop/damit_desktop/algorithms.py` and
   `src/lib/crest/handoff.ts` (and their tests), rebuild the bundle (`npm run build:desktop`) and commit; until then
   users can set `DAMIT_ALG_*` or `damit-handoff.json`. Parameter renames are absorbed by the `help` filter but the
   value then is not sent; check the job log.
5. **Dams in series decisions** are in the desk's `<dam>/reviews/judgment_reviews.json` only; DamSafety Hazard needs a
   change to read it (e.g. leave a dismissed `NID_ID` out of `Dams_In_Series` and its 5.3(c) line). Washed-out
   crossings are saved as `Overtopped: yes` with a note until Hazard has a decision of its own for them.
