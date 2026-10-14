"use client";

// Check-your-answers screen: the carried-over benchmark plus every answer, with
// an edit link per section, then the build action.

import { useEffect, useRef } from "react";
import { baselineStats } from "@/lib/athleteReview/entryCopy";
import { optionLabel, visibleQuestions } from "@/lib/athleteReview/questions";
import { weeklyRunVolumeLabel, type DistanceUnit, type WeeklyRunVolume } from "@/lib/athleteReview/runVolume";
import type {
  AssessmentAnswers,
  ResultSnapshotV1,
} from "@/lib/athleteReview/types";
import { FOCUS_RING, Kicker, PRIMARY_BUTTON } from "./primitives";

function SectionCard({
  title,
  onEdit,
  rows,
}: {
  title: string;
  onEdit?: () => void;
  rows: { label: string; value: string }[];
}) {
  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.02] px-5 pb-4 pt-3">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-white">{title}</h2>
        {onEdit ? (
          <button
            type="button"
            onClick={onEdit}
            aria-label={`Edit ${title.toLowerCase()}`}
            className={`-mr-2 rounded-lg px-2 py-2 text-[13px] font-semibold text-white/60 underline-offset-4 transition hover:text-white hover:underline ${FOCUS_RING}`}
          >
            Edit
          </button>
        ) : null}
      </div>
      <dl className="mt-1 space-y-2">
        {rows.map((r) => (
          <div key={r.label} className="flex justify-between gap-4 text-sm">
            <dt className="text-white/50">{r.label}</dt>
            <dd className="min-w-0 text-right text-white/90">{r.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function answerRows(
  step: 1 | 2 | 3 | 4 | 5,
  answers: Partial<AssessmentAnswers>,
  unitSystem: "lb" | "kg",
  runUnit: DistanceUnit,
): { label: string; value: string }[] {
  return visibleQuestions(step, answers).map((q) => {
    const value = answers[q.id];
    let display = "—";
    if (value !== undefined) {
      if (q.distanceUnitToggle && runUnit === "mi" && value !== "none") {
        // Miles are an approximate reading of the km band the answer stores.
        const band = value as WeeklyRunVolume;
        display = `${weeklyRunVolumeLabel(band, "mi")} (${weeklyRunVolumeLabel(band, "km")})`;
      } else if (q.kind === "options") {
        display = optionLabel(q, value, q.distanceUnitToggle ? runUnit : unitSystem);
      } else if (q.kind === "freetext") {
        const text = String(value);
        display = text.length > 60 ? `${text.slice(0, 60)}…` : text;
      } else if (q.id === "targetLiftValue") {
        display = `${value} ${unitSystem}`;
      } else {
        display = String(value);
      }
    }
    return { label: q.label, value: display };
  });
}

const STEP_SECTIONS: { title: string; step: 1 | 2 | 3 | 4 | 5 }[] = [
  { title: "Athlete context", step: 1 },
  { title: "Current training", step: 2 },
  { title: "Goals", step: 3 },
  { title: "Recovery and constraints", step: 4 },
  { title: "Final context", step: 5 },
];

export default function ReviewScreen({
  snapshot,
  answers,
  runUnit,
  isGenerating,
  onEditStep,
  onGenerate,
}: {
  snapshot: ResultSnapshotV1;
  answers: Partial<AssessmentAnswers>;
  runUnit: DistanceUnit;
  isGenerating: boolean;
  onEditStep: (step: 1 | 2 | 3 | 4 | 5) => void;
  onGenerate: () => void;
}) {
  const { inputs, display } = snapshot;
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  const benchmarkRows = [
    { label: "Hybrid Score", value: String(display.hybridScore) },
    { label: "Tier", value: display.tier },
    { label: "Athlete type", value: display.archetype },
    ...baselineStats(inputs),
  ];

  // Hide the free-text section entirely when nothing was written.
  const visibleSections = STEP_SECTIONS.filter(
    ({ step }) =>
      step !== 5 ||
      visibleQuestions(5, answers).some((q) => answers[q.id] !== undefined),
  );

  return (
    <div>
      <Kicker>Performance Blueprint · Check</Kicker>
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="mt-3 text-[22px] font-semibold leading-tight text-white outline-none sm:text-2xl"
      >
        Check your answers
      </h1>
      <p className="mt-1.5 text-sm leading-relaxed text-white/55">
        Your Blueprint is built from these. Your score is recalculated from your
        original numbers when it is built.
      </p>

      <div className="mt-6 space-y-3">
        <SectionCard title="Your result" rows={benchmarkRows} />
        {visibleSections.map(({ title, step }) => (
          <SectionCard
            key={step}
            title={title}
            onEdit={() => onEditStep(step)}
            rows={answerRows(step, answers, inputs.unitSystem, runUnit)}
          />
        ))}
      </div>

      <p className="mt-6 text-xs leading-relaxed text-white/45">
        The Performance Blueprint provides informational training guidance and
        is not medical advice.
      </p>

      <button
        type="button"
        onClick={onGenerate}
        disabled={isGenerating}
        className={`${PRIMARY_BUTTON} mt-4 w-full disabled:opacity-40`}
      >
        Build my Blueprint
      </button>
    </div>
  );
}
