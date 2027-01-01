# Changelog

## Unreleased

- **A simpler layout (layout review, PierreD, 2026-12-30).** Measured at the default 1280 x 860 window: the dam record
  form was 202 px wide and the work started 422 px down; the Run button was 2,325 px down a 7,330 px page.
  - *The work gets the window.* The dam list is a switcher in the top bar and the checks are one line above the status
    bar that opens upward (what to fix on this step and the others, each with Fix…, and where the numbers come from).
    The 240 px dam column, the left rail and the Validation / Provenance column are gone. The record form is about
    740 px wide at the default window, and the flood map sits beside it and stays in view while the form scrolls.
  - *One step line.* Six steps in the order the work goes: **Dam** (Guided setup, Record), **Breach**, **Quick
    screen** (Flood, Dashboard), **Run**, **Results** (Class and receptors, Model run, Desk screen), **Report**. It
    replaces the four tabs and the eight-step rail, which named the same places twice. A step with more than one
    view has a small switch for them; Back and Next follow the line.
  - *Run is its own step, with Run at the top.* Run and its progress lead; under them, what must be ready sits
    beside the rule choice and the model. Readiness rows that are ready fold into one line ("6 ready: …"), a row's
    buttons are under its text, and the Engines row lists the chosen engine with the rest under "Other engines". The
    rule the class is judged by is chosen here (one line, "Change…"), not at the end of the Report.
  - *Results and Report are separate.* Results holds the classification summary, the receptors Classify used and the
    structure review; Report holds the report, its lead and the exports. The class is on screen once on each view.
  - *Smaller banners.* Getting started and the class are one line each ("Why" opens what the class rests on; an
    INCOMPLETE class still shows it at once). The work starts about 170 px down (220 px on a step with a view switch).
  - *A start page.* A desk that holds only the samples opens on New study / a sample / a desk file, with a line on
    whether QGIS and the plugins were found. Menu, Start page opens it again.
  - *The hand-off check runs once by itself* on a desk that has never passed it, and Getting started goes when it
    passes. It runs no dam and writes nothing.
  - *Settings, About and Batch are dialogs,* like New study: Escape and Close shut them (Escape typed in a field leaves the
    field first), and Tab stays inside. They were panels stacked above the page (Settings was 8,248 px tall).
  - *A menu for what is not used on every dam:* Settings, Batch, Dark mode (was "Field mode"), Save desk to file, Open
    desk file, Restore samples, Start page, About. The profile chip switches the profile itself.
  - *Progress agrees with a run.* The step line and the status bar count six steps, and a class from Classify
    finishes Quick screen, Run, Results and Report. After a full Run with a class the ring said 4 of 8, with Flood,
    Results and Dashboard "Not started".
  - *The smallest window is 1100 x 700* (was 760 x 560, where a step ran to 20 screens). The Flood step's method notes
    are under "About this method".
- **From trying the desk on North Dakota dams (PierreD, 2026-12-30).**
  - *DWR's own dam line can be used.* The desk now carries DWR's mapped dam lines (9,950 structures, `nd_dam_lines.json`,
    rebuilt by `npm run data:nd-dam-lines`). In the North Dakota profile the guided setup's flood page, the Flood step and
    the Run screen offer **Use DWR line**, with the same distance checks the DamSafety Runner makes on its offline pack.
  - *The guided flood page can place and draw the dam line.* It asked for the line and had no button for it. Both
    profiles now get "Place it from the terrain" and "Draw on the map…" there, and the Run screen has a Dam line row.
  - *A blank record is filled as soon as a dam is picked.* After "+ New", picking a dam showed a card, and height,
    storage and length stayed missing until "Apply to this record" further down. A record that already holds values
    still asks first.
  - *Download DEM works in the Mac app.* It stopped with "No module named 'osgeo'", since the app's own Python has no
    GDAL. That part now runs in the Python of the QGIS on the machine, and the desk says so when it finds none. The Mac
    workflow checks the hand-over.
  - *The automatic breach point looks for downstream along the whole dam line.* Without a reservoir point it compared the
    ground at one spot each side of the middle, which put the breach and reservoir points on the wrong sides of some
    bent lines (ND00199 on DWR's line). It now takes the side with the lowest toe anywhere along the line, and the note
    says which way it took downstream to be. On 14 dams with a mapped stream through the line it agreed with the stream
    on 12, against 8 before, so look at the direction it names. A drawn reservoir point still decides.
- **DamIT Desk as a Mac app in a disk image.** `damit-desk-<version>-mac.dmg` holds a self-contained "DamIT Desk.app" for
  Apple silicon and Intel: no Python to install, no script, nothing downloaded at the first start, no administrator
  when it is kept in a folder of your own. A new workflow (`mac-app.yml`) builds it on pull requests that touch the
  desktop, opens it on both kinds of Mac and runs the app's new `--self-test`; `release.yml` attaches it to the release
  with its SHA-256. It is not signed with an Apple Developer ID, so the first open needs macOS's permission
  (`MAC-APP.txt`). Screen, Run and Classify still use QGIS and the plugins from the suite installer.
  - The app checks https against the Mac's own certificate list (truststore). The Python inside it looked for
    certificates in a folder only the build machine has.
  - The tools that need QGIS's Python or gdalwarp (storm and river studies, land cover, a local DEM) are now also looked
    for beside the `qgis_process` the desk uses, since an app opened from Finder has no conda env around it. This also
    helps `bin/damit-desk` on Mac and Linux when `DAMIT_PYTHON` is not set.
  - Closing the window always ends the desk. A call from the page that was still being answered could keep it running
    without a window, holding port 47241, so the next start showed none of your dams.
- **License: DamIT Desk is proprietary.** `LICENSE.md` is now an all-rights-reserved notice, the same terms as Boann's, in
  place of the PolyForm Noncommercial License 1.0.0. Copies published before this keep the PolyForm terms they came with.
  `THIRD-PARTY-NOTICES.md` is new: the open-source packages in the desk's web bundle, with their license texts. A packaged
  app (`damit_desk.spec`) carries both files. Nothing in the desk itself changes.
- **North Dakota profile: the flood model starts on Boann again with the current DamSafety Runner.** The desk asked the
  Runner for Boann by the whole text of its Flood engine option, "Boann, fast (LISFLOOD-FP's ACC scheme; Mac GPU or any
  CPU)". The Runner now says "Boann, fast (ACC local inertial; Mac GPU, OpenCL GPU or any CPU)", so the desk found no
  such option and did not start the run: "has a Flood engine choice but no ... option". It now matches the start of
  the text ("Boann, fast (", "Boann, shock-capturing (HLLC", "Recommended (auto)"), which both wordings share, and the
  log names the option as the installed Runner words it. "Advanced: Boann, fast on a quadtree" is never taken for it.
  The United States profile was not affected: DamIT Runner's rundam takes the engine word, not this option. Found by
  running the desk on the current plugins in QGIS 3.34 (DamSafety Runner 3.199.0, DamIT Runner 0.41.0, Boann 17.0.4,
  2026-12-30). Tests in `test_boann_choice.py`; `docs/HANDOFF.md` updated.
- **Crest: screens that read Low, or showed another dam's results, with nothing said (DWR_Plugins 0d5d2a9a, #811).**
  - *An imported run keeps the desk's Review holds.* With a run as the source of record the screen was ranked again on
    the run and lost every hold the desk puts on it: crest more than 5 ft from the DEM crest, crest not tied, downstream
    direction unknown, 911 points or their ground heights not looked up, pad estimated. Such a dam could read Low on the
    Screen step, the dashboard, the report and in dam.json, and "Clearly trivial" in the triage. It now reads Review with
    the run's class beside it, for example *Review (crest does not match the DEM; High on the imported run)*. Expect some
    dams with a run to go from a class to Review.
  - *Structures a later flood reaches are screened.* On a dam picked from a list, the Flood step looked the structures up
    once (ND 911 address points, or NSI structures in other states) and never again. It now adds the ones that a terrain
    layer, a changed input or an imported run reaches later, and looks them up again when the flood outgrows the saved
    box. Until they are on the record the screen holds at Review with the count (a High stays High). A structure you
    remove stays out. A record saved before this version does not know what was removed, so the desk asks you to add the
    missing ones or leave them out, all together or one at a time.
  - *A run of record is tested against its own flood.* While its rasters are not loaded, another run is loaded over it, or
    it gives no flood strip below the dam, the screen holds at Review and says which. Once its flood was tested and
    nothing is missing the record remembers that. It forgets it when a later test finds structures missing, when the
    points are looked up again and bring a structure the run was not tested with, or when the dam point or the
    downstream direction changes. Until then a lookup for another flood still covers the area the run was checked in,
    so a house built there since is not missed. **An existing dam with an imported run reads Review until that run is
    imported once more.**
  - *An imported run is read at the house.* A home from a 911 or NSI point keeps its own location, so the run is read
    there and not where the desk's straight valley put the home; a wet house could read dry. A home with no saved
    location, or whose saved sample was read more than 10 m from the house, is unresolved and holds the screen at Review
    until the points are looked up or the run is imported again.
  - *Apply to this record, with another dam, starts clean.* The first dam's run, screening and Classify results,
    Structure Review rule and last outcome, flood-model dam point and cell size, starting pool, Manning's n, DEM check,
    rainfall, land cover, StreamStats peaks, crossings, river peak flow and typed raster paths stayed on the record, so the
    new dam was screened and run on them. They are now cleared or put back to the defaults, and the confirm box lists each
    one, with the structures, reach length and judgment-zone option it already cleared unsaid. It waits while a job runs
    for that record, and what is still on its way for the first dam is not saved: a lookup, the ground heights of its
    homes, a terrain layer, an automatic breach point, a run being imported, or the search for a run's rasters. *Import this run* refuses a run made before the record was
    filled. The New study wizard clears the river peak whichever way the second dam is picked, and its search box fills
    the new study only; it could write over another dam opened from the wizard. A dam whose NID ID was typed in lower case or with a space is no longer
    taken for another dam.
  - *Dams added by hand no longer share a folder.* Every dam whose NID box still said NEW had its storm and river studies,
    downloaded DEM and land cover written to one `NEW` folder, so a second dam's results replaced the first one's, and its
    run-time estimate read the first dam's last run. Each now uses its own record id. An old `dams/NEW` folder is left as
    it is and named in the log: run those dams again instead of taking results from it.
  - *A run imported twice at once is ready once.* Only the last import is kept. The other one could leave the screen at
    "the run is being read" until the run was imported again.
  - *Restore samples only adds.* A sample you changed stays, and the original is added beside it once as *(original
    sample)*. A sample that was renamed, or came from an earlier desk's file, is recognised.
  - `rationale.json`: `deskScreen.consistent` is true for a screen held at Review on the record itself. It read false,
    which looked like a fault in the screen.
- **Crest engine 2026.12.25, from damit: floods follow valley bends, and an empty receptor list is not Low.** Distance
  down the traced channel is measured along the channel, so the routed flood no longer nearly vanishes where a valley
  turns sharply (ND00199 on its test terrain: 5,893 to 6,289 ac; a straight valley moves about 0.2 ft at most). With no
  structure, road or railroad on the list the Screen step is held at "Review (no structures or roads listed)" and the
  triage reads "Uncertain: run it", not "Clearly trivial", because Crest does not look roads or railroads up: expect many
  more rural dams there. A list with structures but no road keeps its class and says roads were not checked. Saved
  terrain layers ask to be rebuilt. The accuracy envelope has not been re-scored.
- **ND00199 sample note: class of record wording.** The Screen note still said the class of record was "ND MEDIUM / TM11 Significant". It now matches the sample's class of record: ND MEDIUM, NID hazard Significant. The TM 11 judgment-zone wording in the same note is unchanged. A saved desk whose ND00199 note is still the old text is updated in place (store version 6); an edited note is kept.
- **Crest: ArcGIS lookups advance `resultOffset` by the records received, not by the requested page size (a service whose maxRecordCount is lower skipped the records between the two).** `fetchNd911` asked page n from `n * 2000` while continuing on a flagged short page, so a service limited to 1,000 rows lost records 1,000-1,999 of every page; `fetchPlss` had the same gap with a page of 1,000. Both now continue from the count received, and the too-many-pages message names the pages and records read. Port of DWR_Plugins 29cf3636 and 8ac0962a. Tests in `nd911.test.ts` and `plss.test.ts`. The 3DHP flowline fetch still advances by 2,000: `flowlines.ts` is shared engine core and must stay byte-identical with damit.
- **Crest first-dam setup (DWR_Plugins a233c294, #773).** One flooded area for a terrain layer: when that layer is the
  record, the dashboard, the guided setup, the report, the Study report, the saved Flood and Report pages and the batch
  table give its mapped area (0.1 ft or deeper), as the Flood step and the map do. Batch rows saved earlier keep their
  old, larger figure until the batch runs again. A saved page names where its area and depth come from, and the saved
  Flood page of a dam with an imported run gives the run's numbers and says whose strip the map draws; the map's legend
  no longer calls a loaded run's depths schematic. With an imported run and the crest, breach bottom or datum blank, the
  screen read Low on the dashboard, the Screen step and the reports; it now stays at *Review (elevations missing)*, and
  the Flood step and both reports show a dash, not zeros, for a flood that was not computed, and say when no structure
  was screened. A run without a velocity raster shows a dash for speed, not 0. The dashboard and the report name the deepest water
  in the valley apart from the depth at the deepest desk receptor. Starter receptors, the made-up ones a bundled sample
  or an older saved dam still carries, are marked *(sample seed)* on the Screen step, the dashboard and in both reports.
  The guided map shows North Dakota, and says so, until the dam has a location, typed or drawn; the guided Dam record
  card accepts a drawn one too. A dam.json or desk file without a crest opens with the crest and breach bottom blank,
  not 100 and 82 ft, and one without a year with the year blank. When the Flood step's drawing map cannot load, the
  rest of the desk stays usable.
- **Opening a desk file no longer fills in blank inputs.** A dam saved with its storage, length, height, drainage area,
  crest, breach bottom or year blank came back from *Save desk to file* / *Open desk file* (and from a dam.json) with
  placeholder numbers (200 ac-ft, 800 ft, 20 ft, 4 mi², 100 / 82 ft, this year), with no note and nothing listed as
  missing; a 22 ft dam with its storage, length and drainage blank went from a 1,779 to an 8,042 cfs peak. Blank inputs
  now come back blank, and the ones a run needs (height, storage, length, crest, breach bottom, datum) stay on the
  missing list. A dam.json that does not state a datum, or says its elevations were never tied, opened as NAVD88 and now
  opens with the datum blank and a note. A value the desk cannot use gets a note, and so do a breach bottom worked out
  as the crest minus the height and a crest the Runner estimated from the DEM. A dam whose location was cleared, or that has StreamStats peaks, is no longer added a
  second time, and the StreamStats citation is kept. A dam opened with an earlier build keeps the numbers it was given
  then: check height, storage, length, drainage, year, crest, breach bottom and datum on such records.
- **Adversarial audit fixes (2026-12-19, issues #75-#82).** New study: Escape in the dam search closes its suggestion
  list (or stays with the text field) instead of cancelling the wizard and deleting the draft record. Dashboard: the
  *Acknowledge and continue* gate on a critical volume flag is per dam, so acknowledging one dam no longer opens
  another dam's impacts table, and every dam acknowledged in the session stays acknowledged when it is opened again;
  a previous dam's Runner-run overlay no longer stays on the map of a dam with no loaded run. Jobs: one failed poll of
  a running job no longer ends it as "lost contact" (and with it the Run chain and the saving of its results); the
  desk retries for 30 s first, while an answer it cannot read still stops the job at once and says so (no claim of a
  lost contact). Desk server: `GET /api/review/depth` serves the typed depth raster only from inside the work
  folders, like every other served file, and refuses one outside them with a message naming the folders and
  `DAMIT_WORK_ROOTS`; the streams-and-crossings cache recomputes the channel width from the drainage area known now
  instead of freezing the first call's; *Import this run* fetches a listed raster whose on-disk name differs in case;
  GeoPackage geometries with Z / M values are placed at their real coordinates (fixed 16-byte stride before). No
  result changes.
- **Supply-chain hygiene in CI.** `damit.lock` pins the damit release the desk is tested against (v0.14.0): the Boann
  on Windows call, `damit_ref` and the sparse checkout in `test.yml` all use that commit, and the `damit-lock` job fails
  when they disagree with the lock or the tag moves. Actions are pinned to commit SHAs, and every workflow has a
  `permissions:` block. New: Dependabot (actions, npm, pip), a security scan workflow (bandit, semgrep, npm audit,
  gitleaks), OpenSSF Scorecard, and a weekly release-lag warning when `main` is over 30 commits ahead of the latest
  release. The daily engine-core source check still compares against damit `main` on purpose.

- **Streams and road-crossing checks (New study phase 2).** *Find streams and crossings* in the study Inputs reaches
  USGS 3DHP flowlines (the mapped channels, with stream order) and Census TIGER/Line roads once, and keeps them on the
  record. Two amber checks follow, for every study type: the main channel's estimated bankfull width (Bieger et al. 2015
  from the drainage area, not surveyed) against the grid cell, offering finer cells when a cell is wider than half the
  channel; and the road crossings over a mapped stream, each one a culvert the modeller must confirm or the road ponds
  the flood behind it (a solid fill). The study report adds a *Streams & crossings* row and a crossings table. Records
  keep `crossings`; `GET /api/crossings`. The desk does not carry culvert sizes. No result changes.
- **StreamStats peak flows for river studies.** *Peak flows from USGS StreamStats* in the river settings delineates
  the basin at the dam and lists the regional-regression floods (2-year to 500-year, with standard errors); *Use*
  sets the study's peak and records where it came from for the study report. Out-of-range basin characteristics are
  flagged. Records keep `streamstats`.
- **River-flood studies (New study phase 2, river type).** *River flood (inflow hydrograph)* is no longer "Not yet":
  enter the peak flow, time to peak and base flow; Run sends a flood with the NRCS unit-hydrograph shape in at the
  lowest ground within 150 m of the dam (the outlet channel, no breach) and runs it down the valley with Boann (ACC,
  or FV1 on Final). The Runner's Depth / Velocity / WSE / Arrival rasters land in `<work>/dams/<id>/river/` for
  *Import this run*. Checks: DEM and peak flow. The study report lists the flood. No result changes for other studies.
- **Design-storm studies (New study phase 2, storm type).** *Design storm (rain on the grid)* is no longer "Not yet":
  pick the duration (6 h to 3 days), recurrence interval (10 to 1000 yr) and losses (SCS curve number from the land
  cover and one hydrologic soil group, or none). Run builds the Atlas 14 storm at the dam (alternating blocks), runs it
  on the whole DEM with Boann (ACC, or FV1 on Final) with curve-number losses, and writes the Runner's Depth /
  Velocity / WSE / Arrival rasters to `<work>/dams/<id>/storm/` for *Import this run*. New storm checks: DEM and Atlas
  14 rainfall needed; warnings when the DEM is smaller than the drainage area, losses are off, or there is no land
  cover. The study report lists the storm. Needs Boann 11.2.0 or later in the plugins (or `DAMIT_BOANN_HOME`). No
  result changes for dam-break studies. See `app/docs/new-study.md`.
- **New study inputs the desk loads for you (New study phase 2, first part).** The wizard's Inputs step, and a new
  *Inputs* section in the run panel, now load the inputs: **Download DEM…** for the study area (the existing dialog);
  **land cover** (NLCD 2021, 30 m, from MRLC, for the DEM's area, else the drawn downstream area, else 15 mi round the
  dam), which the Runner turns into Manning's n with its own NLCD table when *Use land-cover roughness* is on
  (`manning.nlcd` on the runner CLI, `NLCD_RASTER` on ndbreach:rundam; off or missing = one n, as before, with a
  warning when the file is gone); and **NOAA Atlas 14 rainfall** at the dam (1 h to 3 days, 10 to 1000 yr, cached).
  The Checks step and the run panel show a **run-time estimate** from past runs on this computer, kept apart by
  Boann solver and cell size so a 10 m screen and a 4 m final are not mixed. The study report lists the flood model's
  roughness and the rainfall table. Records keep `landcover` and `rainfall`. No result changes unless land-cover
  roughness is switched on.
- **One-click study report (PDF).** *Study report (PDF)* on the Report step writes `<nid>_study_report.pdf` (Letter
  portrait, the desk's own PDF writer, works offline): the study and dial position, every input with where it came
  from (NID, ND DWR, DEM, entered, edited), the breach and datum assumptions, the pre-run checks, a map (the first map
  on screen, else a location sketch of the dam, its downstream area and the structures by depth), the results of
  record, the wet structures and roads (deepest first, first 40) and what set the class, mass balance (water at the
  grid edge; the run's volume error is not in the imported rasters yet, and the report says so), and the engine's
  validation summary. Every page carries the "not an official class" line. See `app/docs/new-study.md`.
- **New study wizard and the accuracy dial (Boann complete-program review 2026-12-07).** *New study* in the header (and
  the command palette) asks what you are modelling (sunny-day or PMF dam break; design storm and river flood are listed
  as not yet runnable), which dam (click it on the map: the nearest listed dam within 1.5 km, else the clicked point;
  or search), how sure it must be, shows what the desk loads, and runs the pre-run checks. The dial: **Screen** = Boann
  ACC on 10 m, **Everyday** = ACC on 4 m, **Final** = FV1 on 4 m (DWR PR #658 presets). The run panel leads with the
  same dial; engine, solver, purpose and cell size moved under *Advanced*. A wizard-made record gets a **Study** row in
  the readiness list that disables Run while a check is red (storm/river, no or swapped location, dam point over
  150 m off the dam line, DEM without a CRS, downstream area past the DEM, cells wider than the breach on Final).
  Records keep the study (`study` in desk files). No result changes for existing records. See `app/docs/new-study.md`.
- **NGVD29 to NAVD88 shift outside North Dakota (fix).** The desk server's `/api/vertcon` asked pyproj to transform
  `EPSG:5102` to `EPSG:5103`. Those are datum codes, not coordinate systems, so every call failed (and the packaged
  desk has no pyproj): a dam in North Dakota fell back to the bundled ND grid, a dam anywhere else got no shift and
  its screen stayed at Review with the crest marked unconverted. The desk now ships NOAA's VERTCON grid for the lower
  48 states (`damit_desktop/vertcon_conus.bin`, 1 MB, public domain; `tools/make_vertcon_conus.py` writes it from
  PROJ-data's three grids) and reads it without pyproj; values match PROJ within 0.05 mm at 20,000 random points.
  Outside the grid (Alaska, Hawaii, open sea) the endpoint answers 404 and the engine behaves as before. North Dakota
  values do not change.
- **Recommended Boann settings (2026-12-07 Boann settings review).** ND profile: Run the flood model starts on 4 m
  cells, the DWR Runner's own since 3.136.0 (Boann fast on 4 m is the everyday run); the DamIT profile keeps 10 m. The
  Final purpose now accepts Boann's shock-capturing solver (FV1) beside LISFLOOD-FP and the ANUGA tier. The retired
  sub-grid channel solver is no longer offered (its DWR Runner option was relabelled "Retired", so choosing it stopped
  the run); a saved "subgrid" choice runs fast.
- **Release workflow.** A tag `vX.Y.Z` (matching `app/package.json` and a `## X.Y.Z` heading here) runs every
  check and publishes a GitHub Release with `damit-desk-X.Y.Z.zip` and `SHA256SUMS`; that changelog section is the
  release text. Run by hand it makes a draft. No desk behaviour changes.
- **Release workflow, least privilege.** The workflow token is read-only; only the release job may write
  (`contents: write`), so the test jobs and the damit workflow they call cannot. The third-party release action is
  pinned to a commit (softprops/action-gh-release v2.6.2). `test.yml` declares `contents: read` too.
- **Batch CSV: data-gap columns and a review list.** Three new columns at the end of the batch CSV (existing columns
  keep their place): `nid_hazard` (as reported; never a screen input), `data_gaps` (what the inventory left blank or
  stood in for: no location / height / storage, length assumed, storage = normal (no max), storage = DWR max pool,
  hazard undetermined) and `review_missing_data` (yes for a High / Significant / 500 ac-ft-or-more structure that
  cannot be screened). `scripts/batch-dams.mjs` also writes `data-gaps-review.csv`: every structure of the loaded
  inventory, not only the selection, that is High / Significant / large but has no location, height or storage, High
  first. Rows written by an older batch.jsonl leave the new columns blank. No screen result changes.
- **Batch: one dam length for the line and the breach.** When the inventory has no dam length (307 of the 948 ND NID
  main dams), the batch drew the synthesized dam line 600 ft long but left the record's length blank, so the engine
  used its own 100 ft fallback and capped the breach width at 100 ft, lowering the peak flow. The assumed 600 ft is now
  written into the record (`ASSUMED_LENGTH_FT`), so the line and the breach cap agree, and the record's note says the
  length was assumed. Peak flows can go up on dams whose breach equation gives a width over 100 ft. Desk picks with a
  typed length are unchanged.
- **Storage: DWR max pool when the NID has no usable Max Storage** (North Dakota profile). When the NID's Max Storage is
  blank, or below its Normal Storage (so V fell back to the Normal Storage), and DWR's Dams layer gives a larger
  max-pool storage (`max_pool_v`), V is now the DWR value, with DWR provenance and a chip that says so. A smaller DWR
  value is ignored, so V never goes down. Applies to the ND dam picker, the record prefill and the ND batch list. In the
  current bundles this moves V on 6 NID dams, among them ND00567 (86 -> 400 ac-ft) and ND00153 (448 -> 745 ac-ft, now
  over the 500 ac-ft large-flood line). The US (NID-only) path is unchanged.

## 0.2.0 (2026-11-27)

New: the class's "why" travels with it. No class result changes.

- **Export rationale…** writes `<nid>_rationale.json` (schema version 1, `app/docs/rationale.md`): the algorithm,
  jurisdiction preset, status (current, incomplete, out of date, needs a ruling), the receptors and criteria that
  drove the class, the desk screen's own drivers, the DEM path and SHA-256, the flood run of record with its Runner /
  Boann versions, and the app and engine versions. On the class banner and in the Report's Export panel.
- **Class banner** above every desk tab: the class for the chosen jurisdiction with its caveats (INCOMPLETE, out of
  date, needs a ruling) and what it rests on. It reuses the Report lead's state; it decides nothing itself.
- **Receptor inspector** on the Dashboard: click a receptor dot to see its depth, velocity, ACER TM 11 chart and zone
  boundaries, the class it supports, and what it does to the class. Dots the class rests on are drawn larger.
- **Which receptors drove the class** (`class-drivers.ts`): the desk server now keeps **every** receptor id of
  damit:classify's driving hits (`receptorIds`) and of every stored hit (it kept a count, and the first five ids per
  hit), and every driving hit (it kept the first eight). Reviewers get the full list. Older results fall back to the
  stored hits at the top class and say when their list is incomplete.
- Desk server: `GET /api/dem/digest` (reads only the chosen DEM). It gives the SHA-256, size and modified time.
  - A file over the 2 GB hashing limit keeps its path, size and modified time (`fingerprint: "size and modified
    time"`), so it stays traceable.
  - A `.vrt`'s tiles are hashed too, each under the same rule (`terrain.tiles`). Relative paths are resolved against
    the `.vrt`'s folder.
  - Hashes are cached per file version in `dem-digests.json` beside the settings file.

Why 0.2.0 and not 0.1.7: a new export format, a new server endpoint and three new UI surfaces. That is a feature
release, and the minor number tells a reader of a rationale file which desk could have written it.
