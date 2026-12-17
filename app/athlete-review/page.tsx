"use client";

// /athlete-review — the Performance Blueprint: landing or intro, the four-step
// questionnaire, a check-your-answers screen, the paywall and the paid report.
//
// The paywall hands over to Stripe-hosted Checkout where the server allows it
// (lib/athleteReview/checkoutClient.ts). Coming back from Stripe proves nothing:
// DeliveryScreen asks the report API, which checks the order itself.
//
// The benchmark snapshot transfers via sessionStorage; the server re-derives
// all canonical numbers from raw inputs.
//
// Arriving from the score's "Build my Blueprint" (?from=score) with a result
// carried over skips the intro and opens question 1; every other arrival
// (nav, home, a direct link) sees the intro.
//
// Which screen shows comes from the URL (?step=…, lib/athleteReview/flow.ts),
// so a refresh reopens the same step and the browser's back and forward
// buttons move between steps. Answers are kept in this tab throughout.

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import {
  QUESTIONS,
  STEPS,
  isQuestionnaireComplete,
  isTooYoung,
  missingRequired,
  visibleQuestions,
  withoutRetiredAnswers,
} from "@/lib/athleteReview/questions";
import {
  clearAnswers,
  loadAnswers,
  readSnapshot,
  snapshotHasBenchmark,
  snapshotHasRunContext,
  saveAnswers,
} from "@/lib/athleteReview/snapshot";
import { goalProblem } from "@/lib/athleteReview/goalCheck";
import { RECALCULATE_MESSAGE } from "@/lib/athleteReview/benchmarkValidation";
import {
  allowedView,
  backTarget,
  continueTarget,
  goBackTo,
  isCheckoutCancelled,
  pushView,
  settleBack,
  viewFromSearch,
  viewToSearch,
  type FlowView,
  type StepN,
} from "@/lib/athleteReview/flow";
import { isRunDistance } from "@/lib/scoring/core";
import { defaultDistanceUnit, type DistanceUnit } from "@/lib/athleteReview/runVolume";
import type {
  AssessmentAnswers,
  ResultSnapshotV1,
} from "@/lib/athleteReview/types";
import { trackAthleteReview } from "@/lib/athleteReview/analytics";
import AssessmentStep, { type AnswerValue } from "./components/AssessmentStep";
import DeliveryScreen from "./components/DeliveryScreen";
import PaywallScreen from "./components/PaywallScreen";
import ReviewScreen from "./components/ReviewScreen";
import {
  EXPIRED_MESSAGE,
  IntroScreen,
  LandingState,
} from "./components/screens";
import { StepNavButtons } from "./components/primitives";
import { haptic } from "@/lib/haptics";
import { blurField, bringIntoView, showScreen } from "@/lib/ui/screen";

type Entry = "booting" | "landing" | "ready";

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

function missingStatus(count: number): string {
  return count === 1
    ? "Answer 1 more question to continue."
    : `Answer ${count} more questions to continue.`;
}

/** The step asking for the target, and what is wrong with it. */
const GOAL_STEP: StepN = 3;
const GOAL_STATUS = "Check your target to continue.";

function goalProblemFor(answers: Partial<AssessmentAnswers>, { inputs }: ResultSnapshotV1) {
  return goalProblem(answers, {
    ...inputs,
    run:
      isRunDistance(inputs.runDistance) && inputs.runSeconds !== null
        ? { distance: inputs.runDistance, seconds: inputs.runSeconds }
        : null,
  });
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
  // Analytics only: answers were already saved when the page loaded. This is
  // what athlete_review_started's mode: "resume" has always meant.
  const resumedOnLoad = useRef(false);
  // True from boot until question 1 shows, when arriving from the score: the
  // intro is never drawn on the way.
  const [openingQuestions, setOpeningQuestions] = useState(false);

  // The screen an on-page Back stepped through history to reach.
  const pendingBack = useRef<FlowView | null>(null);

  const go = useCallback(
    (next: FlowView) => {
      blurField();
      pushView(window.history, PATHNAME, view, next);
    },
    [view],
  );
  const back = useCallback((target: FlowView) => {
    blurField();
    if (goBackTo(window.history, PATHNAME, target) === "back") pendingBack.current = target;
  }, []);

  useEffect(() => {
    const state = readSnapshot();
    if (state.status !== "ok") {
      // Storage is only readable after hydration, so the entry is set here once.
      // eslint-disable-next-line react-hooks/set-state-in-effect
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
      setAnswers(pruneAnswers(withoutRetiredAnswers(saved.answers)));
      setResumeStep(Math.min(STEPS.length, Math.max(1, saved.step)) as StepN);
      resumedOnLoad.current = true;
    }
    setRunUnit(saved?.runUnit ?? defaultDistanceUnit(snap.inputs.unitSystem));
    setEntry("ready");

    // From the score's CTA: straight to question 1, replacing this entry so
    // Back from question 1 still reaches the intro, not the bare ?from= URL.
    const params = new URLSearchParams(window.location.search);
    if (params.get("from") === "score" && viewFromSearch(params).phase === "intro") {
      setOpeningQuestions(true);
      trackAthleteReview("athlete_review_started", {
        mode: resumedOnLoad.current ? "resume" : "fresh",
        source: "score_cta",
      });
      window.history.replaceState(
        {},
        "",
        PATHNAME + viewToSearch({ phase: "assessment", step: 1, editing: false }),
      );
    }
  }, []);

  // Question 1 is showing: the skip is done (adjusted during render, so the
  // intro can be reached normally afterwards, e.g. Back from question 1).
  if (openingQuestions && view.phase !== "intro") setOpeningQuestions(false);

  // A new screen: clear flagged questions. After an on-page
  // Back through history, make sure the screen is the one Back meant (lib/athleteReview/flow.ts settleBack).
  useEffect(() => {
    const expected = pendingBack.current;
    pendingBack.current = null;
    if (expected && settleBack(window.history, PATHNAME, expected, viewFromSearch(window.location.search))) return;
    // Follows the browser's history, an external system; not derivable in render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShowErrors(false);
  }, [viewKey]);

  // The check screen and the paywall need every step answered. A direct link,
  // or a refresh with answers cleared, goes to the intro instead; `shown` keeps
  // the gated screen from rendering for even one frame on the way.
  // An answer that cannot go further (under 16, or a target that makes no
  // sense) goes to its own step.
  const tooYoung = isTooYoung(answers);
  const goalError = snapshot ? goalProblemFor(answers, snapshot) : null;
  const shown = allowedView(view, isQuestionnaireComplete(answers), tooYoung ? 1 : goalError ? GOAL_STEP : null);
  const gated = entry === "ready" && shown !== view;
  const gateSearch = viewToSearch(shown);
  useEffect(() => {
    if (gated) goBackTo(window.history, PATHNAME, viewFromSearch(gateSearch));
  }, [gated, gateSearch]);

  // Answers, the step reached and the distance unit survive a refresh.
  useEffect(() => {
    if (entry !== "ready" || gated || view.phase === "intro" || view.phase === "delivery") return;
    saveAnswers(answers, view.phase === "assessment" ? view.step : STEPS.length, runUnit);
  }, [entry, gated, view, answers, runUnit]);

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
    if (tooYoung) return;
    const missing: string[] = missingRequired(step, answers);
    if (step === GOAL_STEP && goalError) missing.push(goalError.id);
    if (missing.length > 0) {
      setShowErrors(true);
      // Take the athlete to the first unanswered question.
      requestAnimationFrame(() => {
        const question = document.querySelector<HTMLElement>(`[data-question="${missing[0]}"]`);
        question
          ?.querySelector<HTMLElement>('[tabindex="0"], input, textarea')
          ?.focus({ preventScroll: true });
        bringIntoView(question);
      });
      return;
    }
    haptic("continue");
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

  // The entry screens use a wider two-column layout on laptops; the
  // questionnaire keeps its narrow column.
  const isEntry = shown.phase !== "delivery" && (entry === "landing" || shown.phase === "intro");
  const missing =
    showErrors && view.phase === "assessment" ? missingRequired(view.step, answers) : [];
  const shownGoalError = showErrors && view.phase === "assessment" && view.step === GOAL_STEP ? goalError : null;

  const skippingIntro = openingQuestions && shown.phase === "intro";
  // The screen being shown, by name; null while there is nothing to show yet.
  // Delivery runs its own screens (DeliveryScreen).
  const screenKey =
    gated || shown.phase === "delivery" || entry === "booting" || skippingIntro
      ? null
      : entry === "landing"
        ? "landing"
        : viewKey || "intro";

  // Back and Forward are new screens too: without this the browser restores the
  // old scroll position over the heading.
  useEffect(() => {
    window.history.scrollRestoration = "manual";
    return () => {
      window.history.scrollRestoration = "auto";
    };
  }, []);

  // Every new screen starts at its heading. Not when the page is opened on its
  // first screen: nothing changed, so the browser's own start is right.
  const screenRef = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  useEffect(() => {
    if (screenKey === null) return;
    const first = !opened.current;
    opened.current = true;
    if (first && (screenKey === "landing" || screenKey === "intro")) return;
    showScreen(screenRef.current?.querySelector<HTMLElement>("[data-screen-heading]") ?? null);
  }, [screenKey]);

  let content: ReactNode;
  if (shown.phase === "delivery") {
    // Needs no result or answers: a wallet app may return in another tab.
    content = <DeliveryScreen key={viewKey} orderId={shown.orderId} />;
  } else if (entry === "booting" || skippingIntro) {
    content = <div className="min-h-[40vh]" aria-hidden="true" />;
  } else if (entry === "landing" || !snapshot) {
    content = <LandingState notice={landingNotice} />;
  } else if (shown.phase === "assessment") {
    const { step, editing } = shown;
    content = (
      <div>
        <div key={step} className="screen-in">
        <AssessmentStep
          step={step}
          answers={answers}
          unitSystem={snapshot.inputs.unitSystem}
          runUnit={runUnit}
          missing={missing}
          goalError={shownGoalError}
          onChange={setAnswer}
          onRunUnitChange={setRunUnit}
          onContinue={() => continueFromStep(step, editing)}
        />
        </div>
        {tooYoung ? null : (
          <StepNavButtons
            continueLabel={editing ? "Save changes" : step === STEPS.length ? "Check my answers" : "Continue"}
            status={missing.length > 0 ? missingStatus(missing.length) : shownGoalError ? GOAL_STATUS : undefined}
            onBack={() => back(backTarget(step, editing))}
            onContinue={() => continueFromStep(step, editing)}
          />
        )}
      </div>
    );
  } else if (shown.phase === "review") {
    content = (
      <ReviewScreen
        snapshot={snapshot}
        answers={answers}
        runUnit={runUnit}
        onEditStep={(target) => go({ phase: "assessment", step: target, editing: true })}
        onContinue={() => {
          trackAthleteReview("athlete_review_answers_reviewed");
          go({ phase: "paywall" });
        }}
      />
    );
  } else if (shown.phase === "paywall") {
    content = (
      <PaywallScreen
        snapshot={snapshot}
        answers={answers}
        cancelled={isCheckoutCancelled(searchParams.toString())}
        onBack={() => back({ phase: "review" })}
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

  // A question step animates without its action bar, which stays put.
  const animated = screenKey !== null && shown.phase !== "assessment";

  return (
    <div
      ref={screenRef}
      data-screen-top
      className={`mx-auto w-full ${
        isEntry ? "max-w-5xl" : shown.phase === "delivery" ? "max-w-3xl" : "max-w-xl"
      } py-2 sm:py-4`}
    >
      {animated ? (
        <div key={screenKey} className="screen-in">
          {content}
        </div>
      ) : (
        content
      )}
    </div>
  );
}
