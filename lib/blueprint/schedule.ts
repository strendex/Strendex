// The week's shape for the Blueprint plan engine: which day holds what, and
// what goes in each lift session. Pure module — tables, no arithmetic.
//
// Day codes (Monday first):
//   H  lift, heavy legs allowed       L  lift, light legs only
//   F  full-body lift                 C  one-day plan: full-body lift, then a short easy run
//   E  easy run    T  tempo run    I  intervals    LR  long run    LT  long run with tempo finish
//   -  rest
//
// Rule every order keeps: no heavy-legs lift (H, F, C) the day before a long
// or quality run (T, I, LR, LT), counting Sunday → Monday.

import type { PlanLimits } from "@/lib/athleteReview/planLimits";
import type { DayName, LiftId, LiftLoad, LiftRole, SlotCode, TemplateId } from "./types";

export const DAY_NAMES: readonly DayName[] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type Order = readonly SlotCode[];

const STRENGTH_6: Order = ["H", "E", "T", "H", "-", "L", "LR"];
const STRENGTH_5: Order = ["H", "-", "T", "H", "-", "L", "LR"];
const ENDURANCE_6: Order = ["H", "E", "I", "L", "T", "-", "LR"];
const ENDURANCE_5: Order = ["H", "E", "-", "L", "T", "-", "LR"];
/**
 * BALANCED with five days when endurance trails: two lifts and three runs. Both
 * lift days can be heavy (each is followed by an easy run or rest), so every
 * main lift gets a working-weight day: A (squat) and B (deadlift).
 */
const BALANCED_5_ENDURANCE: Order = ["H", "E", "T", "H", "-", "-", "LR"];
const ALL_4: Order = ["H", "-", "T", "H", "-", "-", "LR"];
const STRENGTH_3: Order = ["H", "-", "H", "-", "-", "LT", "-"];
const ENDURANCE_3: Order = ["F", "-", "T", "-", "-", "LR", "-"];
const ALL_2: Order = ["F", "-", "-", "LT", "-", "-", "-"];
const ALL_1: Order = ["C", "-", "-", "-", "-", "-", "-"];

/** Sessions a layout of `days` training days holds: seven days still keeps a rest day. */
export const sessionsForDays = (days: number) => Math.min(Math.max(days, 1), 6);

/**
 * The day order for a template and a number of training days (1–7). BALANCED
 * with five days follows the trailing side: two lifts and three runs when
 * endurance trails, three lifts and two runs otherwise.
 */
export function dayOrder(
  template: TemplateId,
  days: number,
  trailingSide: "strength" | "endurance" | null,
): SlotCode[] {
  const d = sessionsForDays(days);
  if (d === 1) return [...ALL_1];
  if (d === 2) return [...ALL_2];
  if (d === 4) return [...ALL_4];
  if (template === "endurance_focus") return [...(d >= 6 ? ENDURANCE_6 : d === 5 ? ENDURANCE_5 : ENDURANCE_3)];
  if (d === 3) return [...STRENGTH_3];
  if (d === 5 && template === "balanced" && trailingSide === "endurance") return [...BALANCED_5_ENDURANCE];
  return [...(d >= 6 ? STRENGTH_6 : STRENGTH_5)];
}

export const RUN_CODES: readonly SlotCode[] = ["E", "T", "I", "LR", "LT"];
export const LIFT_CODES: readonly SlotCode[] = ["H", "L", "F", "C"];
const HEAVY_LEG_CODES: readonly SlotCode[] = ["H", "F", "C"];
const DEMANDING_RUN_CODES: readonly SlotCode[] = ["T", "I", "LR", "LT"];

/** Runs dropped first when planLimits allows fewer run sessions: easy, then intervals, then tempo. */
const RUN_DROP_ORDER: readonly SlotCode[] = ["E", "I", "T", "LT", "LR"];

/** The order with runs over limits.maxRunSessions turned into rest days. */
export function withRunLimit(order: SlotCode[], limits: Pick<PlanLimits, "maxRunSessions">): SlotCode[] {
  const out = [...order];
  // The one-day combined session is the only session; it is never dropped.
  if (out.includes("C")) return out;
  const runs = () => out.filter((c) => RUN_CODES.includes(c)).length;
  for (const code of RUN_DROP_ORDER) {
    while (runs() > limits.maxRunSessions) {
      const i = out.indexOf(code);
      if (i < 0) break;
      out[i] = "-";
    }
  }
  return out;
}

/** Whether every heavy-legs day is followed by something other than a long or quality run. */
export function keepsHeavyLegsRule(order: readonly SlotCode[]): boolean {
  return order.every((code, i) => !HEAVY_LEG_CODES.includes(code) || !DEMANDING_RUN_CODES.includes(order[(i + 1) % 7]));
}

// ---- Lift sessions ------------------------------------------------------------

export type SetSpec = { lift: LiftId; sets: number; reps: string; load: LiftLoad; role: LiftRole };

const set = (lift: LiftId, sets: number, reps: string, load: LiftLoad, role: LiftRole): SetSpec => ({
  lift, sets, reps, load, role,
});
const P = (lift: LiftId, load: LiftLoad = "working", reps = "5–8") => set(lift, 4, reps, load, "priority");
const MAIN = (lift: LiftId) => set(lift, 3, "5", "working", "main");
const LIGHT = (lift: LiftId) => set(lift, 2, "5", "light", "light");

export type StrengthFocus = LiftId | "overall";

/** The rotation of the first lift for "overall" strength, and the lift that follows it. */
const ROTATION: readonly LiftId[] = ["bench", "squat", "deadlift"];

/**
 * STRENGTH FOCUS sessions. A/B are heavy-legs days, C is the light-legs day.
 * The priority lift opens every session at 4 × 5–8; on the light-legs day a
 * squat or deadlift priority drops to light weight (and deadlift to sets of 5),
 * so there are never more than two heavy deadlift sessions a week.
 */
function strengthSession(focus: StrengthFocus, slot: "A" | "B" | "C"): SetSpec[] {
  switch (focus) {
    case "bench":
      return slot === "A"
        ? [P("bench"), MAIN("squat")]
        : slot === "B"
          ? [P("bench"), MAIN("deadlift")]
          : [P("bench"), LIGHT("squat"), LIGHT("deadlift")];
    case "squat":
      return slot === "A"
        ? [P("squat"), MAIN("bench")]
        : slot === "B"
          ? [P("squat"), MAIN("deadlift")]
          : [P("squat", "light"), LIGHT("bench")];
    case "deadlift":
      return slot === "A"
        ? [P("deadlift"), MAIN("bench")]
        : slot === "B"
          ? [P("deadlift"), MAIN("squat")]
          : [P("deadlift", "light", "5"), LIGHT("bench"), LIGHT("squat")];
    case "overall":
      return slot === "A"
        ? [P("squat"), MAIN("bench")]
        : slot === "B"
          ? [P("deadlift"), MAIN("bench")]
          : [P("bench"), LIGHT("squat")];
  }
}

const BAL = (lift: LiftId) => set(lift, 3, "5–8", "working", "main");
const MAINT = (lift: LiftId, load: LiftLoad = "working") => set(lift, 3, "5", load, load === "working" ? "maintenance" : "light");

/**
 * The sets for one lift day.
 * - `slot`: A/B/C for STRENGTH and BALANCED (C = light legs), H/L for ENDURANCE,
 *   F for a full-body day.
 * - `rotationIndex`: for "overall" strength without a light-legs day, which
 *   lift opens this session (counted across the whole block).
 */
export function liftSession(
  template: TemplateId,
  slot: "A" | "B" | "C" | "H" | "L" | "F",
  focus: StrengthFocus | null,
  rotationIndex: number,
): SetSpec[] {
  if (template === "endurance_focus") {
    if (slot === "L") return [MAINT("bench"), MAINT("squat", "light"), MAINT("deadlift", "light")];
    return [MAINT("squat"), MAINT("bench"), MAINT("deadlift")];
  }
  if (template === "balanced") {
    if (slot === "F") return [BAL("squat"), BAL("bench"), BAL("deadlift")];
    if (slot === "C") return [BAL("bench"), LIGHT("squat"), LIGHT("deadlift")];
    return slot === "B" ? [BAL("deadlift"), BAL("bench")] : [BAL("squat"), BAL("bench")];
  }
  const f = focus ?? "overall";
  if (slot === "F") {
    const first = f === "overall" ? ROTATION[rotationIndex % 3] : f;
    return [P(first), ...ROTATION.filter((l) => l !== first).map(MAIN)];
  }
  if (f === "overall" && slot !== "C" && rotationIndex >= 0) {
    // Without a light-legs day the opening lift rotates bench → squat → deadlift
    // across the block, each followed by the next one in the rotation.
    const first = ROTATION[rotationIndex % 3];
    return [P(first), MAIN(ROTATION[(rotationIndex + 1) % 3])];
  }
  return strengthSession(f, slot === "C" ? "C" : slot === "B" ? "B" : "A");
}
