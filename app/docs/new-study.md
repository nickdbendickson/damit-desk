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

Still to do in phase 2: crossings with sizes sent by the desk (the ND Runner already reads the pack's SARP / USGS
crossings itself), cell vs channel-width and missing-culvert checks (NHD), storm and river study types.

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
