// The Performance Blueprint plan engine. Pure module — no I/O, no randomness,
// no dates: the same paid snapshot always gives the same plan.
//
// It turns one paid order's frozen snapshot, plus the diagnosis and scenarios
// prepareBlueprint already builds from it, into a complete eight-week plan.
// Every number in the plan comes from here. It never scores anything: the
// template is the diagnosis' own best fit, and the guardrails are the existing
// planLimits / runningContext / retestPlanFor, applied as they are.

import { retestPlanFor, runningContext } from "@/lib/athleteReview/coachingContext";
import { goalProblem, typedLiftTarget, typedRunTarget } from "@/lib/athleteReview/goalCheck";
import { planLimits, type PlanLimits } from "@/lib/athleteReview/planLimits";
import { defaultDistanceUnit } from "@/lib/athleteReview/runVolume";
import { RUN_DISTANCE_LABEL } from "@/lib/athleteReview/targets";
import { BLOCK_WEEKS, PHASE_WEEKS, type AssessmentAnswers, type Scenario, type ScenarioId } from "@/lib/athleteReview/types";
import type { RunDistance } from "@/lib/scoring/core";

import {
  LIFT_NAME,
  PHASE_NAMES,
  TEMPLATE_LABEL,
  combinedLine,
  combinedTitle,
  glanceCell,
  glanceRunSub,
  guidanceText,
  liftText,
  phaseFocus,
  runText,
  runTitle,
  same,
  weekNote,
  type NextRun,
  type Paces,
  type RunSpec,
  type WeekChange,
} from "./copy";
import {
  LEG_LIFTS,
  WEIGHT_UNITS,
  convertWeight,
  inBothUnits,
  lightWeight,
  roundToStep,
  testLightWeight,
  toHalf,
  warmUpSets,
  weekOneWeight,
  workingWeight,
} from "./loads";
import {
  FIVE_K_KM,
  distanceKm,
  equivalentSeconds,
  fiveKEquivalentSeconds,
  formatClock,
  midSecPerKm,
  paceRangeFromSecPerKm,
  parseClock,
  planDistance,
  roundTo,
  sumDistances,
  zoneRange,
} from "./paces";
import {
  DAY_NAMES,
  LIFT_CODES,
  RUN_CODES,
  dayOrder,
  liftSession,
  sessionsForDays,
  withRunLimit,
  type SetSpec,
  type StrengthFocus,
} from "./schedule";
import type {
  GlanceRow,
  GoalLift,
  GoalRun,
  LiftId,
  LiftPart,
  LiftSet,
  LiftSlot,
  PaceRange,
  PaceZone,
  PlanDay,
  PlanDistance,
  PlanInput,
  PlanWeek,
  RunPart,
  SlotCode,
  TemplateId,
  TrainingPlan,
  WarmUp,
  WeightText,
  WeightUnit,
  Weights,
} from "./types";

export type { TrainingPlan, PlanInput } from "./types";

// ---- Rules ----------------------------------------------------------------------

/**
 * Each weekly-running band as one number of kilometres. Bands with two ends use
 * their midpoint; "under 10" uses 5 and "over 50" its stated 50 — no upper end
 * is invented. MIN_WEEKLY_KM then lifts every template to at least 10 km.
 */
export const WEEKLY_RUN_MIDPOINT_KM: Record<AssessmentAnswers["weeklyRunVolume"], number> = {
  none: 0,
  u10: 5,
  "10_20": 15,
  "21_35": 28,
  "36_50": 43,
  "50p": 50,
};

export const RUN_SHARE: Record<TemplateId, number> = { strength_focus: 0.6, endurance_focus: 1, balanced: 0.8 };
export const MIN_WEEKLY_KM = 10;
export const STRENGTH_MAX_WEEKLY_KM = 40;
export const LONG_RUN_SHARE = 0.35;
export const EASY_RUN_SHARE = 0.3;
export const LONG_RUN_MAX_MINUTES = 120;
/** Week-on-week ceiling on running time and displayed distance (weeks 1–7). */
export const MAX_WEEKLY_RISE = 0.1;
/** Ceiling on weeks 2–7 against week 1. */
export const MAX_TOTAL_RISE = 0.2;
/**
 * Used only to size running TIME when the athlete entered no run: a
 * conversational pace of 7:00 /km. Never shown, and no distance is shown for
 * such a plan.
 */
export const NOMINAL_EASY_SEC_PER_KM = 420;

const TEMPO_WORK = [8, 8, 9, 9, 10, 10, 10] as const;
const TEMPO_REPS = 2;
const TEMPO_JOG = 3;
const INTERVALS = [[5, 3], [5, 3], [6, 3], [6, 3], [6, 4], [6, 4], [6, 4]] as const;
const INTERVAL_JOG = 2;
const TEMPO_FINISH = [10, 10, 12, 12, 15, 15, 15] as const;
const RUN_WALK = [[1, 1], [1, 1], [2, 1], [2, 1], [3, 1], [3, 1], [3, 1]] as const;
const QUALITY_WARM = 10;
const SHORT_WARM = 5;
const TT_WARMS = [[15, 10], [10, 5]] as const;
const EFFORT_LOOP_MINUTES = 20;
const MIN_RUN_MINUTES = 20;
const MIN_LONG_MINUTES = 30;
const GENERAL_WARM_UP_MINUTES = 5;
const RAMP_MINUTES_PER_LIFT = 5;
const WORKING_SET_MINUTES = 4;
const LIGHT_SET_MINUTES = 2.5;
/** An easy run is always at least this much shorter than the same week's long run. */
export const EASY_BELOW_LONG_MINUTES = 10;

const TEMPLATE_BY_SCENARIO: Record<ScenarioId, TemplateId> = {
  strength_push: "strength_focus",
  endurance_push: "endurance_focus",
  balanced: "balanced",
};

const SHORT_TT_DISTANCES: readonly RunDistance[] = ["3mi", "5k", "10k"];

const round5 = (n: number) => roundTo(n, 5);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

// ---- Run building ----------------------------------------------------------------

type RunParams = { easy: number; long: number; q: number };

type RunContext = {
  template: TemplateId;
  limits: PlanLimits;
  runWalk: boolean;
  hardRuns: boolean;
  /** planLimits allows only one hard session: intervals give way to tempo. */
  dropIntervals: boolean;
  longCap: number;
  combinedRunMinutes: number;
  paces: Paces;
};

function tempoSpec(work: number, max: number): RunSpec {
  for (const [warm, w] of [[QUALITY_WARM, work], ...Array.from({ length: work - 4 }, (_, i) => [SHORT_WARM, work - i])]) {
    const minutes = round5(2 * warm + TEMPO_REPS * w + (TEMPO_REPS - 1) * TEMPO_JOG);
    if (minutes <= max) return { kind: "tempo", minutes, warm, reps: TEMPO_REPS, work: w, jog: TEMPO_JOG, cool: warm };
  }
  return { kind: "tempo", minutes: 25, warm: SHORT_WARM, reps: TEMPO_REPS, work: 5, jog: TEMPO_JOG, cool: SHORT_WARM };
}

function intervalSpec(reps: number, work: number, max: number): RunSpec {
  const tries: [number, number][] = [[QUALITY_WARM, reps]];
  for (let r = reps; r >= 3; r--) tries.push([SHORT_WARM, r]);
  for (const [warm, r] of tries) {
    const minutes = round5(2 * warm + r * work + (r - 1) * INTERVAL_JOG);
    if (minutes <= max) return { kind: "intervals", minutes, warm, reps: r, work, jog: INTERVAL_JOG, cool: warm };
  }
  return { kind: "intervals", minutes: 25, warm: SHORT_WARM, reps: 3, work: 3, jog: INTERVAL_JOG, cool: SHORT_WARM };
}

function runWalkSpec(minutes: number, q: number, long: boolean): RunSpec {
  const [run, walk] = RUN_WALK[q - 1];
  return { kind: "run_walk", minutes, run, walk, long };
}

/** The run a slot holds in weeks 1–7. */
function runSpecFor(code: SlotCode, p: RunParams, ctx: RunContext): RunSpec {
  const max = ctx.limits.maxMinutes;
  const easy = Math.min(p.easy, max);
  const long = Math.min(p.long, ctx.longCap);
  if (code === "C") {
    return ctx.runWalk ? runWalkSpec(ctx.combinedRunMinutes, p.q, false) : { kind: "easy", minutes: ctx.combinedRunMinutes };
  }
  if (ctx.runWalk) return runWalkSpec(code === "LR" || code === "LT" ? long : easy, p.q, code === "LR" || code === "LT");
  switch (code) {
    case "E":
      return { kind: "easy", minutes: easy };
    case "T":
      return ctx.hardRuns ? tempoSpec(TEMPO_WORK[p.q - 1], max) : { kind: "easy_strides", minutes: easy };
    case "I": {
      if (!ctx.hardRuns || ctx.dropIntervals) return { kind: "easy", minutes: easy };
      const [reps, work] = INTERVALS[p.q - 1];
      return intervalSpec(reps, work, max);
    }
    case "LR":
      return { kind: "long", minutes: long };
    case "LT":
      return ctx.hardRuns
        ? { kind: "long_tempo_finish", minutes: long, finish: Math.min(TEMPO_FINISH[p.q - 1], long - MIN_RUN_MINUTES) }
        : { kind: "long", minutes: long };
    default:
      throw new Error(`not a run slot: ${code}`);
  }
}

const HARD_KINDS: readonly RunSpec["kind"][] = ["tempo", "intervals", "long_tempo_finish", "time_trial"];

/** Kilometres a run covers at the middle of each zone's displayed range; null without paces. */
function runKm(spec: RunSpec, paces: Paces, ttKm: number | null): number | null {
  if (!paces || spec.kind === "run_walk" || (spec.kind === "effort_check" && spec.runWalk)) return null;
  const easy = midSecPerKm(paces.easy);
  const km = (minutes: number, secPerKm: number) => (minutes * 60) / secPerKm;
  switch (spec.kind) {
    case "tempo": {
      const work = spec.reps * spec.work;
      return km(spec.minutes - work, easy) + km(work, midSecPerKm(paces.tempo));
    }
    case "intervals": {
      const work = spec.reps * spec.work;
      return km(spec.minutes - work, easy) + km(work, midSecPerKm(paces.interval));
    }
    case "long_tempo_finish":
      return km(spec.minutes - spec.finish, easy) + km(spec.finish, midSecPerKm(paces.tempo));
    case "time_trial":
      return km(spec.warm + spec.cool, easy) + (ttKm ?? 0);
    default:
      return km(spec.minutes, easy);
  }
}

function runPart(spec: RunSpec, paces: Paces, ttKm: number | null): RunPart {
  const km = runKm(spec, paces, ttKm);
  // The paces this session names. Run/walk and the effort check go by feel.
  const zones: RunPart["zones"] = !paces
    ? []
    : spec.kind === "tempo" || spec.kind === "long_tempo_finish"
      ? ["easy", "tempo"]
      : spec.kind === "intervals"
        ? ["easy", "interval"]
        : spec.kind === "time_trial"
          ? paces.test
            ? ["easy", "test"]
            : ["easy"]
          : spec.kind === "run_walk" || spec.kind === "effort_check"
            ? []
            : ["easy"];
  return {
    kind: spec.kind,
    minutes: spec.minutes,
    distance: km === null ? null : planDistance(km),
    zones,
    hard: HARD_KINDS.includes(spec.kind),
  };
}

type RunTotals = { minutes: number; km: number | null; mi: number | null };

function runTotals(order: SlotCode[], p: RunParams, ctx: RunContext): RunTotals {
  let minutes = 0;
  const distances: PlanDistance[] = [];
  for (const code of order) {
    if (!RUN_CODES.includes(code) && code !== "C") continue;
    const part = runPart(runSpecFor(code, p, ctx), ctx.paces, null);
    minutes += part.minutes;
    if (part.distance) distances.push(part.distance);
  }
  const sum = sumDistances(distances);
  return { minutes, km: sum?.km ?? null, mi: sum?.mi ?? null };
}

const within = (value: number | null, base: number | null, rise: number) =>
  value === null || base === null || value <= base * (1 + rise) + 1e-9;

/**
 * Running for weeks 1–7. Week 1 comes from the weekly target; build steps in
 * weeks 3 and 5 add time to the easy and long runs and step the quality
 * sessions up. A step that would raise weekly running time or displayed
 * distance (in km or mi) by more than 10%, or weeks past 20% over week 1, is
 * trimmed: easy minutes first, then long minutes, then the quality step is
 * held back.
 */
function runParamsByWeek(order: SlotCode[], first: RunParams, ctx: RunContext): RunParams[] {
  const out: RunParams[] = [first, first];
  const base = runTotals(order, first, ctx);
  for (let week = 3; week <= 7; week++) {
    const prev = out[week - 2];
    if (week !== 3 && week !== 5) {
      out.push(prev);
      continue;
    }
    const endurance = ctx.template === "endurance_focus";
    const long = Math.min(prev.long + 5, ctx.longCap);
    let cand: RunParams = {
      easy: Math.max(prev.easy, Math.min(prev.easy + 5, ctx.limits.maxMinutes, long - EASY_BELOW_LONG_MINUTES)),
      long,
      q: week,
    };
    if (week === 5 && !endurance) cand = { ...cand, easy: prev.easy };
    const before = runTotals(order, prev, ctx);
    for (;;) {
      const t = runTotals(order, cand, ctx);
      const ok =
        within(t.minutes, before.minutes, MAX_WEEKLY_RISE) &&
        within(t.km, before.km, MAX_WEEKLY_RISE) &&
        within(t.mi, before.mi, MAX_WEEKLY_RISE) &&
        within(t.minutes, base.minutes, MAX_TOTAL_RISE) &&
        within(t.km, base.km, MAX_TOTAL_RISE) &&
        within(t.mi, base.mi, MAX_TOTAL_RISE);
      if (ok) break;
      if (cand.easy > prev.easy) cand = { ...cand, easy: cand.easy - 5 };
      else if (cand.long > prev.long) cand = { ...cand, long: cand.long - 5 };
      else {
        cand = prev;
        break;
      }
    }
    out.push(cand);
  }
  return out;
}

// ---- Lift building ----------------------------------------------------------------

type LiftContext = {
  template: TemplateId;
  /** The week-1 working weight, worked out natively in each unit. */
  weekOne: Partial<Record<LiftId, Weights>>;
};

/** A set's weight in each unit, each from that unit's own week-1 weight and plate rules. */
function weightFor(spec: SetSpec, week: number, ctx: LiftContext): Weights | null {
  const w1 = ctx.weekOne[spec.lift];
  if (w1 === undefined) return null;
  const progression = ctx.template === "endurance_focus" ? "maintenance" : "build";
  return inBothUnits((unit) => {
    const working = workingWeight(w1[unit], week, progression, unit);
    switch (spec.load) {
      case "working": return working;
      case "light": return lightWeight(working, unit);
      case "test": return w1[unit];
      case "test_light": return testLightWeight(w1[unit], unit);
    }
  });
}

/** 5 min warm-up + 5 min ramp-up per lift + 4 min per working set + 2.5 min per light set. */
function liftMinutes(sets: SetSpec[]): number {
  const lifts = new Set(sets.map((s) => s.lift));
  const work = sets.reduce(
    (a, s) => a + s.sets * (s.load === "light" || s.load === "test_light" ? LIGHT_SET_MINUTES : WORKING_SET_MINUTES),
    0,
  );
  return GENERAL_WARM_UP_MINUTES + lifts.size * RAMP_MINUTES_PER_LIFT + work;
}

/**
 * Trims a lift session until it fits `budget` minutes, keeping every lift for
 * as long as possible: light sets go first, then main sets drop to two, the
 * priority lift to three then two, main sets to one — and only then the last
 * lift. At least one lift always stays.
 */
function fitLiftSession(sets: SetSpec[], budget: number): SetSpec[] {
  let out = sets.map((s) => ({ ...s }));
  const fits = () => round5(liftMinutes(out)) <= budget;
  const isMain = (s: SetSpec) => s.role === "main" || s.role === "maintenance";
  while (!fits()) {
    const lightIdx = findLastIndex(out, (s) => (s.load === "light" || s.load === "test_light") && s.role !== "priority");
    if (lightIdx >= 0 && out.length > 1) { out.splice(lightIdx, 1); continue; }
    const mainIdx = findLastIndex(out, (s) => isMain(s) && s.sets > 2);
    if (mainIdx >= 0) { out[mainIdx] = { ...out[mainIdx], sets: 2 }; continue; }
    const prioIdx = findLastIndex(out, (s) => s.role === "priority" && s.sets > 3);
    if (prioIdx >= 0) { out[prioIdx] = { ...out[prioIdx], sets: 3 }; continue; }
    const prio2 = findLastIndex(out, (s) => s.role === "priority" && s.sets > 2);
    if (prio2 >= 0) { out[prio2] = { ...out[prio2], sets: 2 }; continue; }
    const main1 = findLastIndex(out, (s) => isMain(s) && s.sets > 1);
    if (main1 >= 0) { out[main1] = { ...out[main1], sets: 1 }; continue; }
    const lifts = [...new Set(out.map((s) => s.lift))];
    if (lifts.length <= 1) break;
    const last = lifts[lifts.length - 1];
    out = out.filter((s) => s.lift !== last);
  }
  return out;
}

function findLastIndex<T>(xs: T[], pred: (x: T) => boolean): number {
  for (let i = xs.length - 1; i >= 0; i--) if (pred(xs[i])) return i;
  return -1;
}

function liftPart(slot: LiftSlot, specs: SetSpec[], week: number, ctx: LiftContext, budget: number): LiftPart {
  const fitted = fitLiftSession(specs, budget);
  const sets: LiftSet[] = fitted.map((s) => ({ ...s, weight: weightFor(s, week, ctx) }));
  const heavy = sets.some((s) => LEG_LIFTS.includes(s.lift) && (s.load === "working" || s.load === "test"));
  return { slot, legs: heavy ? "heavy" : "light", sets, minutes: Math.max(10, round5(liftMinutes(fitted))) };
}

// ---- The plan ----------------------------------------------------------------------

function strengthFocusFor(template: TemplateId, answers: AssessmentAnswers, scenarios: Scenario[]): StrengthFocus | null {
  if (template !== "strength_focus") return null;
  if (answers.priorityLift === "overall") return "overall";
  // The lift computeScenarios already focused on: the athlete's priority lift
  // when they entered it, otherwise its weakest-lift choice. All at the same
  // percentage means "overall".
  const push = scenarios.find((s) => s.id === "strength_push" && s.projected !== null);
  if (!push) return answers.priorityLift ?? "overall";
  const pct: Record<LiftId, number> = {
    bench: push.changes.benchPct,
    squat: push.changes.squatPct,
    deadlift: push.changes.deadliftPct,
  };
  const top = Math.max(pct.bench, pct.squat, pct.deadlift);
  const leaders = (Object.keys(pct) as LiftId[]).filter((l) => pct[l] === top && top > 0);
  return leaders.length === 1 ? leaders[0] : "overall";
}

type RunTest =
  | { kind: "time_trial"; distance: RunDistance; distanceLabel: string; standInFor: string | null; spec: RunSpec; seconds: number }
  | { kind: "effort_check" };

function decideRunTest(
  retestRun: "time_trial" | "effort_check",
  run: { distance: RunDistance; seconds: number } | null,
  oneDay: boolean,
  hardRuns: boolean,
  maxMinutes: number,
): RunTest {
  if (oneDay || retestRun !== "time_trial" || !run || !hardRuns) return { kind: "effort_check" };
  const own = SHORT_TT_DISTANCES.includes(run.distance);
  const candidates: RunDistance[] = own ? (run.distance === "10k" ? ["10k", "5k"] : [run.distance]) : ["5k"];
  for (const distance of candidates) {
    const seconds = equivalentSeconds(run, distance);
    for (const [warm, cool] of TT_WARMS) {
      const minutes = Math.ceil((warm + cool + seconds / 60) / 5) * 5;
      if (minutes <= maxMinutes) {
        const distanceLabel = RUN_DISTANCE_LABEL[distance];
        const standInFor = distance === run.distance ? null : RUN_DISTANCE_LABEL[run.distance];
        return {
          kind: "time_trial",
          distance,
          distanceLabel,
          standInFor,
          seconds,
          spec: {
            kind: "time_trial",
            minutes,
            warm,
            cool,
            distanceLabel,
            standInFor,
            target: standInFor ? null : formatClock(run.seconds),
          },
        };
      }
    }
  }
  return { kind: "effort_check" };
}

/**
 * An entered lift in `to`. The athlete's own unit is the value as entered; the
 * other unit is converted exactly from the server's kilograms.
 */
function enteredIn(lift: { lift: LiftId; value: number }, input: PlanInput, to: WeightUnit): number {
  const unit = input.snapshot.benchmark.unitSystem;
  if (to === unit) return lift.value;
  const kg = enteredKg(input)[lift.lift] ?? convertWeight(lift.value, unit, "kg");
  return convertWeight(kg, "kg", to);
}

function enteredKg(input: PlanInput): Record<LiftId, number | null> {
  const b = input.snapshot.benchmark;
  return { bench: b.benchKg, squat: b.squatKg, deadlift: b.deadliftKg };
}

const twoDp = (n: number) => Number(n.toFixed(2));

/** A target to the nearest plate step; to the half unit when the step would hide the gain. */
function showTarget(raw: number, current: number, unit: WeightUnit): number {
  const stepped = roundToStep(raw, WEIGHT_UNITS[unit].step);
  return stepped > current ? stepped : Math.max(current, toHalf(raw));
}

/**
 * The week-8 goals. The cap: a goal never beats the plan's own eight-week
 * projection (the diagnosis' best fit, +7.5% on a priority lift and about 4%
 * off a run), because that is the progress the sessions are built for. A typed
 * target within it is used as typed; one beyond it is kept as `ownTarget` and
 * shown beside the goal, never as the goal. A typed target that makes no sense
 * (goalCheck.ts) is ignored: checkout refuses those, but older orders hold some.
 */
function goalBlock(input: PlanInput): TrainingPlan["goal"] {
  const { diagnosis } = input;
  const { answers, benchmark } = input.snapshot;
  const unit = benchmark.unitSystem;
  const scenario = diagnosis.bestFit?.targets ?? null;
  const projected = input.scenarios.find((s) => s.id === diagnosis.bestFit?.id)?.projected ?? null;
  const sensible = goalProblem(answers, benchmark) === null;
  const typedLift = sensible ? typedLiftTarget(answers) : null;
  const typedRun = sensible ? typedRunTarget(answers) : null;

  const lifts: GoalLift[] = diagnosis.benchmark.lifts.map((l) => {
    const typed = typedLift?.lift === l.lift ? typedLift.value : null;
    const fromScenario = scenario?.lifts.find((t) => t.lift === l.lift)?.target ?? null;
    const within = typed !== null && fromScenario !== null && typed <= fromScenario;
    const raw = within ? typed : fromScenario;
    // In the other unit: the athlete's own target converted exactly, or the
    // scenario's projected kilograms — never the rounded target converted.
    const projectedKg = projected?.inputs[`${l.lift}Kg`] ?? null;
    const rawIn = (u: WeightUnit): number => {
      if (u === unit || raw === null) return raw!;
      if (!within && projectedKg !== null) return twoDp(convertWeight(projectedKg, "kg", u));
      return twoDp(convertWeight(raw, unit, u));
    };
    const current = inBothUnits((u) => (u === unit ? l.value : toHalf(enteredIn(l, input, u))));
    return {
      lift: l.lift,
      label: l.label,
      current,
      target: raw === null ? null : inBothUnits((u) => showTarget(rawIn(u), current[u], u)),
      targetRaw: raw === null ? null : inBothUnits(rawIn),
      source: within ? "athlete" : fromScenario !== null ? "scenario" : null,
      ownTarget:
        typed === null || within
          ? null
          : inBothUnits((u) => (u === unit ? typed : roundToStep(convertWeight(typed, unit, u), WEIGHT_UNITS[u].step))),
    };
  });

  const benchRun = diagnosis.benchmark.run;
  let run: GoalRun | null = null;
  if (benchRun) {
    const planned = scenario?.run?.target ?? null;
    const plannedSeconds = planned === null ? null : parseClock(planned);
    const within =
      typedRun !== null &&
      typedRun.distance === benchRun.distance &&
      plannedSeconds !== null &&
      typedRun.seconds >= plannedSeconds;
    run = {
      benchmark: { label: benchRun.label, time: benchRun.time },
      target: within
        ? { label: benchRun.label, time: formatClock(typedRun.seconds), source: "athlete" }
        : planned !== null
          ? { label: benchRun.label, time: planned, source: "scenario" }
          : null,
      ownTarget:
        typedRun === null || within
          ? null
          : { label: RUN_DISTANCE_LABEL[typedRun.distance], time: formatClock(typedRun.seconds) },
    };
  }
  return { lifts, run };
}

/**
 * The pace the time trial starts around: from the week-8 goal, which is already
 * capped, to the athlete's pace now. Never from a time they typed.
 */
function testPace(goal: GoalRun | null, test: RunTest): PaceRange | null {
  if (test.kind !== "time_trial" || test.standInFor !== null) return null;
  const km = distanceKm(test.distance);
  const current = test.seconds / km;
  const goalSeconds = goal?.target ? parseClock(goal.target.time) : null;
  const target = goalSeconds !== null && goalSeconds < test.seconds ? goalSeconds / km : current;
  return paceRangeFromSecPerKm(target, current);
}

export function buildTrainingPlan(input: PlanInput): TrainingPlan {
  const { snapshot, diagnosis, scenarios } = input;
  const { benchmark, answers } = snapshot;
  const limits = planLimits(answers);
  const running = runningContext(answers, limits, benchmark.run);
  const retest = retestPlanFor(answers, limits, diagnosis.benchmark);
  const goal = goalBlock(input);

  // Template: the diagnosis' own best fit. No best fit: ENDURANCE FOCUS.
  const templateFallback = diagnosis.bestFit === null;
  const template: TemplateId = diagnosis.bestFit ? TEMPLATE_BY_SCENARIO[diagnosis.bestFit.id] : "endurance_focus";
  const focus = strengthFocusFor(template, answers, scenarios);

  // Weights, natively in each unit from the entered lift.
  const unit = benchmark.unitSystem;
  const entered: Partial<Record<LiftId, number>> = {};
  const weekOne: Partial<Record<LiftId, Weights>> = {};
  for (const l of diagnosis.benchmark.lifts) {
    entered[l.lift] = l.value;
    weekOne[l.lift] = inBothUnits((u) => weekOneWeight(enteredIn(l, input, u), u));
  }
  const liftCtx: LiftContext = { template, weekOne };

  // Schedule.
  const days = clamp(Math.round(answers.daysAvailable), 1, 7);
  const layoutDays = Math.min(days, limits.maxSessions);
  const cappedByLimits = sessionsForDays(layoutDays) < sessionsForDays(days);
  const order = withRunLimit(dayOrder(template, layoutDays, diagnosis.trailingSide), limits);
  const oneDay = order.includes("C");
  const minimumDaysNote = days <= 2;

  // Running context.
  const runWalk = running.startingPoint === "run_walk";
  const hardRuns = limits.allowHardRuns && !runWalk;
  const run = benchmark.run;
  let paces: Paces = null;
  let pacesOut: Omit<NonNullable<TrainingPlan["paces"]>, "used"> | null = null;
  const test = decideRunTest(retest.run, run, oneDay, hardRuns, limits.maxMinutes);
  if (run) {
    const fiveK = fiveKEquivalentSeconds(run);
    const base = fiveK / FIVE_K_KM;
    const testRange = testPace(goal.run, test);
    paces = { easy: zoneRange(base, "easy"), tempo: zoneRange(base, "tempo"), interval: zoneRange(base, "interval"), test: testRange };
    pacesOut = {
      basis: {
        distanceLabel: RUN_DISTANCE_LABEL[run.distance],
        time: formatClock(run.seconds),
        fiveKEquivalentSeconds: Math.round(fiveK * 10) / 10,
        basePaceSecPerKm: Math.round(base * 10) / 10,
      },
      ...paces,
    };
  }

  // Run/walk sessions go by minutes only, so those plans never show a pace.
  const showsPaces = paces !== null && !runWalk;

  const hardRunSlots = order.filter((c) => c === "T" || c === "I" || c === "LT").length;
  const runCtx: RunContext = {
    template,
    limits,
    runWalk,
    hardRuns,
    dropIntervals: limits.maxHardSessions <= 1 && hardRunSlots > 1,
    longCap: Math.min(LONG_RUN_MAX_MINUTES, limits.maxLongRunMinutes),
    combinedRunMinutes: limits.maxMinutes >= 45 ? 15 : 10,
    paces,
  };

  // Week-1 running from the weekly target.
  const easyMid = paces ? midSecPerKm(paces.easy) : NOMINAL_EASY_SEC_PER_KM;
  const targetKm = clamp(
    WEEKLY_RUN_MIDPOINT_KM[answers.weeklyRunVolume] * RUN_SHARE[template],
    MIN_WEEKLY_KM,
    template === "strength_focus" ? STRENGTH_MAX_WEEKLY_KM : Infinity,
  );
  const weeklyMinutes = (targetKm * easyMid) / 60;
  // The long run first; the easy run then stays at least 10 minutes shorter.
  // When a cap stops either from reaching its share, the week runs less than
  // the target — easy runs are never stretched to make up the difference.
  const rawEasy = round5(EASY_RUN_SHARE * weeklyMinutes);
  const rawLong = Math.max(round5(LONG_RUN_SHARE * weeklyMinutes), MIN_LONG_MINUTES);
  const long1 = Math.min(runCtx.longCap, rawLong);
  const easy1 = clamp(Math.min(rawEasy, long1 - EASY_BELOW_LONG_MINUTES), MIN_RUN_MINUTES, limits.maxMinutes);
  const params = runParamsByWeek(order, { easy: easy1, long: long1, q: 1 }, runCtx);
  const weekOneSpecs = order.map((c) => (RUN_CODES.includes(c) ? runSpecFor(c, params[0], runCtx) : null));
  const hasLongRun = order.some((c) => c === "LR" || c === "LT");
  const hasEasyRun = order.some(
    (c, i) => (c === "E" || c === "T" || c === "I") && ["easy", "easy_strides", "run_walk"].includes(weekOneSpecs[i]?.kind ?? ""),
  );
  const volumeCapped = (hasLongRun && rawLong > long1) || (hasEasyRun && rawEasy > easy1);

  // Where the week-8 run test goes: the first quality slot at least two days
  // after the lift test, else the long run, else the first run after it.
  const firstLift = order.findIndex((c) => LIFT_CODES.includes(c));
  const testSlot = pickTestSlot(order, firstLift);
  // The effort check needs a week-1 baseline: the first easy-type run of week 1.
  const baselineSlot = test.kind === "effort_check" ? pickBaselineSlot(order, params[0], runCtx, testSlot) : -1;

  const ttKm = test.kind === "time_trial" ? distanceKm(test.distance) : null;
  const threeLiftDays = order.filter((c) => LIFT_CODES.includes(c)).length >= 3;
  const liftDaysPerWeek = order.filter((c) => LIFT_CODES.includes(c)).length;
  const firstRun = order.findIndex((c) => RUN_CODES.includes(c) || c === "C");

  const planLifts = liftOrder(template, focus);
  const focusLift: LiftId | "overall" | null = focus;
  const weeks: PlanWeek[] = [];
  const specGrid: (RunSpec | null)[][] = [];
  /** Lifts trained at working weight in week 7: exactly what the week-8 test retests. */
  let trainedLastWeek: LiftId[] = planLifts;
  for (let week = 1; week <= BLOCK_WEEKS; week++) {
    const p = params[Math.min(week, 7) - 1];

    // Runs first: a lift day needs to know what it keeps the athlete fresh for.
    const specRow: (RunSpec | null)[] = order.map((code, i) => {
      if (!(RUN_CODES.includes(code) || code === "C")) return null;
      return week < BLOCK_WEEKS ? runSpecFor(code, p, runCtx) : weekEightRun(code, i, testSlot, test, params[6], runCtx);
    });
    specGrid.push(specRow);
    const hardRunsInWeek = specRow.filter((r) => r && HARD_KINDS.includes(r.kind)).length;

    let liftIndex = 0;
    const dayList: PlanDay[] = order.map((code, i) => {
      const day = DAY_NAMES[i];
      if (code === "-") return restDay(day);

      // Lifting.
      let lift: LiftPart | null = null;
      if (LIFT_CODES.includes(code)) {
        const k = liftIndex++;
        const budget = code === "C" ? limits.maxMinutes - runCtx.combinedRunMinutes : limits.maxMinutes;
        const slot = slotFor(template, code, k);
        const rotation = threeLiftDays ? -1 : (week - 1) * liftDaysPerWeek + k;
        const weekSpecs = liftSession(template, slot, focus, rotation);
        if (week < BLOCK_WEEKS) {
          lift = liftPart(slot, weekSpecs, week, liftCtx, budget);
        } else if (i === firstLift) {
          lift = liftPart("test", testSpecs(trainedLastWeek), week, liftCtx, budget);
        } else {
          lift = liftPart("light", lightSpecs(weekSpecs), week, liftCtx, budget);
        }
      }

      // Running.
      const spec = specRow[i];
      const runOut = spec ? runPart(spec, paces, spec.kind === "time_trial" ? ttKm : null) : null;
      const baselineLoop = week === 1 && i === baselineSlot ? (code === "C" ? runCtx.combinedRunMinutes : EFFORT_LOOP_MINUTES) : null;
      const runCtxText = { baselineLoop, hardRunsInWeek, week8: week === BLOCK_WEEKS, first: week === 1 && i === firstRun };
      const nextSpec = specRow[(i + 1) % 7];
      const next: NextRun = nextSpec ? { day: DAY_NAMES[(i + 1) % 7], kind: nextSpec.kind } : null;
      const liftTextCtx = { template, liftTest: retest.lifts, next, first: week === 1 && i === firstLift };

      if (lift && spec && runOut) {
        const lt = liftText(lift.slot, lift.sets, liftTextCtx, focusLift);
        const rt = runText(spec, paces, runOut.distance, runCtxText);
        return {
          day,
          kind: "combined",
          title: combinedTitle(lift.slot === "test"),
          durationMinutes: lift.minutes + runOut.minutes,
          line: same(combinedLine(lift.slot === "test")),
          items: [...lt.items, ...rt.items],
          howTo: [...lt.howTo, ...rt.howTo],
          lift,
          run: runOut,
        };
      }
      if (lift) {
        const lt = liftText(lift.slot, lift.sets, liftTextCtx, focusLift);
        return { day, kind: "lift", title: lt.title, durationMinutes: lift.minutes, line: same(lt.line), items: lt.items, howTo: lt.howTo, lift, run: null };
      }
      const rt = runText(spec!, paces, runOut!.distance, runCtxText);
      return { day, kind: "run", title: rt.title, durationMinutes: runOut!.minutes, line: same(rt.line), items: rt.items, howTo: rt.howTo, lift: null, run: runOut };
    });

    if (week === BLOCK_WEEKS - 1) {
      const trained = new Set(dayList.flatMap((d) => d.lift?.sets.filter((x) => x.load === "working").map((x) => x.lift) ?? []));
      trainedLastWeek = planLifts.filter((l) => trained.has(l));
    }
    const phaseIndex = week <= 2 ? 0 : week <= 6 ? 1 : 2;
    const change = weekChange(dayList, specRow, weeks[weeks.length - 1]?.days ?? null, specGrid[specGrid.length - 2] ?? null);
    weeks.push({
      week,
      phase: { name: PHASE_NAMES[phaseIndex], range: PHASE_WEEKS[phaseIndex], focus: phaseFocus(template, phaseIndex, showsPaces) },
      note: weekNote(week, change, {
        maintenance: template === "endurance_focus",
        focusLift: focus && focus !== "overall" ? focus : null,
        runTestLabel: test.kind === "time_trial" ? test.distanceLabel : null,
        hasLifts: liftDaysPerWeek > 0,
        hasPaces: showsPaces,
        repRanges: hasRepRanges(dayList),
      }),
      totals: weekTotals(dayList, order),
      days: dayList,
    });
  }

  const sessions = order.filter((c) => c !== "-").length;
  const missingLifts = planLifts.filter((l) => entered[l] === undefined);
  const repRanges = weeks.some((w) => hasRepRanges(w.days));

  return {
    version: 1,
    units: {
      weightDefault: unit,
      runDefault: defaultDistanceUnit(unit),
      step: inBothUnits((u) => WEIGHT_UNITS[u].step),
      bar: inBothUnits((u) => WEIGHT_UNITS[u].bar),
    },
    template: {
      id: template,
      label: TEMPLATE_LABEL[template],
      scenarioId: diagnosis.bestFit?.id ?? null,
      selectedFor: diagnosis.bestFit?.selectedFor ?? null,
      priorityLift: answers.priorityLift ?? null,
    },
    schedule: {
      daysAvailable: days,
      sessionsPerWeek: sessions,
      liftSessions: order.filter((c) => LIFT_CODES.includes(c)).length,
      runSessions: order.filter((c) => RUN_CODES.includes(c) || c === "C").length,
      restDays: 7 - sessions,
      order,
    },
    goal,
    paces: pacesOut ? { ...pacesOut, used: pacesUsed(weeks) } : null,
    guidance: guidanceText(paces !== null, repRanges, missingLifts),
    weeks,
    atAGlance: glance(weeks, specGrid, order, planLifts),
    warmUps: warmUpsFor(weeks, planLifts),
    flags: {
      templateFallback,
      minimumDaysNote,
      cappedByLimits,
      volumeCapped,
      missingLifts,
      noRun: run === null,
      runWalk,
      hardRunsAllowed: hardRuns,
      runTest: test.kind === "time_trial" ? { kind: "time_trial", distanceLabel: test.distanceLabel } : { kind: "effort_check" },
      liftTest: retest.lifts,
      injury: limits.injury,
    },
  };
}

// ---- Helpers ----------------------------------------------------------------------

function restDay(day: PlanDay["day"]): PlanDay {
  return {
    day,
    kind: "rest",
    title: "Rest",
    durationMinutes: null,
    line: same("Rest day. A walk or some light mobility is fine."),
    items: [],
    howTo: [],
    lift: null,
    run: null,
  };
}

function slotFor(template: TemplateId, code: SlotCode, k: number): "A" | "B" | "C" | "H" | "L" | "F" {
  if (code === "F" || code === "C") return "F";
  if (template === "endurance_focus") return code === "L" ? "L" : "H";
  if (code === "L") return "C";
  return k === 0 ? "A" : "B";
}

/** The plan's lifts, priority first. */
function liftOrder(template: TemplateId, focus: StrengthFocus | null): LiftId[] {
  const all: LiftId[] = ["bench", "squat", "deadlift"];
  if (template === "strength_focus" && focus && focus !== "overall") return [focus, ...all.filter((l) => l !== focus)];
  return all;
}

/** Week-8 test day: one test set per lift at the week-1 weight, then 2 × 5 at 90%. */
function testSpecs(lifts: LiftId[]): SetSpec[] {
  return lifts.flatMap((lift) => [
    { lift, sets: 1, reps: "max", load: "test" as const, role: "test" as const },
    { lift, sets: 2, reps: "5", load: "test_light" as const, role: "test_light" as const },
  ]);
}

/** Week-8 lift days after the test: the slot's lifts, 2 × 5 at 90% of week 1. */
function lightSpecs(specs: SetSpec[]): SetSpec[] {
  const lifts = [...new Set(specs.map((s) => s.lift))];
  return lifts.map((lift) => ({ lift, sets: 2, reps: "5", load: "test_light" as const, role: "test_light" as const }));
}

function pickTestSlot(order: SlotCode[], firstLift: number): number {
  const after = (min: number, codes: readonly SlotCode[]) =>
    order.findIndex((c, i) => i >= min && codes.includes(c));
  const start = firstLift < 0 ? 0 : firstLift + 2;
  for (const codes of [["T", "I", "LT"], ["LR"], RUN_CODES] as const) {
    const i = after(start, codes);
    if (i >= 0) return i;
  }
  const any = order.findIndex((c, i) => i > firstLift && RUN_CODES.includes(c));
  if (any >= 0) return any;
  return order.indexOf("C") >= 0 ? order.indexOf("C") : order.findIndex((c) => RUN_CODES.includes(c));
}

function pickBaselineSlot(order: SlotCode[], p: RunParams, ctx: RunContext, testSlot: number): number {
  const easyKinds: readonly RunSpec["kind"][] = ["easy", "easy_strides", "long", "run_walk"];
  const i = order.findIndex((c) => (RUN_CODES.includes(c) || c === "C") && easyKinds.includes(runSpecFor(c, p, ctx).kind));
  return i >= 0 ? i : testSlot;
}

/** Week 8: the run test in its slot; every other run shorter and easy. */
function weekEightRun(code: SlotCode, i: number, testSlot: number, test: RunTest, p7: RunParams, ctx: RunContext): RunSpec {
  const runWalkPattern = RUN_WALK[0];
  if (i === testSlot) {
    if (test.kind === "time_trial") return test.spec;
    const loop = code === "C" ? ctx.combinedRunMinutes : EFFORT_LOOP_MINUTES;
    const minutes = code === "C" ? loop : Math.min(ctx.limits.maxMinutes, loop + 10);
    return {
      kind: "effort_check",
      minutes,
      loop,
      runWalk: ctx.runWalk ? { run: runWalkPattern[0], walk: runWalkPattern[1] } : null,
    };
  }
  const longSlot = code === "LR" || code === "LT";
  const minutes = Math.min(
    ctx.limits.maxMinutes,
    Math.max(MIN_RUN_MINUTES, round5(longSlot ? Math.min(p7.long, ctx.longCap) * 0.6 : Math.min(p7.easy, ctx.limits.maxMinutes) * (2 / 3))),
  );
  if (code === "C") return ctx.runWalk ? runWalkSpec(ctx.combinedRunMinutes, 7, false) : { kind: "easy", minutes: ctx.combinedRunMinutes };
  return ctx.runWalk ? runWalkSpec(minutes, 7, false) : { kind: "easy", minutes };
}

function weekTotals(days: PlanDay[], order: SlotCode[]): PlanWeek["totals"] {
  const liftMinutes = days.reduce((a, d) => a + (d.lift?.minutes ?? 0), 0);
  const runMinutes = days.reduce((a, d) => a + (d.run?.minutes ?? 0), 0);
  const distances = days.flatMap((d) => (d.run?.distance ? [d.run.distance] : []));
  const longIdx = order.findIndex((c) => c === "LR" || c === "LT");
  return {
    liftMinutes,
    runMinutes,
    runDistance: sumDistances(distances),
    longRunMinutes: longIdx >= 0 ? days[longIdx].run?.minutes ?? null : null,
    totalMinutes: liftMinutes + runMinutes,
  };
}

/**
 * The at-a-glance table, read back from the sessions themselves, so it only
 * ever shows what is prescribed. Cells are short; the unit is in each row's
 * `sub`. A run cell names the session when the slot changes kind that week.
 */
function glance(
  weeks: PlanWeek[],
  specs: (RunSpec | null)[][],
  order: SlotCode[],
  lifts: LiftId[],
): TrainingPlan["atAGlance"] {
  const rows: GlanceRow[] = [];
  const num = (w: number) => (Number.isInteger(w) ? String(w) : w.toFixed(1));
  const eachWeight = (fn: (u: WeightUnit) => string): WeightText => ({ kg: fn("kg"), lb: fn("lb") });
  for (const lift of lifts) {
    const perWeek = weeks.map((w) => w.days.flatMap((d) => d.lift?.sets.filter((s) => s.lift === lift) ?? []));
    if (perWeek.every((sets) => sets.length === 0)) continue;
    const firstWorking =
      perWeek[0].find((s) => s.load === "working" && s.role === "priority") ?? perWeek[0].find((s) => s.load === "working");
    const sub = eachWeight((u) => (firstWorking ? `${firstWorking.sets} × ${firstWorking.reps} · ${u}` : u));
    // Lift cells name a weight, so every cell in the row is written per weight unit.
    const cells = perWeek.map((sets): WeightText => {
      const working = sets.find((s) => s.load === "working");
      if (working) return eachWeight((u) => (working.weight === null ? "Feel" : num(working.weight[u])));
      if (sets.some((s) => s.load === "test")) return eachWeight(() => "Test");
      const light = sets.find((s) => s.load === "light" || s.load === "test_light");
      if (light) return eachWeight((u) => (light.weight === null ? "Light" : `Light ${num(light.weight[u])}`));
      return eachWeight(() => "—");
    });
    rows.push({ key: lift, label: LIFT_NAME[lift], sub, kind: "lift", cells });
  }
  order.forEach((code, i) => {
    const first = specs[0][i];
    if (!first) return;
    const label = code === "C" ? "Short run" : runTitle(first);
    const cells = specs.map((row) => {
      const spec = row[i];
      return same(spec ? glanceCell(first.kind, spec) : "—");
    });
    rows.push({
      key: `run_${DAY_NAMES[i].toLowerCase()}`,
      label,
      sub: same(glanceRunSub(DAY_NAMES[i], first)),
      kind: "run",
      cells,
    });
  });
  if (rows.some((r) => r.kind === "run")) {
    const byDistance = weeks.every((w) => w.totals.runDistance !== null);
    rows.push({
      key: "running_total",
      label: "Running",
      sub: byDistance ? { km: "per week · km", mi: "per week · mi" } : same("per week · min"),
      kind: "total",
      cells: weeks.map((w) => {
        const d = w.totals.runDistance;
        return d ? { km: num(d.km), mi: num(d.mi) } : same(String(w.totals.runMinutes));
      }),
    });
  }
  return { columns: weeks.map((w) => `Week ${w.week}`), rows };
}

/** What changed since the previous week, read from the sessions. */
function weekChange(
  days: PlanDay[],
  specs: (RunSpec | null)[],
  prevDays: PlanDay[] | null,
  prevSpecs: (RunSpec | null)[] | null,
): WeekChange {
  const change: WeekChange = { liftsUp: false, easyTo: null, longTo: null, tempoTo: null, intervalsTo: null };
  if (!prevDays || !prevSpecs) return change;
  const working = (list: PlanDay[]) => {
    const m = new Map<LiftId, number>();
    // Working weights rise by whole steps in both units together, so either unit gives the same answer.
    for (const d of list) for (const s of d.lift?.sets ?? []) if (s.load === "working" && s.weight !== null) m.set(s.lift, s.weight.kg);
    return m;
  };
  const now = working(days);
  const before = working(prevDays);
  change.liftsUp = [...now].some(([lift, w]) => before.has(lift) && w > before.get(lift)!);
  specs.forEach((spec, i) => {
    const prev = prevSpecs[i];
    if (!spec || !prev || spec.kind !== prev.kind) return;
    const isLong = spec.kind === "long" || spec.kind === "long_tempo_finish" || (spec.kind === "run_walk" && spec.long);
    if (spec.kind === "tempo" && prev.kind === "tempo" && spec.work > prev.work) change.tempoTo = spec.work;
    else if (spec.kind === "intervals" && prev.kind === "intervals" && (spec.reps !== prev.reps || spec.work !== prev.work)) {
      change.intervalsTo = `${spec.reps} × ${spec.work} minutes`;
    } else if (spec.kind !== "tempo" && spec.kind !== "intervals" && spec.minutes > prev.minutes) {
      if (isLong) change.longTo = spec.minutes;
      else if (spec.kind !== "time_trial" && spec.kind !== "effort_check") change.easyTo = spec.minutes;
    }
  });
  return change;
}

/** The paces that appear in at least one session. */
/** Whether any set is a range like "5–8" rather than a fixed number. */
function hasRepRanges(days: PlanDay[]): boolean {
  return days.some((d) => d.lift?.sets.some((s) => s.reps.includes("–")));
}

function pacesUsed(weeks: PlanWeek[]): PaceZone[] {
  const used = new Set(weeks.flatMap((w) => w.days.flatMap((d) => d.run?.zones ?? [])));
  return (["easy", "tempo", "interval", "test"] as const).filter((z) => used.has(z));
}

function warmUpsFor(weeks: PlanWeek[], lifts: LiftId[]): WarmUp[] {
  return lifts.flatMap((lift) => {
    const sets = weeks.flatMap((w) => w.days.flatMap((d) => d.lift?.sets.filter((s) => s.lift === lift && s.weight !== null) ?? []));
    if (sets.length === 0) return [];
    const rows = (unit: WeightUnit) =>
      [...new Set(sets.map((s) => s.weight![unit]))]
        .sort((a, b) => a - b)
        .map((weight) => ({ weight, sets: warmUpSets(weight, unit) }));
    return [{ lift, byWeight: { kg: rows("kg"), lb: rows("lb") } }];
  });
}
