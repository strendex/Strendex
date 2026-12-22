// Is a calculator step ready to leave?
//
// PURE MODULE: no React, no DOM.
//
// No rule of its own: every answer comes from the validator the submission and
// the server use (buildScoreRequestDraft) and from parseReps, so the messages
// are the existing ones. A step is checked before the later steps are filled
// in, so what is not there yet is replaced by a stand-in that always passes and
// only errors about the step's own fields are reported.

import { parseReps } from "@/lib/scoring/oneRepMax";
import { buildScoreRequestDraft, type ScoreFormValues, type SubmissionError } from "./scoreSubmission";

export type Lift = "bench" | "squat" | "deadlift";
export const LIFTS: readonly Lift[] = ["bench", "squat", "deadlift"];

export type StepNumber = 1 | 2 | 3;

export type StepForm = {
  /** Lifts are already maxes here: as typed, or estimated from a set. */
  form: ScoreFormValues;
  /** The reps text of each lift entered as weight × reps; null for a typed max. */
  reps: Record<Lift, string | null>;
};

/** A run every distance rule accepts. */
const STAND_IN_RUN = { runDistance: "5k", runSeconds: 25 * 60, runTimeText: "25:00" } as const;

/** Lifts equal to bodyweight pass every lift rule for any accepted bodyweight. */
const standInLifts = (form: ScoreFormValues) => ({ bench: form.bodyweight, squat: form.bodyweight, deadlift: form.bodyweight });

/** For checking a later step alone: nothing about step 1 can be what fails. */
function withBasics(form: ScoreFormValues): ScoreFormValues {
  const named = { ...form, displayName: "", sex: form.sex ?? ("male" as const) };
  const bodyweight = check({ ...named, ...standInLifts(named), ...STAND_IN_RUN }, ["bodyweight"])
    ? { lb: "180", kg: "80" }[form.unitSystem]
    : form.bodyweight;
  return { ...named, bodyweight };
}

function check(form: ScoreFormValues, owned: readonly string[]): SubmissionError | null {
  const built = buildScoreRequestDraft(form);
  return !built.ok && built.error.field && owned.includes(built.error.field) ? built.error : null;
}

function basicsProblem({ form }: StepForm): SubmissionError | null {
  return check({ ...form, ...standInLifts(form), ...STAND_IN_RUN }, ["bodyweight", "sex", "display_name"]);
}

/** Bodyweight on its own, whatever else on step 1 is still empty. */
export function bodyweightProblem({ form }: StepForm): SubmissionError | null {
  return check(
    { ...form, displayName: "", sex: form.sex ?? "male", ...standInLifts(form), ...STAND_IN_RUN },
    ["bodyweight"],
  );
}

/** One lift on its own: its reps first, since without them there is no max to check. */
export function liftProblem(lift: Lift, { form, reps }: StepForm): SubmissionError | null {
  const text = reps[lift];
  if (text !== null) {
    const parsed = parseReps(text);
    if (!parsed.ok) {
      return { code: "INVALID_REPS", field: `${lift}_reps`, message: parsed.message, canRetry: false };
    }
  }
  const basics = withBasics(form);
  return check({ ...basics, ...standInLifts(basics), [lift]: form[lift], ...STAND_IN_RUN }, [lift]);
}

/** The first thing on `step` that stops it from being left, or null when it is ready. */
export function stepProblem(step: StepNumber, input: StepForm): SubmissionError | null {
  if (step === 1) return basicsProblem(input);
  if (step === 2) {
    // Every lift's reps before any lift's limits, as Continue has always checked them.
    const problems = LIFTS.map((lift) => liftProblem(lift, input));
    return problems.find((p) => p?.code === "INVALID_REPS") ?? problems.find((p) => p !== null) ?? null;
  }
  const basics = withBasics(input.form);
  return check({ ...basics, ...standInLifts(basics) }, ["run_distance", "run_seconds"]);
}
