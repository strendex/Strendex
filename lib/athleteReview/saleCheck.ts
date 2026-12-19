// The last check before a Blueprint is sold: rules about who may buy and what
// they typed, which the questionnaire already enforces in the browser. Only
// checkout runs it. Reading back a paid order must not: an order is delivered
// under the rules it was sold under. Pure module.

import { confirmationsFor } from "./confirmations";
import { goalProblem, type GoalBenchmark } from "./goalCheck";
import { UNDER_16 } from "./safetyCopy";
import type { AssessmentAnswers } from "./types";

/** Why this cannot be sold, in words for the athlete; null when it can. */
export function saleProblem(answers: AssessmentAnswers, benchmark: GoalBenchmark): string | null {
  if (answers.ageRange === "u16") return UNDER_16.body;
  const unticked = confirmationsFor(answers).find((c) => answers[c.id] !== true);
  if (unticked) return unticked.missing;
  return goalProblem(answers, benchmark)?.message ?? null;
}
