"use client";

// Check-your-answers screen: the carried-over benchmark plus every answer, with
// an edit link per section, then on to the paywall.

import { baselineStats } from "@/lib/athleteReview/entryCopy";
import { STEPS, STEP_META, optionLabel, visibleQuestions, type StepNumber } from "@/lib/athleteReview/questions";
import { weeklyRunVolumeLabel, type DistanceUnit, type WeeklyRunVolume } from "@/lib/athleteReview/runVolume";
import type {
  AssessmentAnswers,
  ResultSnapshotV1,
} from "@/lib/athleteReview/types";
import { PlanAssumptions } from "./notices";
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
            className={`-mr-2 rounded-lg px-2 py-2 text-xs font-semibold text-white/60 underline-offset-4 transition hover:text-white hover:underline ${FOCUS_RING}`}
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
  step: StepNumber,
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
      } else if (q.id === "targetLiftValue") {
        display = `${value} ${unitSystem}`;
      } else {
        display = String(value);
      }
    }
    return { label: q.label, value: display };
  });
}

/** Named exactly as the steps are, so "Edit" leads somewhere recognisable. */
const STEP_SECTIONS = STEPS.map((step) => ({ title: STEP_META[step].title, step }));

export default function ReviewScreen({
  snapshot,
  answers,
  runUnit,
  onEditStep,
  onContinue,
}: {
  snapshot: ResultSnapshotV1;
  answers: Partial<AssessmentAnswers>;
  runUnit: DistanceUnit;
  onEditStep: (step: StepNumber) => void;
  onContinue: () => void;
}) {
  const { inputs, display } = snapshot;
  const benchmarkRows = [
    { label: "Hybrid Score", value: String(display.hybridScore) },
    { label: "Tier", value: display.tier },
    { label: "Athlete type", value: display.archetype },
    // Sex changes the score, and this is the one place a mis-tap can be caught.
    // Absent on a 2.0.0 result, which never asked.
    ...(inputs.sex ? [{ label: "Sex", value: inputs.sex === "male" ? "Male" : "Female" }] : []),
    ...baselineStats(inputs),
  ];

  return (
    <div>
      <Kicker>Performance Blueprint · Check</Kicker>
      <h1
        data-screen-heading
        tabIndex={-1}
        className="type-h3 mt-3 text-white outline-none"
      >
        Check your answers
      </h1>
      <p className="mt-1.5 text-sm leading-relaxed text-white/55">
        Check these before we build your Blueprint.
      </p>

      <div className="mt-6 space-y-3">
        <SectionCard title="Your result" rows={benchmarkRows} />
        {STEP_SECTIONS.map(({ title, step }) => (
          <SectionCard
            key={step}
            title={title}
            onEdit={() => onEditStep(step)}
            rows={answerRows(step, answers, inputs.unitSystem, runUnit)}
          />
        ))}
      </div>

      <PlanAssumptions className="mt-6" />

      <p className="mt-6 text-xs leading-relaxed text-white/65">
        The Performance Blueprint provides informational training guidance and
        is not medical advice.
      </p>

      <button type="button" onClick={onContinue} className={`${PRIMARY_BUTTON} mt-4 w-full`}>
        Continue
      </button>
    </div>
  );
}
