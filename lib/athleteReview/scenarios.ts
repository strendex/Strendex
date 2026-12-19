// Deterministic "what-if" score scenarios for the Athlete Review.
// All math builds on lib/scoring.ts — the AI never produces these numbers.
// Projected inputs are clamped to the same validity caps as /api/submit so a
// simulated athlete is always a legal athlete.

import {
  clamp,
  computeScore,
  type ScoringDataset,
  type ScoringInput,
  type ScoringResult,
} from "@/lib/scoring";
import { engineFor, type ScoreEngine, type ScoreVersion } from "@/lib/scoring/core";
import type { GoalOption, PriorityLift, Scenario, ScenarioId } from "./types";

const HORIZON_WEEKS = 8;

// The size of each run cut, in the seconds that score version stores: half
// marathon in 2.0.0, 5K in 3.0.0. The 3.0.0 limits are the 2.0.0 ones shrunk
// from a half marathon to a 5K (÷ 4.6), so the same athlete gets a similar target.
const RUN_CUTS: Record<ScoreVersion, { pushMin: number; pushMax: number; balancedMin: number }> = {
  "2.0.0": { pushMin: 120, pushMax: 480, balancedMin: 60 },
  "3.0.0": { pushMin: 26, pushMax: 104, balancedMin: 13 },
};

const AT_ENDURANCE_CAP =
  "Your run time already earns the maximum endurance index, so a faster time would not raise your Hybrid Score.";

/**
 * The projected faster time, or null when there is no improvement to project:
 * endurance is already at its top, or the floor leaves nothing to cut. The floor
 * is the time that already earns the most (a faster one scores nothing more). It
 * sits inside the submission window, so a projected athlete is always one POST
 * /api/score would accept. Never returns a time that is slower than, or equal
 * to, the athlete's own.
 */
function fasterEnduranceSeconds(
  engine: ScoreEngine,
  reference: number[],
  current: number,
  cut: number,
): number | null {
  if (engine.atRunTop(current, reference)) return null;
  const projected = Math.max(engine.fastestUseful(reference), current - cut);
  return projected < current ? projected : null;
}

const LIFT_CAPS = {
  bench: { abs: 318, ratio: 3.2 },
  squat: { abs: 409, ratio: 4.0 },
  deadlift: { abs: 454, ratio: 4.5 },
} as const;

type LiftKey = "bench" | "squat" | "deadlift";

function capLift(kind: LiftKey, valueKg: number, bodyweightKg: number): number {
  const cap = LIFT_CAPS[kind];
  return Math.min(valueKg, cap.abs, cap.ratio * bodyweightKg);
}

function bumpLift(
  kind: LiftKey,
  currentKg: number | null,
  pct: number,
  bodyweightKg: number,
): number | null {
  if (currentKg === null) return null;
  const raised = currentKg * (1 + pct / 100);
  return Number(capLift(kind, raised, bodyweightKg).toFixed(1));
}

function formatSeconds(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

function project(
  base: Scenario,
  modified: ScoringInput,
  dataset: ScoringDataset,
  current: ScoringResult,
  version: ScoreVersion,
): Scenario {
  const scored = computeScore(modified, dataset, version);
  return {
    ...base,
    projected: {
      hq: scored.hq,
      tier: scored.tier,
      strengthPercentile: scored.strengthPercentile,
      endurancePercentile: scored.endurancePercentile,
      hqDelta: scored.hq - current.hq,
      // Exactly what was scored above, caps included — the report's lift and
      // run targets are read from here, never recomputed.
      inputs: {
        benchKg: modified.benchKg,
        squatKg: modified.squatKg,
        deadliftKg: modified.deadliftKg,
        enduranceSeconds: modified.enduranceSeconds,
      },
    },
  };
}

export function computeScenarios(args: {
  input: ScoringInput;
  dataset: ScoringDataset;
  current: ScoringResult;
  primaryGoal: GoalOption;
  priorityLift?: PriorityLift;
  /** The version `current` was scored with. */
  version?: ScoreVersion;
}): Scenario[] {
  const { input, dataset, current, primaryGoal, priorityLift, version = "2.0.0" } = args;
  const engine = engineFor(version);
  const cuts = RUN_CUTS[version];
  const hasEndurance = input.enduranceSeconds !== null;
  const hasLift =
    input.benchKg !== null || input.squatKg !== null || input.deadliftKg !== null;

  // --- Endurance push: ~4% faster (clamped 2:00–8:00 off a half marathon), lifts held ---
  let endurancePush: Scenario = {
    id: "endurance_push",
    title: `${HORIZON_WEEKS}-week endurance push`,
    description: "Add an endurance time to unlock this scenario.",
    horizonWeeks: HORIZON_WEEKS,
    available: hasEndurance,
    changes: {
      enduranceSecondsDelta: null,
      benchPct: 0,
      squatPct: 0,
      deadliftPct: 0,
    },
    projected: null,
    isPrimary: false,
  };
  const pushSeconds =
    input.enduranceSeconds !== null
      ? fasterEnduranceSeconds(
          engine,
          dataset.enduranceScores,
          input.enduranceSeconds,
          clamp(Math.round(input.enduranceSeconds * 0.04), cuts.pushMin, cuts.pushMax),
        )
      : null;
  if (input.enduranceSeconds !== null && pushSeconds === null) {
    endurancePush = {
      ...endurancePush,
      available: false,
      description: AT_ENDURANCE_CAP,
      unavailableReason: "endurance_at_cap",
    };
  } else if (input.enduranceSeconds !== null && pushSeconds !== null) {
    const newSeconds = pushSeconds;
    const actualCut = input.enduranceSeconds - newSeconds;
    endurancePush = project(
      {
        ...endurancePush,
        description: `Bring your endurance benchmark down by about ${formatSeconds(actualCut)} while holding your current lifts.`,
        changes: {
          enduranceSecondsDelta: -actualCut,
          benchPct: 0,
          squatPct: 0,
          deadliftPct: 0,
        },
      },
      { ...input, enduranceSeconds: newSeconds },
      dataset,
      current,
      version,
    );
  }

  // --- Strength push: priority lift +7.5%, other entered lifts +2.5% ---
  let strengthPush: Scenario = {
    id: "strength_push",
    title: `${HORIZON_WEEKS}-week strength push`,
    description: "Add at least one lift to unlock this scenario.",
    horizonWeeks: HORIZON_WEEKS,
    available: hasLift,
    changes: {
      enduranceSecondsDelta: null,
      benchPct: 0,
      squatPct: 0,
      deadliftPct: 0,
    },
    projected: null,
    isPrimary: false,
  };
  if (hasLift) {
    const spreadAll = priorityLift === "overall";
    const focus: LiftKey | null = spreadAll
      ? null
      : priorityLift && input[`${priorityLift}Kg`] !== null
        ? priorityLift
        : engine.weakestLift(input);

    const pctFor = (key: LiftKey): number => {
      if (input[`${key}Kg`] === null) return 0;
      if (spreadAll) return 5;
      return key === focus ? 7.5 : 2.5;
    };

    const bench = pctFor("bench");
    const squat = pctFor("squat");
    const dead = pctFor("deadlift");

    const focusLabel = spreadAll
      ? "all entered lifts by ~5%"
      : `your ${focus} by ~7.5% and other lifts by ~2.5%`;

    strengthPush = project(
      {
        ...strengthPush,
        description: `Raise ${focusLabel} while holding your endurance where it is.`,
        changes: {
          enduranceSecondsDelta: null,
          benchPct: bench,
          squatPct: squat,
          deadliftPct: dead,
        },
      },
      {
        ...input,
        benchKg: bumpLift("bench", input.benchKg, bench, input.bodyweightKg),
        squatKg: bumpLift("squat", input.squatKg, squat, input.bodyweightKg),
        deadliftKg: bumpLift(
          "deadlift",
          input.deadliftKg,
          dead,
          input.bodyweightKg,
        ),
      },
      dataset,
      current,
      version,
    );
  }

  // --- Balanced: endurance −2% (min 1:00 off a half marathon) and entered lifts +3% ---
  let balanced: Scenario = {
    id: "balanced",
    title: `${HORIZON_WEEKS}-week balanced build`,
    description:
      "Add both an endurance time and at least one lift to unlock this scenario.",
    horizonWeeks: HORIZON_WEEKS,
    available: hasEndurance && hasLift,
    changes: {
      enduranceSecondsDelta: null,
      benchPct: 0,
      squatPct: 0,
      deadliftPct: 0,
    },
    projected: null,
    isPrimary: false,
  };
  const balancedSeconds =
    input.enduranceSeconds !== null
      ? fasterEnduranceSeconds(
          engine,
          dataset.enduranceScores,
          input.enduranceSeconds,
          Math.max(cuts.balancedMin, Math.round(input.enduranceSeconds * 0.02)),
        )
      : null;
  if (input.enduranceSeconds !== null && hasLift && balancedSeconds === null) {
    // No endurance half to balance; the strength push covers the lifts.
    balanced = {
      ...balanced,
      available: false,
      description: AT_ENDURANCE_CAP,
      unavailableReason: "endurance_at_cap",
    };
  } else if (input.enduranceSeconds !== null && hasLift && balancedSeconds !== null) {
    const newSeconds = balancedSeconds;
    const actualCut = input.enduranceSeconds - newSeconds;
    balanced = project(
      {
        ...balanced,
        description: `Take about ${formatSeconds(actualCut)} off your endurance benchmark and add ~3% to your lifts at the same time.`,
        changes: {
          enduranceSecondsDelta: -actualCut,
          benchPct: input.benchKg !== null ? 3 : 0,
          squatPct: input.squatKg !== null ? 3 : 0,
          deadliftPct: input.deadliftKg !== null ? 3 : 0,
        },
      },
      {
        ...input,
        enduranceSeconds: newSeconds,
        benchKg: bumpLift("bench", input.benchKg, 3, input.bodyweightKg),
        squatKg: bumpLift("squat", input.squatKg, 3, input.bodyweightKg),
        deadliftKg: bumpLift("deadlift", input.deadliftKg, 3, input.bodyweightKg),
      },
      dataset,
      current,
      version,
    );
  }

  // --- Primary selection: goal override first, then percentile gap ---
  const gap = current.strengthPercentile - current.endurancePercentile;
  let primaryId: ScenarioId;
  let reason: NonNullable<Scenario["selectedFor"]>;
  if (primaryGoal === "strength") [primaryId, reason] = ["strength_push", "goal"];
  else if (primaryGoal === "endurance" || primaryGoal === "race_prep")
    [primaryId, reason] = ["endurance_push", "goal"];
  else if (gap >= 15) [primaryId, reason] = ["endurance_push", "lower_side"];
  else if (gap <= -15) [primaryId, reason] = ["strength_push", "lower_side"];
  else [primaryId, reason] = ["balanced", "close_profile"];

  const ordered = [endurancePush, strengthPush, balanced];
  const intended = ordered.find((s) => s.id === primaryId && s.available);
  const chosen = intended ?? ordered.find((s) => s.available);
  if (chosen) {
    chosen.isPrimary = true;
    // Why it was chosen — the rule above, recorded for the report to explain.
    chosen.selectedFor = intended ? reason : "only_option";
  }

  // Primary first, remaining in stable order.
  return ordered.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
}
