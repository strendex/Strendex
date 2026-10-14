"use client";

// Config-driven renderer for one questionnaire step. All question definitions
// and conditional logic live in lib/athleteReview/questions.ts.

import { useEffect, useRef } from "react";
import {
  STEP_META,
  optionLabel,
  visibleQuestions,
  type QuestionDef,
} from "@/lib/athleteReview/questions";
import { weeklyRunVolumeLabel, type DistanceUnit, type WeeklyRunVolume } from "@/lib/athleteReview/runVolume";
import type { AssessmentAnswers, UnitSystem } from "@/lib/athleteReview/types";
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

/**
 * Keep a keyboard-focused field clear of the sticky header and, on phones, the
 * sticky Back / Continue bar. Browsers do not scroll an element that is inside
 * the viewport but covered by a sticky overlay, so nudge the page instead.
 */
function keepFocusedFieldVisible(target: HTMLElement) {
  const bar = document.querySelector<HTMLElement>("[data-sticky-nav]");
  if (bar?.contains(target)) return; // the bar's own buttons are always visible
  const rect = target.getBoundingClientRect();
  const barTop =
    bar && getComputedStyle(bar).position === "sticky" ? bar.getBoundingClientRect().top : window.innerHeight;
  const headerBottom = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
  const margin = 12;
  if (rect.bottom > barTop - margin) {
    window.scrollBy({ top: rect.bottom - barTop + margin });
  } else if (rect.top < headerBottom + margin) {
    window.scrollBy({ top: rect.top - headerBottom - margin });
  }
}

export default function AssessmentStep({
  step,
  answers,
  unitSystem,
  runUnit,
  missing,
  onChange,
  onRunUnitChange,
}: {
  step: 1 | 2 | 3 | 4 | 5;
  answers: Partial<AssessmentAnswers>;
  unitSystem: UnitSystem;
  runUnit: DistanceUnit;
  /** Required questions to flag, only after Continue was pressed. */
  missing: readonly string[];
  onChange: (id: keyof AssessmentAnswers, value: AnswerValue) => void;
  onRunUnitChange: (unit: DistanceUnit) => void;
}) {
  const meta = STEP_META[step];
  const questions = visibleQuestions(step, answers);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Each new step moves focus to its heading, so keyboard and screen-reader
  // users start at the top of the step instead of on a stale button.
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, [step]);

  return (
    <div
      onFocus={(e) => {
        if (e.target instanceof HTMLElement && e.target !== headingRef.current) keepFocusedFieldVisible(e.target);
      }}
    >
      <StepperHeader
        step={step}
        kicker={meta.kicker}
        title={meta.title}
        sub={meta.sub}
        headingRef={headingRef}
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
                />
              ) : q.kind === "count" ? (
                <CountPicker
                  a11y={a11y}
                  min={q.min ?? 0}
                  max={q.max ?? 7}
                  value={typeof value === "number" ? value : undefined}
                  onChange={(v) => onChange(q.id, v)}
                />
              ) : q.kind === "number" ? (
                <NumberField
                  a11y={a11y}
                  value={typeof value === "number" ? value : undefined}
                  min={q.min}
                  max={q.max}
                  placeholder={placeholderFor(q, unitSystem)}
                  onChange={(v) => onChange(q.id, v)}
                />
              ) : q.kind === "shorttext" ? (
                <ShortTextField
                  a11y={a11y}
                  value={typeof value === "string" ? value : undefined}
                  maxLength={q.maxLength ?? 100}
                  placeholder={q.placeholder}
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
