# New study wizard and the accuracy dial

From the Boann complete-program review (2026-12-07), section "Making it usable by novices". PierreD's answers the same
day: Desk wizard and a separate Boann app; users are ND staff and consultants **and** the public and other states, so
the guard rails are strict; new physics follows the clean-room rule.

A novice answers plain questions and the desk picks the engine, solver and grid. Solver names stay under **Advanced**
in the run panel.

## What is built (phase 1)

**New study** (header button, or the command palette's *New study…*) opens a five-step wizard:

1. **What are you modelling?** Dam break, sunny day (piping); dam break, flood / PMF (overtopping); design storm;
   river flood. The last two are listed with *Not yet* and cannot be picked past this step (see phase 2).
2. **Which dam?** Click it on the map: from zoom 10 the listed dams show as dots (NID, plus DWR dams in the North
   Dakota profile); a click picks the nearest listed dam within 1.5 km, else the clicked point becomes a new dam's
   location. *Search by name or NID ID* opens the usual picker. The study is a new record from here on; Cancel removes
   it again.
3. **How sure must it be?** The accuracy dial:

   | Position | Engine | Cells | Purpose |
   |---|---|---|---|
   | Screen | Boann ACC (local inertial) | 10 m | screening |
   | Everyday | Boann ACC | 4 m | screening |
   | Final | Boann FV1 (shock-capturing) | 4 m (2 m where it fits) | final |

   The same presets as `boann init --preset` (DWR_Plugins PR #658) and the desk's recommended settings (PR #43).
4. **Inputs.** What the desk loads for the study: terrain (your DEM or 3DEP), buildings (ND 911 or NSI), Manning's n,
   crossings, the breach, the engine. Said plainly where an input is not automatic yet.
5. **Checks.** The pre-run checks, then **Create study**: the record gets the study, the template's failure mode and
   the dial's engine, solver and cell size, and the run panel opens.

**The run panel** leads with the same dial; the engine, solver, purpose, cell size and the rest moved under
*Advanced* (open by itself when the settings match no dial position: *Custom*). A record made by the wizard gets a
**Study** row in the readiness list; while it is red, Run is disabled.

**Pre-run checks** (`src/lib/crest/study.ts`, red stops Run, amber warns):

| Check | Tone |
|---|---|
| Study type the desk cannot run yet (storm, river) | red |
| No location, or latitude and longitude swapped | red |
| Dam point more than 150 m from the drawn dam line | red |
| DEM with no coordinate system | red |
| Drawn downstream area runs past the DEM | red |
| Cells wider than the breach bottom | amber; red on Final (offers a finer cell) |
| Over 50 million cells in the drawn downstream area | amber (offers Screen) |
| Failure mode changed away from the study template | amber |

They add to the run panel's own rows (engines, dam inputs, terrain, datum and DEM units for Final, work folder).

## Phases

| Phase | Contents | Done when |
|---|---|---|
| 1 (this PR) | Wizard, accuracy dial, Study checks that stop Run | A new user sets up Absaraka or Soukup without opening Advanced |
| 2 | Inputs loaded for the user: DEM download for the study area without the dialog, NLCD land cover → Manning's n raster, NBI / SARP / USGS crossings sent to the run (with sizes where NBI has them), Atlas 14 rainfall at the dam; storm and river study types wired to the Runner / Boann (rain grid with losses, inflow hydrograph); run-time estimate from past jobs on this computer (jobtimes.py); cell vs main-channel-width check from NHD flowlines; missing-culvert-at-road-fill check | A design-storm study and a river study run end to end from the wizard |
| 3 (built) | One-click PDF report: inputs, assumptions, checks passed, maps, affected structures and roads, mass balance, the validation summary | A reviewer gets one PDF per study |

### Phase 2, first part (built)

- *Inputs* (wizard step 4 and the run panel): Download DEM… for the study area; land cover (NLCD 2021 from the MRLC
  WCS in its own EPSG:5070 30 m grid, `desktop/damit_desktop/landcover.py`, job `POST /api/landcover/download`) with a
  *Use land-cover roughness* switch that sends it to the Runner (`manning.nlcd` / `NLCD_RASTER`; the Runner's NLCD
  table gives the n); NOAA Atlas 14 at the dam (`rainfall.py`, `GET /api/rainfall`, cached in the settings folder).
- Run-time estimate (`GET /api/estimate`, `jobtimes.py`): what the same kind of run took on this computer, by Boann
  solver and cell size (`variant`), else other settings and it says so; nothing is guessed from the dam's size.
- Study report: flood model roughness and the rainfall table in *Inputs*.

### Phase 2, design-storm studies (built)

- *Design storm (rain on the grid)* is runnable. The wizard's Inputs step (and the run panel, for a storm study) asks
  for the storm: duration (6 h to 3 days), recurrence interval (10 to 1000 yr, with the Atlas 14 depth shown), losses
  (SCS curve number, or none) and one hydrologic soil group for the area; a curve number where no land cover is
  downloaded (default 80).
- Storm checks (red stops Run): a DEM on this computer, Atlas 14 rainfall at the dam with that duration and interval;
  warnings when the DEM covers less than the dam's drainage area (rain falls only on the DEM, so upstream water is
  missing), when losses are off, and when there is no land cover (one curve number everywhere).
- Run starts the `storm` job (`POST /api/storm`, `desktop/damit_desktop/storm.py`) instead of the dam-break chain:
  an alternating-block hyetograph from the Atlas 14 table (log-log between durations, 15 min blocks, peak in the
  middle) written as a Boann `.rain` file; `storm_case.py` (run with the plugins' QGIS Python, which has GDAL) warps
  the DEM to NAD83 / UTM at the study's cell size (feet → metres), sets free edges all round, warps NLCD for the curve
  numbers (`boann losses cn`, TR-55 table) and land-cover n when switched on, writes `case.toml` and runs
  `boann run` (ACC, or FV1 on Final) until 12 h after the rain stops. Outputs go to `<work>/dams/<id>/storm/` under the
  Runner's names and units (`Depth (Max).tif` ft, `Velocity (Max).tif` ft/s, `WSE (Max).tif` ft, `Arrival Time.tif`
  h), so *Import this run* loads them into Results. Boann is found in the plugins (DamSafety_Core / damit_runner), or
  `DAMIT_BOANN_HOME`.
- Study report: a *Design storm* row (the storm, its Atlas 14 depth and the losses).
- Not yet: Green-Ampt losses, soil groups from SSURGO, PMP storms, inflow from upstream of the DEM, classify on a storm
  result.

### Phase 2, river-flood studies (built)

- *River flood (inflow hydrograph)* is runnable. The wizard's Inputs step (and the run panel) asks for the peak flow
  above base (cfs), the time to peak (h) and a base flow. The hydrograph has the gamma-function shape of the NRCS
  dimensionless unit hydrograph, q/qp = (t/tp · e^(1 − t/tp))^3.7 (NEH 630 ch. 16), until it is under 1 % of its peak,
  then base flow. Its volume is about 1.33 × peak × time to peak.
- The flood goes in at one point: the lowest ground within 150 m of the dam point (the outlet channel at the toe, not
  the reservoir surface), as a Boann `P x y QVAR inflow` line with a `.bdy` series in m²/s over the cell width. The dam
  does not breach: this is the non-breach (or spillway) flood down the valley. The run goes on 6 h after the flood.
- Checks: a DEM on this computer and a peak flow (red); the dam-break record gaps do not stop it.
- Run starts the `river` job (`POST /api/river`, `storm.run_river`), with the same helper as the storm study
  (`storm_case.py`, `"kind": "river"`); outputs in `<work>/dams/<id>/river/` under the Runner's names, for *Import this
  run*. Cloud check: 3,000 cfs at 2 h on 20 m cells, inflow volume in Boann's mass file within 0.1 % of the hydrograph.
- *Peak flows from USGS StreamStats* (river settings): the desk runs USGS's own StreamStats workflow at the dam
  (`desktop/damit_desktop/streamstats.py`, `GET /api/streamstats`, cached): delineate the basin (ss-delineate), the
  regression regions (NSS), the peak-flow scenario and the basin characteristics it needs (ss-hydro), then the
  estimates (NSS, area-weighted where the basin spans regions). The 50 % to 0.2 % AEP floods are listed with their
  standard errors; *Use* sets the peak (the whole flow, so the flood above base is the StreamStats peak less the base
  flow) and the peak's source, which the report names. Characteristics outside an equation's range are flagged. They
  are estimates for an unregulated site, not a design flow. The state is ND on the ND desk, else the NID ID's letters.
  Swan Buffalo 12 (ND00199): basin 16.6 mi², 100-year 847 cfs (±55 %), ND Peak Region C (SIR 2015-5096).
- Not yet: the reservoir routed through the spillway (level-pool), inflow at the DEM's upstream edge.

### Phase 2, streams and road-crossing checks (built)

- *Streams & crossings* (wizard Inputs step and the run panel, `StudyInputs.tsx`): *Find streams and crossings* reaches
  two national services once, on the button, and keeps the result on the record (`desktop/damit_desktop/crossings.py`,
  `GET /api/crossings`, cached in the settings folder):
  - USGS 3D Hydrography Program (3DHP) flowlines — the mapped channels, with Strahler stream order. The nearest channel
    to the dam is reported as the main channel (its order and name).
  - Census TIGER/Line roads (local, secondary, primary). Where a road line crosses a stream line in the study area, that
    is a road crossing, listed nearest the dam first with the road and stream names.
- Two study checks (`channelChecks` in `study.ts`), amber, shown for every study type once streams are fetched:
  - *Channel width*: the main channel's estimated bankfull width (from the drainage area, Bieger et al. 2015 regional
    hydraulic-geometry regression, not a surveyed width) against the grid cell. When a cell spans fewer than two channel
    widths the flood spreads wide instead of staying in-channel; a finer cell is offered.
  - *Road crossings (missing culverts)*: the model treats each road as a solid fill unless a culvert or bridge is cut
    there, so the flood can pond behind it (the Casselton embankment problem). Each crossing is flagged to confirm a
    culvert; the desk does not carry culvert sizes.
- Study report: a *Streams & crossings* summary row and, when there are crossings, a table (road, stream, distance from
  the dam) with the solid-fill caution.
- Not yet: crossings with sizes sent by the desk to the run. The ND Runner already reads the offline pack's SARP / USGS
  crossings itself; NBI bridge/culvert sizes are fetched on the user's machine at classify time (geo.dot.gov is not
  reachable from the desk's quick-estimate path), so wiring sized crossings into the run is a Runner-coupled follow-up.

Phase 2 depends on engine work in DWR_Plugins / boann (infiltration losses, inflow boundary on the desk's run route);
those are their own PRs and follow the clean-room rule.

## Study report (phase 3)

*Study report (PDF)* on the Report step (`src/components/crest/StudyReport.tsx`, layout in
`src/lib/crest/study-report.ts`) writes one Letter-portrait PDF:

1. Study: type, dial position, run settings, location.
2. Inputs and where each came from (NID, ND DWR, DEM, entered, edited).
3. Assumptions: breach geometry and timing, starting pool and head, peak outflow and the Froehlich check, datum rule,
   one Manning's n, the breach notes.
4. Pre-run checks (passed, warnings, not passed) and the desk's review flags.
5. Map: the first Leaflet map on screen, captured like *Save view as PDF*; else a plain location sketch (dam, dam
   line, downstream area, structures and roads with a mapped point, wet ones by depth with the deepest ten named);
   else a line saying there is none.
6. Results of record (the imported run, or the desk estimate, said so).
7. Wet structures and roads, deepest first (first 40), what set the suggested class, items needing an engineer's call.
8. Mass balance: whether water reached the grid edge. The run's own volume error is not in the rasters the desk
   imports; reading the Runner's run report is a follow-up.
9. The engine's validation summary (benchmark checks, not a guarantee for the dam).
