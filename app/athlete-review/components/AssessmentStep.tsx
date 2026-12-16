"use client";

// Config-driven renderer for one questionnaire step. All question definitions
// and conditional logic live in lib/athleteReview/questions.ts.

import { useEffect, useRef } from "react";
import {
  STEP_META,
  nextUnanswered,
  optionLabel,
  visibleQuestions,
  type QuestionDef,
} from "@/lib/athleteReview/questions";
import { weeklyRunVolumeLabel, type DistanceUnit, type WeeklyRunVolume } from "@/lib/athleteReview/runVolume";
import type { AssessmentAnswers, UnitSystem } from "@/lib/athleteReview/types";
import { bringIntoView, keepFieldVisible } from "@/lib/ui/screen";
import {
  ClearButton,
  CountPicker,
  LimitedTextArea,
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
  onChange,
  onRunUnitChange,
  onContinue,
}: {
  step: 1 | 2 | 3 | 4 | 5;
  answers: Partial<AssessmentAnswers>;
  unitSystem: UnitSystem;
  runUnit: DistanceUnit;
  /** Required questions to flag, only after Continue was pressed. */
  missing: readonly string[];
  onChange: (id: keyof AssessmentAnswers, value: AnswerValue) => void;
  onRunUnitChange: (unit: DistanceUnit) => void;
  onContinue: () => void;
}) {
  const meta = STEP_META[step];
  const questions = visibleQuestions(step, answers);
  const root = useRef<HTMLDivElement>(null);
  // The question just answered with a tap: once its answer is in (it can reveal
  // or hide others), the next unanswered one comes into view.
  const picked = useRef<string | null>(null);

  useEffect(() => {
    const from = picked.current;
    if (from === null) return;
    picked.current = null;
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
      <div className="mt-8 space-y-9">
        {questions.map((q) => {
          const value = answers[q.id];
          const ids = questionIds(q.id);
          const helper = helperFor(q, unitSystem, runUnit);
          const invalid = missing.includes(q.id);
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
              error={invalid ? MISSING_ANSWER : undefined}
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
              ) : (
                <LimitedTextArea
                  a11y={a11y}
                  value={typeof value === "string" ? value : undefined}
                  maxLength={q.maxLength ?? 500}
                  onChange={(v) => onChange(q.id, v)}
                />
              )}
            </QuestionShell>
          );
        })}
      </div>
    </div>
  );
}
