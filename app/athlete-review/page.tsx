"use client";

// /athlete-review — the Performance Blueprint: landing or intro, the five-step
// questionnaire, a check-your-answers screen, generation and the report.
//
// The benchmark snapshot transfers via sessionStorage; the server re-derives
// all canonical numbers from raw inputs.
//
// Which screen shows comes from the URL (?step=…, lib/athleteReview/flow.ts),
// so a refresh reopens the same step and the browser's back and forward
// buttons move between steps. Generation and the report are not in the URL:
// they are the outcome of one request, shown over the check screen.

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import {
  QUESTIONS,
  isStepComplete,
  missingRequired,
  visibleQuestions,
} from "@/lib/athleteReview/questions";
import {
  clearAnswers,
  loadAnswers,
  readSnapshot,
  snapshotHasBenchmark,
  snapshotHasRunContext,
  saveAnswers,
} from "@/lib/athleteReview/snapshot";
import { RECALCULATE_MESSAGE } from "@/lib/athleteReview/benchmarkValidation";
import {
  backTarget,
  continueTarget,
  goBackTo,
  pushView,
  settleBack,
  viewFromSearch,
  viewToSearch,
  type FlowView,
  type StepN,
} from "@/lib/athleteReview/flow";
import { defaultDistanceUnit, type DistanceUnit } from "@/lib/athleteReview/runVolume";
import type {
  AssessmentAnswers,
  AthleteReviewResponse,
  ResultSnapshotV1,
} from "@/lib/athleteReview/types";
import { scoreBand, trackAthleteReview } from "@/lib/athleteReview/analytics";
import { isCurrentReport } from "@/lib/athleteReview/reportFormat";
import AssessmentStep, { type AnswerValue } from "./components/AssessmentStep";
import ReviewScreen from "./components/ReviewScreen";
import ReportView from "./components/ReportView";
import {
  EXPIRED_MESSAGE,
  ErrorState,
  GeneratingScreen,
  IntroScreen,
  LandingState,
} from "./components/screens";
import { StepNavButtons } from "./components/primitives";

type Entry = "booting" | "landing" | "ready";
type Outcome = "generating" | "report" | "error" | null;

const ALL_STEPS: StepN[] = [1, 2, 3, 4, 5];

// Drop answers whose question is no longer visible (e.g. after the primary
// goal changed) so state, storage, and the server all agree.
function pruneAnswers(
  answers: Partial<AssessmentAnswers>,
): Partial<AssessmentAnswers> {
  const next: Record<string, unknown> = { ...answers };
  for (const q of QUESTIONS) {
    if (next[q.id] === undefined) continue;
    if (q.showIf && !q.showIf(next as Partial<AssessmentAnswers>)) {
      delete next[q.id];
      continue;
    }
    const excluded = q.excludeValue?.(next as Partial<AssessmentAnswers>);
    if (excluded !== null && excluded !== undefined && next[q.id] === excluded) {
      delete next[q.id];
    }
  }
  return next as Partial<AssessmentAnswers>;
}

function visibleAnswersOnly(
  answers: Partial<AssessmentAnswers>,
): Partial<AssessmentAnswers> {
  const out: Record<string, unknown> = {};
  for (const step of ALL_STEPS) {
    for (const q of visibleQuestions(step, answers)) {
      const v = answers[q.id];
      if (v !== undefined) out[q.id] = v;
    }
  }
  return out as Partial<AssessmentAnswers>;
}

function allStepsComplete(answers: Partial<AssessmentAnswers>): boolean {
  return ALL_STEPS.every((s) => isStepComplete(s, answers));
}

function missingStatus(count: number): string {
  return count === 1
    ? "Answer 1 more question to continue."
    : `Answer ${count} more questions to continue.`;
}

const PATHNAME = "/athlete-review";

export default function AthleteReviewPage() {
  // useSearchParams needs a Suspense boundary on a statically rendered page.
  return (
    <Suspense fallback={<div className="min-h-[40vh]" aria-hidden="true" />}>
      <BlueprintFlow />
    </Suspense>
  );
}

function BlueprintFlow() {
  const searchParams = useSearchParams();
  const view = useMemo(() => viewFromSearch(searchParams.toString()), [searchParams]);
  const viewKey = viewToSearch(view);

  const [entry, setEntry] = useState<Entry>("booting");
  const [snapshot, setSnapshot] = useState<ResultSnapshotV1 | null>(null);
  const [landingNotice, setLandingNotice] = useState<string | undefined>(undefined);
  const [answers, setAnswers] = useState<Partial<AssessmentAnswers>>({});
  const [runUnit, setRunUnit] = useState<DistanceUnit>("km");
  // The furthest step reached: where "Continue my Blueprint" picks up.
  const [resumeStep, setResumeStep] = useState<StepN | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [result, setResult] = useState<AthleteReviewResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>("");
  // Analytics only: answers were already saved when the page loaded. This is
  // what athlete_review_started's mode: "resume" has always meant.
  const resumedOnLoad = useRef(false);

  // The screen an on-page Back stepped through history to reach.
  const pendingBack = useRef<FlowView | null>(null);

  const go = useCallback(
    (next: FlowView) => pushView(window.history, PATHNAME, view, next),
    [view],
  );
  const back = useCallback((target: FlowView) => {
    if (goBackTo(window.history, PATHNAME, target) === "back") pendingBack.current = target;
  }, []);

  useEffect(() => {
    const state = readSnapshot();
    if (state.status !== "ok") {
      setLandingNotice(state.status === "expired" ? EXPIRED_MESSAGE : undefined);
      setEntry("landing");
      trackAthleteReview("athlete_review_landing_viewed");
      return;
    }
    const snap = state.snapshot;
    // Saved before results carried their benchmark, or the run as entered: the
    // review would have to guess the dataset or the distance, so ask for a
    // recalculation instead.
    if (!snapshotHasBenchmark(snap) || !snapshotHasRunContext(snap)) {
      setLandingNotice(RECALCULATE_MESSAGE);
      setEntry("landing");
      trackAthleteReview("athlete_review_landing_viewed");
      return;
    }
    setSnapshot(snap);

    const saved = loadAnswers();
    if (saved && Object.keys(saved.answers).length > 0) {
      setAnswers(pruneAnswers(saved.answers));
      setResumeStep(Math.min(5, Math.max(1, saved.step)) as StepN);
      resumedOnLoad.current = true;
    }
    setRunUnit(saved?.runUnit ?? defaultDistanceUnit(snap.inputs.unitSystem));
    setEntry("ready");
  }, []);

  // A new screen: clear flagged questions, leave a finished outcome behind
  // (back from the report returns to the questionnaire), start at the top.
  // After an on-page Back through history, make sure the screen is the one
  // Back meant (lib/athleteReview/flow.ts settleBack).
  useEffect(() => {
    const expected = pendingBack.current;
    pendingBack.current = null;
    if (expected && settleBack(window.history, PATHNAME, expected, viewFromSearch(window.location.search))) return;
    setShowErrors(false);
    setOutcome((o) => (o === "generating" ? o : null));
    window.scrollTo({ top: 0 });
  }, [viewKey]);

  // The check screen needs every step answered (e.g. after a refresh with
  // answers cleared): send the athlete to the intro instead.
  useEffect(() => {
    if (entry === "ready" && view.phase === "review" && !allStepsComplete(answers)) {
      goBackTo(window.history, PATHNAME, { phase: "intro" });
    }
  }, [entry, view.phase, answers]);

  // Answers, the step reached and the distance unit survive a refresh.
  useEffect(() => {
    if (entry !== "ready" || outcome !== null || view.phase === "intro") return;
    saveAnswers(answers, view.phase === "assessment" ? view.step : 5, runUnit);
  }, [entry, outcome, view, answers, runUnit]);

  const setAnswer = useCallback(
    (id: keyof AssessmentAnswers, value: AnswerValue) => {
      setAnswers((prev) => {
        const merged: Record<string, unknown> = { ...prev };
        if (value === undefined) delete merged[id];
        else merged[id] = value;
        return pruneAnswers(merged as Partial<AssessmentAnswers>);
      });
    },
    [],
  );

  function startAssessment() {
    trackAthleteReview("athlete_review_started", {
      mode: resumedOnLoad.current ? "resume" : "fresh",
    });
    go({ phase: "assessment", step: resumeStep ?? 1, editing: false });
  }

  function startOver() {
    clearAnswers();
    setAnswers({});
    setResumeStep(null);
    resumedOnLoad.current = false;
    trackAthleteReview("athlete_review_started", { mode: "fresh" });
    go({ phase: "assessment", step: 1, editing: false });
  }

  function continueFromStep(step: StepN, editing: boolean) {
    const missing = missingRequired(step, answers);
    if (missing.length > 0) {
      setShowErrors(true);
      // Take the athlete to the first unanswered question.
      requestAnimationFrame(() => {
        const question = document.querySelector<HTMLElement>(`[data-question="${missing[0]}"]`);
        question
          ?.querySelector<HTMLElement>('[tabindex="0"], input, textarea')
          ?.focus({ preventScroll: true });
        question?.scrollIntoView({ block: "start", behavior: "smooth" });
      });
      return;
    }
    trackAthleteReview("athlete_review_step_completed", {
      step,
      visible_question_count: visibleQuestions(step, answers).length,
    });
    const target = continueTarget(step, editing);
    if (editing) back(target);
    else go(target);
    if (target.phase === "assessment") {
      setResumeStep((r) => (r === null || target.step > r ? target.step : r));
    }
  }

  async function generate() {
    if (!snapshot) return;
    setOutcome("generating");
    const startedAt = Date.now();
    trackAthleteReview("athlete_review_generation_started", {
      primary_goal: answers.primaryGoal ?? null,
    });

    let failType = "network";
    let status: number | null = null;
    try {
      const res = await fetch("/api/athlete-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          benchmark: {
            bodyweight_kg: snapshot.inputs.bodyweightKg,
            bench_kg: snapshot.inputs.benchKg,
            squat_kg: snapshot.inputs.squatKg,
            deadlift_kg: snapshot.inputs.deadliftKg,
            endurance_seconds: snapshot.inputs.enduranceSeconds,
            run_distance:
              snapshot.inputs.enduranceSeconds === null ? null : snapshot.inputs.runDistance,
            run_seconds:
              snapshot.inputs.enduranceSeconds === null ? null : snapshot.inputs.runSeconds,
            unit_system: snapshot.inputs.unitSystem,
            dataset_version_id: snapshot.benchmark.datasetVersionId,
            score_version: snapshot.benchmark.scoreVersion,
          },
          answers: visibleAnswersOnly(answers),
        }),
      });
      status = res.status;
      const data: unknown = await res.json();

      if (!res.ok) {
        failType =
          res.status === 429
            ? "rate_limit"
            : res.status === 400
              ? "validation"
              : "ai_unavailable";
        const message =
          typeof data === "object" &&
          data !== null &&
          typeof (data as { error?: unknown }).error === "string"
            ? (data as { error: string }).error
            : "Something went wrong. Please try again.";
        throw new Error(message);
      }

      const review = data as AthleteReviewResponse;
      // A response in another report format is never drawn half-empty.
      if (!isCurrentReport(review)) {
        failType = "unsupported_report";
        throw new Error("We couldn't show this Blueprint. Please try again — your answers are still saved.");
      }
      setResult(review);
      clearAnswers();
      setOutcome("report");
      trackAthleteReview("athlete_review_generated", {
        duration_ms: Date.now() - startedAt,
        model: review.meta?.model ?? null,
        primary_scenario_id:
          review.scenarios?.find((s) => s.isPrimary)?.id ?? null,
        score_band: scoreBand(review.computed.hq),
      });
    } catch (err) {
      trackAthleteReview("athlete_review_generation_failed", {
        error_type: failType,
        http_status: status,
      });
      setErrorMessage(
        err instanceof Error && err.message
          ? err.message
          : "We couldn't build your Blueprint. Check your connection and try again — your answers are saved.",
      );
      setOutcome("error");
    }
  }

  function retake() {
    clearAnswers();
    setAnswers({});
    setResult(null);
    setResumeStep(null);
    resumedOnLoad.current = false;
    go({ phase: "assessment", step: 1, editing: false });
  }

  const isReport = outcome === "report";
  // The entry screens use a wider two-column layout on laptops; the
  // questionnaire keeps its narrow column.
  const isEntry = entry === "landing" || (outcome === null && view.phase === "intro");
  const missing =
    showErrors && view.phase === "assessment" ? missingRequired(view.step, answers) : [];

  let content: ReactNode;
  if (entry === "booting") {
    content = <div className="min-h-[40vh]" aria-hidden="true" />;
  } else if (entry === "landing" || !snapshot) {
    content = <LandingState notice={landingNotice} />;
  } else if (outcome === "generating") {
    content = <GeneratingScreen />;
  } else if (outcome === "report" && result) {
    content = <ReportView result={result} onRetake={retake} />;
  } else if (outcome === "error") {
    content = <ErrorState message={errorMessage} onRetry={() => setOutcome(null)} />;
  } else if (view.phase === "assessment") {
    const { step, editing } = view;
    content = (
      <div>
        <AssessmentStep
          step={step}
          answers={answers}
          unitSystem={snapshot.inputs.unitSystem}
          runUnit={runUnit}
          missing={missing}
          onChange={setAnswer}
          onRunUnitChange={setRunUnit}
        />
        <StepNavButtons
          continueLabel={editing ? "Save changes" : step === 5 ? "Check my answers" : "Continue"}
          status={missing.length > 0 ? missingStatus(missing.length) : undefined}
          onBack={() => back(backTarget(step, editing))}
          onContinue={() => continueFromStep(step, editing)}
        />
      </div>
    );
  } else if (view.phase === "review") {
    content = (
      <ReviewScreen
        snapshot={snapshot}
        answers={answers}
        runUnit={runUnit}
        isGenerating={false}
        onEditStep={(target) => go({ phase: "assessment", step: target, editing: true })}
        onGenerate={generate}
      />
    );
  } else {
    content = (
      <IntroScreen
        snapshot={snapshot}
        resuming={Object.keys(answers).length > 0}
        onStart={startAssessment}
        onStartOver={Object.keys(answers).length > 0 ? startOver : null}
      />
    );
  }

  return (
    <div
      className={`mx-auto w-full ${
        isReport ? "max-w-3xl" : isEntry ? "max-w-5xl" : "max-w-xl"
      } py-2 sm:py-4`}
    >
      {content}
    </div>
  );
}
