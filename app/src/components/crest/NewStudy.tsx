/**
 * New study wizard (Boann complete-program review 2026-12-07, "Making it usable by novices"): what are you modelling,
 * which dam (click it on the map or search), how sure must it be (the accuracy dial), what the desk loads for you, and
 * the pre-run checks. "Create study" writes the study, the template's failure mode and the dial's engine, solver and
 * cell size on a new record, then opens the run panel, where the same checks (the Study row) stop Run while one is red.
 * The rules are in src/lib/crest/study.ts.
 */
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";

import { NdDamPicker } from "./NdDamPicker";
import { NidDamPicker } from "./NidDamPicker";
import { RiverSettings } from "./RiverSettings";
import { StormSettings } from "./StormSettings";
import { RunEstimateLine, StudyInputs } from "./StudyInputs";
import { useDemCheck, useDemSource } from "./use-run-setup";
import { runBlockers } from "@/lib/crest/checklist";
import { analyze } from "@/lib/crest/engine";
import { prefillPatch as ndPrefill } from "@/lib/crest/nd-dams";
import { prefillPatch as nidPrefill } from "@/lib/crest/nid-dams";
import { useProfile } from "@/lib/crest/profile";
import { wizardAfterPick } from "@/lib/crest/refill";
import { runTimeKey } from "@/lib/crest/run-jobs";
import { aoiBox } from "@/lib/crest/run-setup";
import { setRunFields } from "@/lib/crest/run-store";
import { applyDefaults } from "@/lib/crest/settings";
import { sharedNow } from "@/lib/crest/settings-store";
import { emptyDam } from "@/lib/crest/samples";
import { useDesk } from "@/lib/crest/store";
import {
  ACCURACIES,
  ACCURACY_PRESETS,
  accuracyPatch,
  DEFAULT_RIVER,
  DEFAULT_STORM,
  nearestDam,
  refillDefaults,
  STUDY_TEMPLATES,
  STUDY_TYPES,
  studyChecks,
  studyRecordPatch,
  WIZARD_STEPS,
  wizardEscapeCancels,
  wizardNextBlocked,
  type Accuracy,
  type RiverChoice,
  type StormChoice,
  type StudyChoice,
  type StudyType,
  type WizardStep,
} from "@/lib/crest/study";
import { useNdData } from "@/lib/crest/use-nd-data";
import { useNidData } from "@/lib/crest/use-nid-data";

const StudyDamMap = lazy(() => import("./StudyDamMap").then((m) => ({ default: m.StudyDamMap })));

const btn = "inline-flex h-10 items-center rounded-sm border px-4 text-sm disabled:cursor-not-allowed disabled:opacity-50";
const TONE_CLS = { red: "text-flag-red", amber: "text-amber", green: "text-ink" } as const;
const TONE_MARK = { red: "✕", amber: "!", green: "✓" } as const;

/** The three-position accuracy dial (also on the run panel, above Advanced). */
export function AccuracyDial({ value, onChange, name }: { value: Accuracy | "custom"; onChange: (a: Accuracy) => void; name: string }) {
  return (
    <fieldset data-testid="accuracy-dial">
      <legend className="text-sm font-medium">How sure must it be?</legend>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        {ACCURACIES.map((a) => {
          const p = ACCURACY_PRESETS[a];
          const on = value === a;
          return (
            <label
              key={a}
              className={"flex cursor-pointer flex-col gap-1 rounded-sm border p-3 text-sm " + (on ? "border-water bg-sand" : "border-line bg-paper")}
              data-testid={`accuracy-${a}`}
            >
              <span className="flex items-center gap-2 font-semibold">
                <input type="radio" name={name} checked={on} onChange={() => onChange(a)} />
                {p.label}
              </span>
              <span className="text-ink">{p.plain}</span>
              <span className="text-xs text-muted">{p.detail}</span>
            </label>
          );
        })}
      </div>
      {value === "custom" ? (
        <p className="mt-1 text-xs text-muted" data-testid="accuracy-custom">
          Custom: the settings under Advanced match none of the three. Pick one to go back to a recommended setup.
        </p>
      ) : null}
    </fieldset>
  );
}

export function NewStudyWizard({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const ids = useId();
  const profile = useProfile((s) => s.profile);
  const dams = useDesk((s) => s.dams);
  const addDam = useDesk((s) => s.addDam);
  const updateDam = useDesk((s) => s.updateDam);
  const setDams = useDesk((s) => s.setDams);
  const select = useDesk((s) => s.select);
  const [prevActive] = useState(() => useDesk.getState().activeId);
  const [step, setStep] = useState<WizardStep>("type");
  const [type, setType] = useState<StudyType | null>(null);
  const [accuracy, setAccuracy] = useState<Accuracy>("everyday");
  const [storm, setStorm] = useState<StormChoice>(() => ({ ...DEFAULT_STORM }));
  const [river, setRiver] = useState<RiverChoice>(() => ({ ...DEFAULT_RIVER }));
  const [draftId, setDraftId] = useState<string | null>(null);
  const [pickedNid, setPickedNid] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const nd = profile === "nd";
  const { data: ndData } = useNdData(nd && step === "dam");
  const { data: nidData } = useNidData(!nd && step === "dam");
  const listDams = useMemo(() => (nd ? (ndData?.dams ?? []) : (nidData?.dams ?? [])), [nd, ndData, nidData]);
  const dam = draftId ? (dams.find((d) => d.id === draftId) ?? null) : null;
  const analysis = useMemo(() => (dam ? analyze(dam) : null), [dam]);
  const demState = useDemSource();
  const demPath = demState?.kind === "local" ? demState.path : null;
  const demCheck = useDemCheck(step === "checks" ? demPath : null, dam?.lat, dam?.lon, analysis && Number.isFinite(analysis.datum.crestNavdFt) ? analysis.datum.crestNavdFt : null);
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => dialog.current?.focus(), [step]);

  const i = WIZARD_STEPS.findIndex((s) => s.key === step);
  const blocked = wizardNextBlocked(step, { type, dam });

  const goNext = () => {
    if (blocked) return;
    const next = WIZARD_STEPS[i + 1]?.key;
    if (!next) return;
    if (next === "dam" && !draftId) {
      // The study is a new record from the start, so the search box (which fills the active record) fills it.
      const d = applyDefaults(emptyDam(), sharedNow().values);
      addDam(d);
      setDraftId(d.id);
    }
    setStep(next);
  };

  const cancel = () => {
    // A record the wizard made and nothing was finished on goes away again; an existing dam is never removed.
    if (draftId) {
      const rest = useDesk.getState().dams.filter((d) => d.id !== draftId);
      if (rest.length) {
        setDams(rest, prevActive);
        select(rest.some((d) => d.id === prevActive) ? prevActive : rest[0].id);
      }
    }
    onClose();
  };

  /**
   * After a dam was filled into the draft, on the map (pickNid) or through the search box (the pickers' "Apply to
   * this record"). Another dam than the draft was: what the Inputs step loaded for the first one is cleared by the
   * patch (refill.ts otherDamReset), and the river's peak flow, which is in the wizard's own state until Create
   * study, goes here, with a note that says so (refill.ts wizardAfterPick).
   */
  const afterPick = (p: { nid: string; name?: string | null; otherNames?: string | null }, otherDam: boolean) => {
    const next = wizardAfterPick(river, p, { otherDam, list: nd ? "NID and DWR lists" : "NID", riverStudy: type === "river" });
    setRiver(next.river);
    setPickedNid(p.nid);
    setNote(next.note);
  };

  const pickNid = (nid: string) => {
    if (!dam) return;
    const p = nd ? ndData?.dams.find((d) => d.nid === nid) : nidData?.dams.find((d) => d.nid === nid);
    if (!p) return;
    // The draft keeps the shared defaults it started from (goNext), whichever dam is picked and however often.
    const fresh = refillDefaults(applyDefaults(emptyDam(), sharedNow().values), dam);
    const filled = nd && ndData ? ndPrefill(p, ndData, dam, fresh) : nidData ? nidPrefill(p, nidData, dam, fresh) : null;
    if (!filled) return;
    updateDam(dam.id, filled.patch);
    afterPick(p, filled.otherDam);
  };

  const onMapClick = (lat: number, lon: number) => {
    if (!dam) return;
    const near = nearestDam(listDams, lat, lon);
    if (near) return pickNid(near.dam.nid);
    updateDam(dam.id, { lat, lon });
    setPickedNid(null);
    setNote(`No listed dam within 1.5 km: the clicked point (${lat}, ${lon}) is the dam's location. Fill height, storage and length on the Record step.`);
  };

  const finish = () => {
    if (!dam || !type) return;
    const s: StudyChoice = { type, accuracy, createdUtc: new Date().toISOString(), ...(type === "storm" ? { storm } : {}), ...(type === "river" ? { river } : {}) };
    updateDam(dam.id, studyRecordPatch(dam, s));
    setRunFields(dam.id, accuracyPatch(accuracy).fields);
    select(dam.id);
    onDone();
  };

  const checks = useMemo(
    // Checked as Create study will leave the record: with the template's failure mode already on it.
    () => (dam && type ? studyChecks({ dam: { ...dam, failureMode: STUDY_TEMPLATES[type].failureMode ?? dam.failureMode }, study: { type, accuracy, storm, river }, analysis, cellM: ACCURACY_PRESETS[accuracy].cellM, demCheck, aoi: aoiBox(dam) }) : []),
    [dam, type, accuracy, storm, river, analysis, demCheck],
  );
  // A storm or river study has no breach, so the dam-break record gaps (crest, streambed, datum) do not stop it.
  const recordGaps = useMemo(() => (dam && type !== "storm" && type !== "river" ? runBlockers(dam) : []), [dam, type]);
  const at: [number, number] | null = dam?.lat != null && dam?.lon != null && Number.isFinite(dam.lat) && Number.isFinite(dam.lon) ? [dam.lat, dam.lon] : null;

  return (
    <div className="fixed inset-0 z-[2000] flex items-start justify-center overflow-y-auto bg-black/40 px-4 py-[6vh]" data-testid="new-study-backdrop">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${ids}-title`}
        tabIndex={-1}
        className="w-full max-w-3xl rounded-md border border-line bg-card p-4 text-ink shadow-xl outline-none"
        onKeyDown={(e) => wizardEscapeCancels(e) && cancel()}
        data-testid="new-study"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id={`${ids}-title`} className="text-lg">
            New study
          </h2>
          <button type="button" className="text-muted" onClick={cancel} aria-label="Close">
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
        <ol className="mt-2 flex flex-wrap gap-2 text-xs" aria-label="Steps">
          {WIZARD_STEPS.map((s, j) => (
            <li key={s.key} className={"rounded-full px-2 py-0.5 " + (j === i ? "bg-water text-card" : j < i ? "bg-sand text-ink" : "border border-line text-muted")} aria-current={j === i ? "step" : undefined}>
              {j + 1}. {s.label}
            </li>
          ))}
        </ol>

        <div className="mt-4 min-h-[12rem]">
          {step === "type" ? (
            <fieldset data-testid="study-types">
              <legend className="text-sm font-medium">What are you modelling?</legend>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {STUDY_TYPES.map((t) => {
                  const tpl = STUDY_TEMPLATES[t];
                  const on = type === t;
                  return (
                    <label key={t} className={"flex cursor-pointer flex-col gap-1 rounded-sm border p-3 text-sm " + (on ? "border-water bg-sand" : "border-line bg-paper")} data-testid={`study-type-${t}`}>
                      <span className="flex items-center gap-2 font-semibold">
                        <input type="radio" name={`${ids}-type`} checked={on} onChange={() => setType(t)} />
                        {tpl.label}
                        {tpl.notYet ? <span className="rounded-full bg-sand px-1.5 text-[10px] font-semibold text-muted">Not yet</span> : null}
                      </span>
                      <span>{tpl.plain}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ) : null}

          {step === "dam" && dam ? (
            <div className="grid gap-3" data-testid="study-dam">
              <p className="text-sm font-medium">Which dam? Click it on the map (zoom in to see the listed dams), or search below.</p>
              <Suspense fallback={<p className="text-sm text-muted">Opening the map…</p>}>
                <StudyDamMap dams={listDams} at={at} pickedNid={pickedNid} onClick={onMapClick} onDam={pickNid} />
              </Suspense>
              {note ? (
                <p className="text-sm" role="status" data-testid="study-dam-note">
                  {note}
                </p>
              ) : null}
              <details>
                <summary className="cursor-pointer text-sm text-water">Search by name or NID ID</summary>
                <div className="mt-2">{nd ? <NdDamPicker dam={dam} onApplied={afterPick} /> : <NidDamPicker dam={dam} onApplied={afterPick} />}</div>
              </details>
            </div>
          ) : null}

          {step === "accuracy" ? <AccuracyDial value={accuracy} onChange={setAccuracy} name={`${ids}-acc`} /> : null}

          {step === "inputs" && dam && type ? (
            <div className="grid gap-2 text-sm" data-testid="study-inputs">
              <p className="font-medium">What the desk loads for you</p>
              <StudyInputs dam={dam} />
              {type === "storm" || type === "river" ? (
                <>
                  {type === "storm" ? <StormSettings dam={dam} value={storm} onChange={setStorm} /> : <RiverSettings dam={dam} value={river} onChange={setRiver} />}
                  <p>
                    <b>Engine:</b> Boann {ACCURACY_PRESETS[accuracy].solver === "shock" ? "FV1" : "ACC"} at {ACCURACY_PRESETS[accuracy].cellM} m, {type === "storm" ? "rain on the grid" : "the flood in at the dam"}, no breach.
                  </p>
                </>
              ) : (
              <ul className="grid gap-1.5">
                <li>
                  <b>Buildings and roads:</b> {nd ? "ND 911 address points in the flood strip, added automatically" : "USACE National Structure Inventory in the flood strip, added automatically"}
                </li>
                <li>
                  <b>Road crossings:</b> {nd ? "the DWR Runner reads the SARP and USGS stream crossings it carries (no culvert sizes)" : "not loaded yet"}.
                </li>
                <li>
                  <b>Breach:</b> {STUDY_TEMPLATES[type].failureMode} failure, {dam.method === "macdonald" ? "MacDonald" : dam.method === "tr60" ? "height-multiple width" : "Froehlich"} breach from the dam&apos;s height and storage.
                </li>
                <li>
                  <b>Engine:</b> {ACCURACY_PRESETS[accuracy].detail}.
                </li>
              </ul>
              )}
            </div>
          ) : null}

          {step === "checks" && dam && type ? (
            <div className="grid gap-3 text-sm" data-testid="study-checks">
              <p className="font-medium">Pre-run checks</p>
              {checks.length ? (
                <ul className="grid gap-1.5">
                  {checks.map((c) => (
                    <li key={c.id} className={TONE_CLS[c.tone]} data-testid={`study-check-${c.id}`}>
                      <span aria-hidden="true">{TONE_MARK[c.tone]} </span>
                      {c.text}
                    </li>
                  ))}
                </ul>
              ) : (
                <p data-testid="study-checks-pass">✓ The study checks pass.</p>
              )}
              {recordGaps.length ? (
                <div>
                  <p className="font-medium">Still to fill on the dam record</p>
                  <ul className="mt-1 grid gap-1">
                    {recordGaps.map((g) => (
                      <li key={g.key} className="text-amber">
                        ! {g.detail}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <RunEstimateLine
                damKey={runTimeKey(dam)}
                model={ACCURACY_PRESETS[accuracy].model}
                solver={ACCURACY_PRESETS[accuracy].solver}
                cellM={ACCURACY_PRESETS[accuracy].cellM}
              />
              <p className="text-xs text-muted">
                Red items stop Run until they are fixed. The run panel shows them again as the Study row, beside its own checks (engines, terrain, datum, work folder).
              </p>
            </div>
          ) : null}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <button type="button" className={`${btn} border-line bg-paper`} onClick={cancel}>
            Cancel
          </button>
          <div className="flex items-center gap-2">
            {blocked && step !== "checks" ? (
              <span className="text-xs text-muted" data-testid="study-next-blocked">
                {blocked}
              </span>
            ) : null}
            {i > 0 ? (
              <button type="button" className={`${btn} border-line bg-paper`} onClick={() => setStep(WIZARD_STEPS[i - 1].key)}>
                Back
              </button>
            ) : null}
            {step !== "checks" ? (
              <button type="button" className={`${btn} border-water bg-water font-semibold text-card`} disabled={Boolean(blocked)} onClick={goNext} data-testid="study-next">
                Next
              </button>
            ) : (
              <button type="button" className={`${btn} border-water bg-water font-semibold text-card`} onClick={finish} data-testid="study-create">
                Create study
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
