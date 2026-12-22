"use client";

import "./tool.css";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { MotionConfig } from "motion/react";
import BasicsStep from "./components/BasicsStep";
import LiftsStep, { type LiftEntry, type LiftMode } from "./components/LiftsStep";
import ResultsView from "./components/ResultsView";
import RunStep from "./components/RunStep";
import StepScreen, { StepButtons } from "./components/StepScreen";
import { ErrorMark } from "./components/controls";
import { fieldId } from "./components/fields";
import Spinner from "@/components/Spinner";
import type { AthleteReviewCTAProps } from "@/components/AthleteReviewCTA";
import { createResultViewTracker, scoreBand, trackAthleteReview } from "@/lib/athleteReview/analytics";
import { estimatedMaxInput } from "@/lib/scoring/oneRepMax";
import { haptic } from "@/lib/haptics";
import { blurField, bringIntoView, focusNextField, isTextField, keepFieldVisible, showScreen } from "@/lib/ui/screen";
import { setToolScreen, type ToolScreen } from "@/lib/ui/toolScreen";
import {
  EMPTY_RUN_TIME,
  boxesFromText,
  boxesToText,
  fitBoxes,
  type RunTimeBoxes,
} from "@/lib/tool/runTimeBoxes";
import { clearSnapshot } from "@/lib/athleteReview/snapshot";
import { postEmailForm, readSavedResultFragment } from "@/lib/email/client";
import { findBannedWord } from "@/lib/nameFilter";
import { RANKINGS_OPEN } from "@/lib/leaderboard";
import {
  engineFor,
  isRunDistance,
  kilogramsToPounds,
  poundsToKilograms,
  type RunDistance,
  type Sex,
  type UnitSystem,
} from "@/lib/scoring/core";
import {
  submissionVisibility,
  buildScoreRequestDraft,
  createSubmissionSession,
  parseRunTime,
  parseSavedInputs,
  parseScoreResponse,
  runTimeTooLong,
  submissionSignature,
  submitScore,
  type ScoreFormValues,
  type ScoreRequestDraft,
  type ScoreResultView,
  type SubmissionError,
} from "@/lib/tool/scoreSubmission";
import { LIFTS, bodyweightProblem, liftProblem, stepProblem, type Lift, type StepForm, type StepNumber } from "@/lib/tool/stepCheck";
import { FIELDS_ON_STEP, switchUnits, type ConvertedFrom } from "@/lib/tool/unitSwitch";
import { savedStatusText } from "@/lib/tool/resultPresentation";

// Tier, Archetype, RunDistance and UnitSystem are imported from the canonical
// domain rather than redeclared here: the calculator must not be able to drift
// from the values the server will actually return.

// ---------- Helpers ----------

/**
 * Seconds back to mm:ss / h:mm:ss. Used to render the run time of a SAVED
 * result from the validated `run_seconds` that was actually scored, rather than
 * from the live text field — so the time shown on a result always belongs to it.
 */
function formatSecondsToTime(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${minutes}:${ss}`;
}

// Distance metres, the Riegel conversion, the pound/kilogram factor, getTier and
// getArchetype all used to be reimplemented here. They are gone: the server
// derives the score, tier, archetype and both percentiles, and the calculator
// renders what came back. `kgToLb` / `lbToKg` now delegate to the canonical
// conversion so there is exactly one copy of the factor in the codebase — they
// are used only to normalise the athlete's typed numbers for local display and
// for the balance chart, never to produce a score.

function lbToKg(lb: number): number {
  return poundsToKilograms(lb);
}
function kgToLb(kg: number): number {
  return kilogramsToPounds(kg);
}

// ---------- Flow and presentation constants ----------

/**
 * Which step owns each input. A validation or server error that names a field
 * is shown beside that field, on its step, instead of as a line at the bottom
 * of the form. Errors naming nothing here sit above the buttons.
 */
const FIELD_STEP: Record<string, StepNumber> = {
  display_name: 1,
  bodyweight: 1,
  sex: 1,
  bench: 2,
  squat: 2,
  deadlift: 2,
  bench_reps: 2,
  squat_reps: 2,
  deadlift_reps: 2,
  run_distance: 3,
  run_seconds: 3,
};

const NO_REPS: Record<Lift, string> = { bench: "", squat: "", deadlift: "" };
const ALL_MAX: Record<Lift, LiftMode> = { bench: "max", squat: "max", deadlift: "max" };

/** How long the run time has to rest before the page says it is out of range. */
const TIME_SETTLE_MS = 900;

/** A screen big enough for the side-by-side layout (app/tool/tool.css). */
const isDesktop = () => window.matchMedia("(min-width: 1024px)").matches;
/** Typing here opens an on-screen keyboard. */
const hasTouchKeyboard = () => !isDesktop() && window.matchMedia("(pointer: coarse)").matches;

// Rankings are temporarily hidden while the athlete dataset grows, so the
// calculator withholds every rankings surface: the publish box, the placement
// line and the links to /rankings. Presentation only — the server still returns placement, the
// Athlete Review snapshot still receives it, and /rankings itself still works.
// /rankings and calculator placement share one rule (lib/leaderboard.ts:
// approved, public, active dataset AND current score version, competition
// ranks), verified against each other on staging — see
// docs/group-3-leaderboard-moderation.md. When shown, the UI shows only what
// the server returned: a rank and total when there is one, otherwise the
// reason there is none (placementLine). Opens with RANKINGS_OPEN in
// lib/leaderboard.ts, together with /rankings and public saves.
const LEADERBOARD_PLACEMENT_AVAILABLE = RANKINGS_OPEN;

// ---------- Page ----------

export default function ToolPage() {

  // identity + units
  const [displayName, setDisplayName] = useState<string>("");
  const [unitSystem, setUnitSystem] = useState<UnitSystem>("lb");

  // inputs (strings to keep empties)
  const [weight, setWeight] = useState<string>("");
  // No default. Never put in the share link or sent to analytics.
  const [sex, setSex] = useState<Sex | null>(null);

  const [bench, setBench] = useState<string>("");
  const [squat, setSquat] = useState<string>("");
  const [deadlift, setDeadlift] = useState<string>("");
  // Per lift: a typed max, or weight × reps (the fields above then hold the weight).
  const [liftMode, setLiftMode] = useState<Record<Lift, LiftMode>>(ALL_MAX);
  const [liftReps, setLiftReps] = useState<Record<Lift, string>>(NO_REPS);
  // Weights the lb/kg switch converted because they were on the other step, with
  // what was typed, so switching back gives exactly that again.
  const [converted, setConverted] = useState<ConvertedFrom>({});
  // "Don't know your max?" reveals the per-lift pills.
  const [showRepsPicker, setShowRepsPicker] = useState(false);
  const anyRepsLift = LIFTS.some((lift) => liftMode[lift] === "reps");
  const liftWeight: Record<Lift, string> = { bench, squat, deadlift };
  const setLiftWeight: Record<Lift, (v: string) => void> = { bench: setBench, squat: setSquat, deadlift: setDeadlift };
  // The max each lift is scored with: as typed, or estimated from the set.
  const liftMax = (lift: Lift) =>
    liftMode[lift] === "reps" ? estimatedMaxInput(liftWeight[lift], liftReps[lift]) : liftWeight[lift];
  const benchMax = liftMax("bench");
  const squatMax = liftMax("squat");
  const deadliftMax = liftMax("deadlift");

  const [runDistance, setRunDistance] = useState<RunDistance>("5k");
  const [runTime, setRunTime] = useState<RunTimeBoxes>(EMPTY_RUN_TIME);
  // Opt-in publication (Group 4). Unticked = private. Applies to the NEXT
  // submission only: it never changes or removes a result already saved.
  const [publishToLeaderboard, setPublishToLeaderboard] = useState<boolean>(false);
  const runTimeText = boxesToText(runTime);

  // UX flow
  const [step, setStep] = useState<StepNumber>(1);
  // The results replace the steps once there is a saved result to show.
  const [screen, setScreen] = useState<ToolScreen>("steps");
  // A phone's keyboard is open on a field: the photo makes room for it.
  const [typing, setTyping] = useState(false);
  // An emailed results link is being opened.
  const [opening, setOpening] = useState(false);

  // True only while POST /api/score is genuinely in flight. There is no staged
  // "calibrating" theatre and no artificial delay: the spinner is the request.
  const [isWorking, setIsWorking] = useState(false);
  // The line above the buttons: an error that names no single field, or the
  // short confirmation after a save. `findResults` adds the way to a new link.
  const [status, setStatus] = useState<{ tone: "info" | "error"; text: string; findResults?: boolean } | null>(null);
  // An error about one input, shown beside that input on its own step.
  const [fieldError, setFieldError] = useState<{ field: string; message: string } | null>(null);

  /**
   * THE saved submission: the result exactly as POST /api/score returned it,
   * together with the validated inputs that produced it.
   *
   * These two travel as ONE piece of state and are only ever written together,
   * which is the whole point. Previously the result came from the server while
   * the chart, the Athlete Review handoff and the share card all read the LIVE
   * form — so editing a field after scoring silently paired a saved score with
   * inputs it was never computed from. Anything describing a result now reads
   * `saved.inputs`; only the form itself reads the form.
   *
   * `inputs` is the ScoreRequestDraft captured BEFORE the request was sent, so a
   * response can never pick up an edit made while it was in flight.
   */
  type SavedSubmission = {
    result: ScoreResultView;
    inputs: ScoreRequestDraft;
    signature: string;
    /** Lets this browser have the result emailed. Null while email is off. */
    emailKey: string | null;
  };
  const [saved, setSaved] = useState<SavedSubmission | null>(null);
  const result = saved?.result ?? null;
  // A result exists only once the server has returned one. A shared link that
  // pre-fills the form is NOT a result.

  // Top of the Athlete Review funnel: once per saved result, never per render.
  const [trackResultViewed] = useState(createResultViewTracker);
  useEffect(() => {
    if (!result) return;
    trackResultViewed(result.resultId, {
      score_band: scoreBand(result.hybridScore),
      archetype: result.archetype,
    });
  }, [result, trackResultViewed]);

  // One submission session for the life of the page: it owns the idempotency
  // key and the in-flight guard, so a retry reuses the key and a double tap
  // cannot produce two rows. A ref, not state, because changing it must not
  // re-render and it must never be reset by one.
  const sessionRef = useRef(createSubmissionSession());
  const submitting = useRef(false);

  const [arIntent, setArIntent] = useState<boolean>(false);

  // Focus and scroll requests. Each is set by an explicit action (a step
  // button, an error, a finished request) and applied once the element it
  // targets exists — never on an ordinary edit.
  const stepHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const resultHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const pendingFocus = useRef<string | null>(null);
  const revealResultPending = useRef(false);
  const statusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // parsed
  const wInput = Number(weight) || 0;
  const bInput = Number(benchMax) || 0;
  const sInput = Number(squatMax) || 0;
  const dInput = Number(deadliftMax) || 0;

  // normalize to LB for local ratios / display
  const wLb = unitSystem === "kg" ? kgToLb(wInput) : wInput;
  const bLb = unitSystem === "kg" ? kgToLb(bInput) : bInput;
  const sLb = unitSystem === "kg" ? kgToLb(sInput) : sInput;
  const dLb = unitSystem === "kg" ? kgToLb(dInput) : dInput;

  const displayBench = unitSystem === "kg" ? bInput : bLb;
  const displaySquat = unitSystem === "kg" ? sInput : sLb;
  const displayDeadlift = unitSystem === "kg" ? dInput : dLb;
  const displayTotalLift = displayBench + displaySquat + displayDeadlift;

  const parsedRunTime = parseRunTime(runTimeText);
  const runSeconds = parsedRunTime.ok ? parsedRunTime.seconds : 0;
  // A time that can't be read, or that needs hours: said straight away.
  const runTimeProblem =
    !runTimeText ? null : parsedRunTime.ok ? runTimeTooLong(parsedRunTime.seconds, runDistance) : parsedRunTime.error.message;

  const totalLift = bLb + sLb + dLb;

  // Display only: the raw total-to-bodyweight ratio shown in the input summary.
  // Not a score input — the server derives its own from the values it validated.
  const strengthRatio = wLb > 0 ? totalLift / wLb : 0;

  /**
   * Everything a SAVED result is described with, derived from the inputs that
   * were actually scored — never from the live form.
   *
   * Weights in the draft are in the athlete's original unit system, so they are
   * displayed as-is and converted to kilograms only for the ratio maths.
   */
  const savedView = useMemo(() => {
    if (!saved) return null;
    const i = saved.inputs;
    const toKg = (v: number) => (i.unit_system === "lb" ? lbToKg(v) : v);
    const lifts = {
      sex: i.sex,
      bodyweightKg: toKg(i.bodyweight),
      benchKg: toKg(i.bench),
      squatKg: toKg(i.squat),
      deadliftKg: toKg(i.deadlift),
    };
    const engine = engineFor(saved.result.scoreVersion);

    return {
      displayName: i.display_name,
      runTimeText: formatSecondsToTime(i.run_seconds),
      ...lifts,
      enduranceSeconds: engine.runToStored(i.run_seconds, i.run_distance),
      // Every side describes the SAME submission, by the engine that scored it.
      signature: { ...engine.liftBars(lifts), endurance: engine.runBar(saved.result) },
    };
  }, [saved]);

  // What the athlete currently has typed, in the shape the submission pipeline
  // takes. Built here so both the submit handler and the staleness check work
  // from one definition of "the current submission".
  const currentForm: ScoreFormValues = useMemo(
    () => ({
      displayName,
      unitSystem,
      sex,
      bodyweight: weight,
      bench: benchMax,
      squat: squatMax,
      deadlift: deadliftMax,
      runDistance,
      runSeconds: runSeconds > 0 ? runSeconds : null,
      runTimeText,
      visibility: submissionVisibility(publishToLeaderboard),
    }),
    [displayName, unitSystem, sex, weight, benchMax, squatMax, deadliftMax, runDistance, runSeconds, runTimeText, publishToLeaderboard],
  );

  // Each step is checked by the validator the submission uses (lib/tool/stepCheck.ts).
  const stepForm: StepForm = {
    form: currentForm,
    reps: {
      bench: liftMode.bench === "reps" ? liftReps.bench : null,
      squat: liftMode.squat === "reps" ? liftReps.squat : null,
      deadlift: liftMode.deadlift === "reps" ? liftReps.deadlift : null,
    },
  };

  // True when the saved result no longer describes the form. Only a
  // COMPLETE, valid form can be compared — while an entry is half-typed there is
  // no signature to compare against, and flickering "stale" on every keystroke
  // would be noise rather than information.
  const resultIsStale = useMemo(() => {
    if (!saved) return false;
    const built = buildScoreRequestDraft(currentForm);
    if (!built.ok) return true;
    return submissionSignature(built.draft) !== saved.signature;
  }, [saved, currentForm]);

  const nameError = findBannedWord(displayName)
    ? "Please choose a different display name."
    : null;

  const stepReady = !(step === 1 && nameError) && stepProblem(step, stepForm) === null;

  // A time outside the accepted range is said once the wheel or the typing has
  // rested, not while it is still on the way there.
  const [timeSettled, setTimeSettled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setTimeSettled(true), TIME_SETTLE_MS);
    return () => {
      clearTimeout(timer);
      setTimeSettled(false);
    };
  }, [runTimeText, runDistance]);
  const settledTimeProblem =
    step === 3 && timeSettled && runTimeText ? (stepProblem(3, stepForm)?.message ?? null) : null;

  const errorFor = (field: string) =>
    fieldError?.field === field ? fieldError.message : null;

  function clearFieldError(field: string) {
    setFieldError((current) => (current?.field === field ? null : current));
  }

  // ---- Focus management ----------------------------------------------------

  /** Move focus to what the last explicit action asked for, once it exists. */
  function flushPendingFocus() {
    const target = pendingFocus.current;
    if (!target) return;
    if (target === "step") {
      pendingFocus.current = null;
      showScreen(stepHeadingRef.current);
      return;
    }
    const el = document.getElementById(target);
    if (!el) return;
    pendingFocus.current = null;
    el.focus({ preventScroll: true });
    bringIntoView(el.closest<HTMLElement>("[data-field]") ?? el);
  }

  // Same-step focus requests (an error on the step already shown) resolve on
  // the commit that follows them. A no-op whenever nothing was requested.
  useEffect(() => {
    flushPendingFocus();
  });

  // A different step starts at its heading on phones and tablets, never in a
  // field: on iOS that would reopen the keyboard and scroll to the field. On a
  // desktop it starts in the step's first box, ready to type, or in the one
  // with the error.
  function goToStep(next: StepNumber, focusTarget: string = "step") {
    if (next !== step || screen === "results") {
      blurField();
      const field = focusTarget !== "step" ? focusTarget : next === 2 ? fieldId("bench") : next === 3 ? fieldId("run_seconds") : null;
      pendingFocus.current = field && isDesktop() ? field : "step";
    } else {
      pendingFocus.current = focusTarget;
    }
    setTyping(false);
    setStep(next);
    setScreen("steps");
  }

  // After a successful save, move focus to the result's heading so it is
  // announced, and bring it into view below the sticky header.
  useEffect(() => {
    if (!revealResultPending.current || !saved) return;
    revealResultPending.current = false;
    showScreen(resultHeadingRef.current);
  }, [saved]);

  // The shared header follows the screen: only the logo during the steps.
  useLayoutEffect(() => {
    setToolScreen(screen);
    return () => setToolScreen("steps");
  }, [screen]);

  // The photo folds away while a phone's keyboard is up. Start from the top, so
  // the step's title, field and button are all in view, then check the field.
  useEffect(() => {
    if (!typing) return;
    // Again once it has folded: the keyboard opening may have scrolled meanwhile.
    const settle = () => window.scrollTo({ top: 0, behavior: "instant" });
    settle();
    const timer = setTimeout(() => {
      settle();
      keepFieldVisible(document.activeElement);
    }, 480);
    return () => clearTimeout(timer);
  }, [typing]);

  useEffect(
    () => () => {
      if (statusTimer.current) clearTimeout(statusTimer.current);
    },
    [],
  );

  // ---- Validation ----------------------------------------------------------

  /**
   * Show an error where it belongs: beside its input, on that input's step,
   * when it names one; otherwise above the buttons.
   */
  function showError(error: SubmissionError) {
    const owner = error.field ? FIELD_STEP[error.field] : undefined;
    if (error.field && owner !== undefined) {
      setStatus(null);
      setFieldError({ field: error.field, message: error.message });
      goToStep(owner, fieldId(error.field));
      return;
    }
    setStatus({ tone: "error", text: error.message });
  }

  /**
   * Continue from `from`: this step and the ones before it, checked with the
   * SAME canonical validator the submission uses. Later steps haven't been
   * reached, so nothing about them is reported.
   */
  function advance(from: 1 | 2) {
    if (opening) return;
    if (nameError) {
      goToStep(1, fieldId("display_name"));
      return;
    }
    for (const n of [1, 2] as const) {
      const problem = n <= from ? stepProblem(n, stepForm) : null;
      if (problem) {
        showError(problem);
        return;
      }
    }
    setStatus(null);
    setFieldError(null);
    haptic("continue");
    trackAthleteReview("calculator_step_completed", { step: from });
    goToStep(from === 1 ? 2 : 3);
  }

  /** Focus left a number: say what is wrong with it, if anything is typed. */
  function checkOnLeave(typed: string, problem: SubmissionError | null) {
    if (typed.trim() && problem?.field) setFieldError({ field: problem.field, message: problem.message });
  }

  function checkLiftOnLeave(lift: Lift) {
    // A set is only checked once both of its boxes have something in them.
    const set = stepForm.reps[lift];
    if (set !== null && (!set.trim() || !liftWeight[lift].trim())) return;
    checkOnLeave(liftWeight[lift], liftProblem(lift, stepForm));
  }

  /**
   * The lb/kg switch. Numbers on this step keep their value and change label;
   * numbers already entered on the other step are converted, so they still mean
   * the same weight (lib/tool/unitSwitch.ts).
   */
  function changeUnits(next: UnitSystem) {
    const switched = switchUnits(
      { unit: unitSystem, weights: { bodyweight: weight, ...liftWeight }, converted },
      next,
      FIELDS_ON_STEP[step === 1 ? 1 : 2],
    );
    setUnitSystem(switched.unit);
    setWeight(switched.weights.bodyweight);
    for (const lift of LIFTS) setLiftWeight[lift](switched.weights[lift]);
    setConverted(switched.converted);
    // Range messages are in the athlete's units.
    setFieldError(null);
  }

  function changeLiftMode(lift: Lift, mode: LiftMode) {
    setLiftMode((prev) => ({ ...prev, [lift]: mode }));
    // Going back to a max clears the lift, so a set's weight never silently
    // becomes a max.
    if (mode === "max") {
      setLiftReps((prev) => ({ ...prev, [lift]: "" }));
      setLiftWeight[lift]("");
    }
    clearFieldError(lift);
    clearFieldError(`${lift}_reps`);
  }

  function flashStatus(text: string) {
    if (statusTimer.current) clearTimeout(statusTimer.current);
    setStatus({ tone: "info", text });
    statusTimer.current = setTimeout(() => {
      setStatus((current) =>
        current?.tone === "info" && current.text === text ? null : current,
      );
    }, 5000);
  }

  // validateInputsOrThrow() used to live here. It was a THIRD opinion on what a
  // valid entry is — expressed in pounds, with bounds that disagreed with the
  // server's kilogram bounds at both ends (it accepted 400 lb, which is 181.44 kg
  // and over the server's 181 kg cap, and it accepted a 5K time of 4:00, which
  // converts far below the canonical floor). buildScoreRequestDraft() below runs
  // parseCanonicalBenchmark — the very validator the route runs — so there is now
  // one set of rules, and its messages are the ones the athlete sees.

  /**
   * ONE request per submission.
   *
   * POST /api/score validates, converts, scores against the frozen dataset
   * version, persists, and returns the SAVED row. There is no second call and
   * no local arithmetic, so what the athlete reads is what the database holds.
   *
   * The session ref owns the idempotency key: an unchanged retry replays the
   * original row instead of writing a second one, changed inputs rotate the key,
   * and a request already in flight makes this a no-op.
   */
  async function generateProfile() {
    // The ref, not only the state: a second tap can land before a re-render.
    if (isWorking || opening || submitting.current) return;

    // The athlete's OWN numbers, unconverted. The server converts from these and
    // re-validates; a browser-side conversion is never trusted or sent.
    //
    // Pre-flight through the SAME canonical validator the server runs, so an
    // impossible entry is caught without spending one of the athlete's five
    // requests per minute. The server still re-validates everything.
    if (nameError) {
      // Already shown beside the name, on the first step.
      goToStep(1, fieldId("display_name"));
      return;
    }
    const built = buildScoreRequestDraft(currentForm);
    if (!built.ok) {
      showError(built.error);
      return;
    }
    trackAthleteReview("calculator_step_completed", { step: 3 });

    blurField();
    submitting.current = true;
    setIsWorking(true);
    setStatus(null);
    setFieldError(null);

    try {
      const outcome = await submitScore(sessionRef.current, built.draft);

      if (outcome.status === "busy") {
        // A submission is already in flight and owns the status line.
        return;
      }

      if (outcome.status === "error") {
        // The message is already athlete-facing and never echoes a submitted
        // value. Inputs are untouched, and on a retryable failure the stored
        // idempotency key is kept, so tapping again retries the SAME submission
        // rather than creating a second one. The previously saved result AND
        // its inputs stay exactly as they were — `saved` is never cleared on
        // failure, and because the two live in one piece of state they cannot
        // come apart here.
        showError(outcome.error);
        return;
      }

      // The ONLY place a result is set, and it is set wholesale from the saved
      // server row. Nothing is merged in from local state, so a stale field
      // cannot survive alongside a fresh one.
      // ONE write. The result and the inputs it was computed from land together,
      // and `built.draft` was captured before the request went out — so an edit
      // made while this was in flight cannot be attached to this result.
      setSaved({
        result: outcome.result,
        inputs: built.draft,
        signature: submissionSignature(built.draft),
        emailKey: outcome.emailKey,
      });
      trackAthleteReview("calculator_score_submitted", { replayed: outcome.replayed });
      // "Saved privately…" only means something once rankings exist.
      if (LEADERBOARD_PLACEMENT_AVAILABLE) flashStatus(savedStatusText(outcome.result, outcome.replayed));
      haptic("score");
      setScreen("results");
      revealResultPending.current = true;
    } catch (e: unknown) {
      // submitScore converts every expected failure into an outcome, so this is
      // genuinely unexpected. Keep whatever result was already on screen.
      setStatus({
        tone: "error",
        text: e instanceof Error ? e.message : "Something went wrong.",
      });
    } finally {
      submitting.current = false;
      setIsWorking(false);
    }
  }

  function resetForm() {
    // Blocked while a request is pending. Clearing the form mid-flight would
    // leave a response arriving for a submission the athlete has abandoned;
    // blocking the click is smaller and clearer than reconciling that
    // afterwards. (The response itself is already safe — it carries its own
    // captured inputs — but the UI state would be confusing.)
    if (isWorking) return;
    setSex(null);
    setWeight("");
    setBench("");
    setSquat("");
    setDeadlift("");
    setLiftMode(ALL_MAX);
    setLiftReps(NO_REPS);
    setConverted({});
    setShowRepsPicker(false);
    setRunTime(EMPTY_RUN_TIME);
    // One assignment clears every scored value, because there is only one
    // place they live now.
    setSaved(null);
    // The result on screen is being discarded, so it stops carrying over to the
    // Blueprint too. With no result on screen there is nothing to discard.
    if (saved) clearSnapshot();
    // The submission session is deliberately NOT reset. The stored key is
    // keyed to the INPUTS: re-entering the same numbers is the same logical
    // submission and must replay the existing row, not write a second one,
    // while any change rotates the key on its own. Clearing the session here
    // would turn "reset, retype the same values" into a duplicate leaderboard
    // entry.
    setStatus(null);
    setFieldError(null);
    // Publication consent is never carried over a reset.
    setPublishToLeaderboard(false);
    goToStep(1);
  }

  // An emailed results link: /tool#saved=<link id>.<key>. Reopens that SAVED
  // result exactly as it was shown after scoring: the server returns the row
  // and the inputs it was scored from, and the form is filled with those
  // inputs so the result isn't shown as stale. Nothing is recalculated or saved.
  useEffect(() => {
    const token = readSavedResultFragment(window.location.hash);
    if (!token) return;
    // Keep the key out of the address bar and this page's history entry.
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    let cancelled = false;
    void (async () => {
      setOpening(true);
      const { state, payload } = await postEmailForm("/api/email/open-result", { link: token });
      if (cancelled) return;
      setOpening(false);
      const parsed = state === "opened" ? parseScoreResponse(payload) : null;
      const inputs = state === "opened" ? parseSavedInputs(payload.inputs) : null;
      if (!parsed || !inputs) {
        setStatus({
          tone: "error",
          text:
            state === "rate_limited"
              ? "Too many tries. Wait a minute, then open your link again."
              : state === "unavailable"
                ? "We couldn’t open your saved result. Check your connection and open the link again."
                : "This results link isn’t valid. Use “Find my results” to get a new one.",
          findResults: state !== "rate_limited" && state !== "unavailable",
        });
        return;
      }
      setDisplayName(inputs.display_name);
      setUnitSystem(inputs.unit_system);
      setSex(inputs.sex);
      setWeight(String(inputs.bodyweight));
      setBench(String(inputs.bench));
      setSquat(String(inputs.squat));
      setDeadlift(String(inputs.deadlift));
      setLiftMode(ALL_MAX);
      setLiftReps(NO_REPS);
      setRunDistance(inputs.run_distance);
      setRunTime(boxesFromText(formatSecondsToTime(inputs.run_seconds), inputs.run_distance) ?? EMPTY_RUN_TIME);
      setPublishToLeaderboard(inputs.visibility === "public");
      setSaved({
        result: parsed.result,
        inputs,
        signature: submissionSignature(inputs),
        emailKey: parsed.emailKey,
      });
      setScreen("results");
      revealResultPending.current = true;
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Older share links (/tool?name=…&bw=…) still fill in the form, and open on
  // the first step with every number in place. New links carry no numbers.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);

    if (params.get("intent") === "athlete-review") setArIntent(true);

    const sharedName = params.get("name");
    const sharedBw = params.get("bw");
    const sharedB = params.get("b");
    const sharedS = params.get("s");
    const sharedD = params.get("d");

    const sharedU = params.get("u") as UnitSystem | null;
    const sharedDist = params.get("dist");
    const sharedT = params.get("t");

    if (sharedName) {
      setDisplayName(sharedName);
      localStorage.setItem("strendex_name", sharedName);
    } else {
      const savedName = localStorage.getItem("strendex_name");
      if (savedName) setDisplayName(savedName);
    }

    if (sharedU === "lb" || sharedU === "kg") setUnitSystem(sharedU);
    const distance: RunDistance = isRunDistance(sharedDist) ? sharedDist : "5k";
    setRunDistance(distance);
    if (sharedT) setRunTime(boxesFromText(sharedT, distance) ?? EMPTY_RUN_TIME);

    if (sharedBw) setWeight(sharedBw);
    if (sharedB) setBench(sharedB);
    if (sharedS) setSquat(sharedS);
    if (sharedD) setDeadlift(sharedD);
  }, []);

  // The Blueprint handoff for the SAVED result, shared by the inline card and
  // the mobile result bar so both carry over exactly the same thing.
  const blueprintProps: AthleteReviewCTAProps | null = useMemo(() => {
    if (!saved || !savedView || isWorking) return null;
    return {
      /* Scores from the SAVED row, inputs from the SAME submission.
         Both halves come out of one piece of state, so the review can
         never be handed a saved score beside edited inputs. */
      hybridScore: saved.result.hybridScore,
      strengthPercentile: saved.result.strengthPercentile,
      endurancePercentile: saved.result.endurancePercentile,
      strengthIndex: saved.result.strengthIndex,
      enduranceIndex: saved.result.enduranceIndex,
      tier: saved.result.tier,
      archetype: saved.result.archetype,
      /* Placement only as the server returned it; the review must
         not imply a standing otherwise. */
      rank: saved.result.leaderboard?.rank ?? null,
      totalAthletes: saved.result.leaderboard?.total ?? null,
      betterThanPercent: null,
      inputs: {
        sex: savedView.sex,
        bodyweightKg: savedView.bodyweightKg,
        benchKg: savedView.benchKg,
        squatKg: savedView.squatKg,
        deadliftKg: savedView.deadliftKg,
        /* The canonical conversion, from the one implementation that
           defines it — the same function and the same validated
           seconds the server scored, so the snapshot cannot describe a
           different run than the score. */
        enduranceSeconds: savedView.enduranceSeconds,
        runDistance: saved.inputs.run_distance,
        runTimeText: savedView.runTimeText,
        /* The run as entered, so the review can talk about this
           distance and time; the server re-converts it. */
        runSeconds: saved.inputs.run_seconds,
        unitSystem: saved.inputs.unit_system,
      },
      /* The benchmark this saved result was scored against, so the
         review re-scores against the same frozen dataset. */
      benchmark: {
        datasetVersionId: saved.result.datasetVersionId,
        scoreVersion: saved.result.scoreVersion,
      },
      emphasized: arIntent,
    };
  }, [saved, savedView, isWorking, arIntent]);


  const submitLabel = isWorking
    ? "Calculating…"
    : saved && resultIsStale
      ? "Update my score"
      : "Get my score";

  const allLiftsSet = LIFTS.every((lift) => Number(liftMax(lift)) > 0);
  const liftEntry = (lift: Lift): LiftEntry => ({
    mode: liftMode[lift],
    weight: liftWeight[lift],
    reps: liftReps[lift],
    max: liftMax(lift),
    error: errorFor(lift),
    repsError: errorFor(`${lift}_reps`),
  });

  return (
    <MotionConfig reducedMotion="user">
    {/* ph-no-capture: PostHog records no click, typing or text in here. */}
    <div className="tool ph-no-capture">
      {screen === "steps" ? (
        <StepScreen
          step={step}
          typing={typing}
          headingRef={stepHeadingRef}
          headingDescribedBy={fieldError ? `${fieldId(fieldError.field)}-error` : undefined}
          unit={unitSystem}
          onUnit={changeUnits}
        >
          <form
            noValidate
            onFocus={(e) => {
              keepFieldVisible(e.target);
              if (isTextField(e.target) && hasTouchKeyboard()) setTyping(true);
            }}
            onBlur={(e) => {
              // Moving straight to another field keeps the photo folded away.
              if (typing && !isTextField(e.relatedTarget)) setTyping(false);
            }}
            onKeyDown={(e) => {
              // The keyboard's Next / Go: the next field, or Continue.
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              const target = e.target as HTMLElement;
              if (target.getAttribute("role") === "spinbutton") {
                e.preventDefault();
                e.currentTarget.requestSubmit();
                return;
              }
              if (!(target instanceof HTMLInputElement) || target.type === "checkbox") return;
              e.preventDefault();
              if (!focusNextField(e.currentTarget, target)) e.currentTarget.requestSubmit();
            }}
            onSubmit={(e) => {
              e.preventDefault();
              if (step === 3) void generateProfile();
              else advance(step);
            }}
          >
            {step === 1 ? (
              <BasicsStep
                unit={unitSystem}
                sex={sex}
                onSex={(value) => {
                  setSex(value);
                  clearFieldError("sex");
                }}
                sexError={errorFor("sex")}
                weight={weight}
                onWeight={(value) => {
                  setWeight(value);
                  clearFieldError("bodyweight");
                }}
                onWeightLeave={() => checkOnLeave(weight, bodyweightProblem(stepForm))}
                weightError={errorFor("bodyweight")}
                name={displayName}
                onName={(value) => {
                  setDisplayName(value);
                  localStorage.setItem("strendex_name", value);
                  clearFieldError("display_name");
                }}
                nameHint={
                  LEADERBOARD_PLACEMENT_AVAILABLE
                    ? "Shown on your athlete card, and on the leaderboard only if you publish."
                    : "Shown on your athlete card."
                }
                nameError={nameError ?? errorFor("display_name")}
              />
            ) : null}

            {step === 2 ? (
              <LiftsStep
                unit={unitSystem}
                lifts={{ bench: liftEntry("bench"), squat: liftEntry("squat"), deadlift: liftEntry("deadlift") }}
                onWeight={(lift, value) => {
                  setLiftWeight[lift](value);
                  clearFieldError(lift);
                }}
                onReps={(lift, value) => {
                  setLiftReps((prev) => ({ ...prev, [lift]: value }));
                  clearFieldError(`${lift}_reps`);
                  clearFieldError(lift);
                }}
                onLeave={checkLiftOnLeave}
                pickerOpen={showRepsPicker}
                // Stays open while a lift is picked, so no weight × reps entry is hidden.
                onPicker={() => setShowRepsPicker((open) => !open || anyRepsLift)}
                onMode={changeLiftMode}
                total={
                  allLiftsSet
                    ? {
                        weight: String(Math.round(displayTotalLift)),
                        ratio: strengthRatio > 0 ? strengthRatio.toFixed(2) : null,
                      }
                    : null
                }
              />
            ) : null}

            {step === 3 ? (
              <RunStep
                distance={runDistance}
                onDistance={(next) => {
                  setRunDistance(next);
                  setRunTime((time) => fitBoxes(time, next));
                  clearFieldError("run_distance");
                  // The accepted time range depends on the distance.
                  clearFieldError("run_seconds");
                }}
                distanceError={errorFor("run_distance")}
                time={runTime}
                onTime={(next) => {
                  setRunTime(next);
                  clearFieldError("run_seconds");
                }}
                timeError={runTimeProblem ?? errorFor("run_seconds") ?? settledTimeProblem}
              />
            ) : null}

            {/* Publication consent, hidden while rankings are closed:
                visibility stays private (the default) until then. */}
            {step === 3 && LEADERBOARD_PLACEMENT_AVAILABLE ? (
              <label className="tool-check mt-4">
                <input
                  type="checkbox"
                  checked={publishToLeaderboard}
                  onChange={(e) => setPublishToLeaderboard(e.target.checked)}
                  disabled={isWorking}
                  data-testid="publish-to-leaderboard"
                />
                <span>
                  Add me to the public rankings.
                  <small>
                    Rankings are temporarily hidden while the athlete dataset grows. Publishing now makes your result eligible to appear when rankings open. Changing this later won&apos;t remove a result you&apos;ve already published.
                  </small>
                  <small>
                    {publishToLeaderboard
                      ? "Your result will be saved for the public rankings. Higher scores may be reviewed before appearing."
                      : "Your result stays private. You’ll still receive your full score and performance breakdown."}
                  </small>
                </span>
              </label>
            ) : null}

            {opening ? (
              <p role="status" className="steps-status">
                <Spinner /> Opening your saved result…
              </p>
            ) : null}
            {status?.tone === "error" ? (
              <p role="alert" className="steps-status">
                <ErrorMark />
                <span>
                  {status.text}
                  {status.findResults ? (
                    <>
                      {" "}
                      <Link href="/find-my-results" className="tool-link">
                        Find my results
                      </Link>
                    </>
                  ) : null}
                </span>
              </p>
            ) : null}

            <StepButtons
              label={step === 3 ? submitLabel : "Continue"}
              ready={stepReady && !opening}
              working={step === 3 && isWorking}
              onBack={step === 1 ? undefined : () => goToStep(step === 3 ? 2 : 1)}
              backDisabled={isWorking}
            />
          </form>
        </StepScreen>
      ) : null}

      {screen === "results" && saved && savedView ? (
        <ResultsView
          key={saved.result.resultId}
          result={saved.result}
          displayName={savedView.displayName}
          signature={savedView.signature}
          emailKey={saved.emailKey}
          blueprintProps={blueprintProps}
          headingRef={resultHeadingRef}
          showRankings={LEADERBOARD_PLACEMENT_AVAILABLE}
          notice={status?.tone === "info" ? <p role="status">{status.text}</p> : null}
          onEdit={() => goToStep(1)}
          onStartAgain={resetForm}
        />
      ) : null}
    </div>
    </MotionConfig>
  );
}
