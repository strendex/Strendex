"use client";

// Config-driven renderer for one questionnaire step. All question definitions
// and conditional logic live in lib/athleteReview/questions.ts.

import { useEffect, useRef } from "react";
import {
  STEP_META,
  isTooYoung,
  nextUnanswered,
  optionLabel,
  visibleQuestions,
  type QuestionDef,
  type StepNumber,
} from "@/lib/athleteReview/questions";
import type { GoalProblem } from "@/lib/athleteReview/goalCheck";
import { weeklyRunVolumeLabel, type DistanceUnit, type WeeklyRunVolume } from "@/lib/athleteReview/runVolume";
import type { AssessmentAnswers, UnitSystem } from "@/lib/athleteReview/types";
import { bringIntoView, keepFieldVisible } from "@/lib/ui/screen";
import { BARBELL_LINE } from "@/lib/athleteReview/safetyCopy";
import { Under16Notice } from "./notices";
import {
  ClearButton,
  CountPicker,
  NumberField,
  OptionCards,
  QuestionShell,
  SegmentedToggle,
  ShortTextField,
  StepperHeader,
  questionIds,
  type ChoiceOption,
  type FieldA11y,
} from "./primitives";

export type AnswerValue = string | number | undefined;

const DISTANCE_UNITS = [
  { value: "km", label: "km" },
  { value: "mi", label: "mi" },
] as const;

function questionOptions(
  q: QuestionDef,
  answers: Partial<AssessmentAnswers>,
  unitSystem: UnitSystem,
  runUnit: DistanceUnit,
): ChoiceOption[] {
  const excluded = q.excludeValue?.(answers) ?? null;
  return (q.options ?? [])
    .filter((o) => o.value !== excluded)
    .map((o) => {
      if (!q.distanceUnitToggle) {
        return { value: o.value, label: optionLabel(q, o.value, unitSystem) };
      }
      // Same stored value in either unit; miles also show the exact km band.
      const value = o.value as WeeklyRunVolume;
      return {
        value: o.value,
        label: weeklyRunVolumeLabel(value, runUnit),
        sublabel: runUnit === "mi" && value !== "none" ? weeklyRunVolumeLabel(value, "km") : undefined,
      };
    });
}

function helperFor(q: QuestionDef, unitSystem: UnitSystem, runUnit: DistanceUnit): string | undefined {
  if (q.id === "targetLiftValue") return `Optional · in ${unitSystem}`;
  if (q.distanceUnitToggle && runUnit === "mi") {
    return "Miles are approximate. Each answer's km band is shown beneath it.";
  }
  return q.helper;
}

function placeholderFor(q: QuestionDef, unitSystem: UnitSystem): string | undefined {
  if (q.id === "targetLiftValue") return unitSystem === "kg" ? "e.g. 100" : "e.g. 225";
  return q.placeholder;
}

export const MISSING_ANSWER = "Answer this to continue.";

function questionElement(root: HTMLElement | null, id: string): HTMLElement | null {
  return root?.querySelector<HTMLElement>(`[data-question="${id}"]`) ?? null;
}

export default function AssessmentStep({
  step,
  answers,
  unitSystem,
  runUnit,
  missing,
  goalError = null,
  onChange,
  onRunUnitChange,
  onContinue,
}: {
  step: StepNumber;
  answers: Partial<AssessmentAnswers>;
  unitSystem: UnitSystem;
  runUnit: DistanceUnit;
  /** Required questions to flag, only after Continue was pressed. */
  missing: readonly string[];
  /** What is wrong with the typed target, only after Continue was pressed. */
  goalError?: GoalProblem | null;
  onChange: (id: keyof AssessmentAnswers, value: AnswerValue) => void;
  onRunUnitChange: (unit: DistanceUnit) => void;
  onContinue: () => void;
}) {
  const meta = STEP_META[step];
  // Under 16: only the question they answered stays, so a mis-tap can be fixed.
  const tooYoung = isTooYoung(answers);
  const questions = visibleQuestions(step, answers).filter((q) => !tooYoung || q.id === "ageRange");
  const root = useRef<HTMLDivElement>(null);
  // The question just answered with a tap: once its answer is in (it can reveal
  // or hide others), the next unanswered one comes into view.
  const picked = useRef<string | null>(null);

  useEffect(() => {
    const from = picked.current;
    if (from === null) return;
    picked.current = null;
    if (isTooYoung(answers)) return;
    const next = nextUnanswered(step, answers, from);
    if (next) bringIntoView(questionElement(root.current, next.id));
  }, [step, answers]);

  /** The keyboard's Next / Go: the next unanswered question, else Continue. */
  function onEnter(from: string) {
    const next = nextUnanswered(step, answers, from);
    if (!next) {
      onContinue();
      return;
    }
    const question = questionElement(root.current, next.id);
    const field = question?.querySelector<HTMLElement>("input, textarea");
    if (field) field.focus();
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    bringIntoView(question);
  }

  return (
    <div
      ref={root}
      // Answers are buttons, so autocapture would record them as click text
      // ("Injury or movement limitation", "Under 16"). Keep every click in the
      // questionnaire out of PostHog; step completion is a custom event
      // (athlete_review_step_completed) and is unaffected.
      className="ph-no-capture"
      onFocus={(e) => {
        if (!e.target.matches("[data-screen-heading]")) keepFieldVisible(e.target);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return;
        const from = e.target.closest<HTMLElement>("[data-question]")?.dataset.question;
        if (!from) return;
        e.preventDefault();
        onEnter(from);
      }}
    >
      <StepperHeader
        step={step}
        kicker={meta.kicker}
        title={meta.title}
        sub={meta.sub}
      />
      {/* Most people arrive here from the score page, past the intro: they learn what the plan needs before answering anything. */}
      {step === 1 ? <p className="mt-1.5 text-sm leading-relaxed text-white/65">{BARBELL_LINE}</p> : null}
      <div className="mt-8 space-y-9">
        {questions.map((q) => {
          const value = answers[q.id];
          const ids = questionIds(q.id);
          const helper = helperFor(q, unitSystem, runUnit);
          const error = missing.includes(q.id) ? MISSING_ANSWER : goalError?.id === q.id ? goalError.message : undefined;
          const invalid = error !== undefined;
          const notice = typeof value === "string" ? q.notices?.[value] : undefined;
          const a11y: FieldA11y = {
            labelledBy: ids.label,
            describedBy: [helper ? ids.help : null, invalid ? ids.error : null].filter(Boolean).join(" "),
            invalid,
          };
          return (
            <QuestionShell
              key={q.id}
              id={q.id}
              label={q.label}
              helper={helper}
              error={error}
              aside={
                q.distanceUnitToggle ? (
                  <SegmentedToggle
                    label="Distance unit"
                    options={DISTANCE_UNITS}
                    value={runUnit}
                    onChange={onRunUnitChange}
                  />
                ) : q.kind === "options" && !q.required && value !== undefined ? (
                  <ClearButton label={q.label} onClear={() => onChange(q.id, undefined)} />
                ) : null
              }
            >
              {q.kind === "options" ? (
                <OptionCards
                  a11y={a11y}
                  options={questionOptions(q, answers, unitSystem, runUnit)}
                  value={typeof value === "string" ? value : undefined}
                  compact={q.compact === true}
                  onChange={(v) => onChange(q.id, v)}
                  onPick={() => {
                    picked.current = q.id;
                  }}
                />
              ) : q.kind === "count" ? (
                <CountPicker
                  a11y={a11y}
                  min={q.min ?? 0}
                  max={q.max ?? 7}
                  value={typeof value === "number" ? value : undefined}
                  onChange={(v) => onChange(q.id, v)}
                  onPick={() => {
                    picked.current = q.id;
                  }}
                />
              ) : q.kind === "number" ? (
                <NumberField
                  a11y={a11y}
                  value={typeof value === "number" ? value : undefined}
                  min={q.min}
                  max={q.max}
                  placeholder={placeholderFor(q, unitSystem)}
                  enterKeyHint={nextUnanswered(step, answers, q.id) ? "next" : "go"}
                  onChange={(v) => onChange(q.id, v)}
                />
              ) : q.kind === "shorttext" ? (
                <ShortTextField
                  a11y={a11y}
                  value={typeof value === "string" ? value : undefined}
                  maxLength={q.maxLength ?? 100}
                  placeholder={q.placeholder}
                  enterKeyHint={nextUnanswered(step, answers, q.id) ? "next" : "go"}
                  onChange={(v) => onChange(q.id, v)}
                />
              ) : null}
              {notice ? (
                <p role="status" className="mt-3 rounded-xl border border-white/15 bg-white/[0.03] px-4 py-3 text-sm leading-relaxed text-white/85">
                  {notice}
                </p>
              ) : null}
            </QuestionShell>
          );
        })}
        {tooYoung ? <Under16Notice /> : null}
      </div>
    </div>
  );
}
