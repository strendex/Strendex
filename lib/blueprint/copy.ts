// Display text for the Blueprint plan engine. Pure module.
//
// Every title, line, item, how-to step, week note and guidance note in the
// plan is written here from fixed templates and the engine's own numbers —
// never by AI. Wording follows the approved report design
// (docs/design/blueprint-v2-mockup.html).
//
// - `line` says what a session is FOR. It never carries a weight, set, rep or
//   duration: those live in `items`.
// - `howTo` holds only steps specific to that session. General advice lives
//   once, in `guidance`.
// - Anything that names a pace or a distance is written once per run unit;
//   anything that names a weight is written once per weight unit. No text
//   names both.

import { formatWeight, warmUpSets } from "./loads";
import type {
  DayName,
  LiftId,
  LiftSet,
  LiftSlot,
  PaceRange,
  PlanDistance,
  PlanItem,
  PlanText,
  ReportUnits,
  RunKind,
  RunUnit,
  TemplateId,
  UnitText,
  WeightText,
  WeightUnit,
  Weights,
} from "./types";

export const same = (text: string): UnitText => ({ km: text, mi: text });
const each = (fn: (unit: RunUnit) => string): UnitText => ({ km: fn("km"), mi: fn("mi") });
const eachWeight = (fn: (unit: WeightUnit) => string): WeightText => ({ kg: fn("kg"), lb: fn("lb") });

/** Whether a piece of plan text is written per weight unit. */
export const isWeightText = (text: PlanText): text is WeightText => "kg" in text;

/** A piece of plan text in the units the report is showing. */
export function textIn(text: PlanText, units: ReportUnits): string {
  return isWeightText(text) ? text[units.weight] : text[units.run];
}
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const DAY_LONG: Record<DayName, string> = {
  Mon: "Monday",
  Tue: "Tuesday",
  Wed: "Wednesday",
  Thu: "Thursday",
  Fri: "Friday",
  Sat: "Saturday",
  Sun: "Sunday",
};

/** Short lift names, for titles: "Bench + squat". */
export const LIFT_SHORT: Record<LiftId, string> = { bench: "Bench", squat: "Squat", deadlift: "Deadlift" };
/** Full lift names, for items, the at-a-glance table and lift cards. */
export const LIFT_NAME: Record<LiftId, string> = { bench: "Bench press", squat: "Squat", deadlift: "Deadlift" };

/** "Bench", "Bench + squat", "Squat, bench + deadlift". */
export function joinLifts(names: string[]): string {
  const [first, ...rest] = names;
  if (!first) return "";
  if (rest.length === 0) return first;
  const tail = rest.map(lower);
  return tail.length === 1 ? `${first} + ${tail[0]}` : `${first}, ${tail.slice(0, -1).join(", ")} + ${tail[tail.length - 1]}`;
}

/** "a, b and c" — for sentences. */
export function joinWords(words: string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

// ---- Phases, weeks and templates ----------------------------------------------------

export const PHASE_NAMES = ["Find your footing", "Build", "Peak and test"] as const;

const PHASE_FOCUS: Record<TemplateId, readonly [string, string, string]> = {
  strength_focus: [
    "Lifts start at about 75–80% of your best. Nothing should feel close to failing. You're learning the routine.",
    "Lifts step up every two weeks, and your runs grow a little at a time.",
    "Week 7 is your heaviest. Week 8 is lighter, then you test your lifts and your run to see how far you've come.",
  ],
  endurance_focus: [
    "Lifts start at about 75–80% of your best and hold steady while running leads. You're learning your paces.",
    "Your runs build a little at a time. Lifts step up once, in week 5.",
    "Week 7 is your biggest running week. Week 8 is lighter, then you test your run and your lifts.",
  ],
  balanced: [
    "Lifts start at about 75–80% of your best and every run stays comfortable. You're learning the routine.",
    "Lifts step up every two weeks while your runs grow a little at a time.",
    "Week 7 is your heaviest. Week 8 is lighter, then you test your lifts and your run.",
  ],
};

/** `hasPaces` is false for run/walk plans, which never show a pace. */
export function phaseFocus(template: TemplateId, phaseIndex: 0 | 1 | 2, hasPaces: boolean): string {
  const focus = PHASE_FOCUS[template][phaseIndex];
  return hasPaces ? focus : focus.replace("learning your paces", "learning the routine");
}

/** What changed from the week before, for the week note. */
export type WeekChange = {
  liftsUp: boolean;
  easyTo: number | null;
  longTo: number | null;
  tempoTo: number | null;
  intervalsTo: string | null;
};

export type WeekNoteContext = {
  maintenance: boolean;
  /** The strength focus lift, for "more reps on every bench set". */
  focusLift: LiftId | null;
  /** "your 5K" for a time trial, null for an effort check. */
  runTestLabel: string | null;
  hasLifts: boolean;
  /** False for run/walk plans, which never show a pace. */
  hasPaces: boolean;
  /** Whether this week has sets like 5–8; fixed sets of 5 have no extra rep to aim for. */
  repRanges: boolean;
};

/** One short note per week, from what actually changes that week. */
export function weekNote(week: number, change: WeekChange, ctx: WeekNoteContext): string {
  if (week === 1) {
    return ctx.maintenance
      ? `Weights start at about 75–80% of your best and hold steady. Learn the routine${ctx.hasPaces ? " and your paces" : ""}.`
      : "Weights start at about 75–80% of your best. Nothing should feel close to failing. Learn the routine.";
  }
  if (week === 2) {
    if (!ctx.repRanges) return "Same weights and runs as week 1. Keep the same reps and make each one cleaner.";
    return ctx.focusLift
      ? `Same weights and runs as week 1. Aim to get more reps on every ${lower(LIFT_SHORT[ctx.focusLift])} set.`
      : "Same weights and runs as week 1. Aim for an extra rep where you can.";
  }
  if (week === 4) return "Same as week 3. Own these weights before the next step.";
  if (week === 6) return "Same as week 5. Hitting your reps here means you're on track.";
  if (week === 8) {
    return ctx.runTestLabel
      ? `A lighter week, then you test your lifts and your ${ctx.runTestLabel}.`
      : "A lighter week, then you test your lifts and repeat your effort-check loop.";
  }
  const parts: string[] = [];
  if (change.liftsUp) parts.push(week === 3 ? "every lift goes up a little" : week === 5 ? "lifts go up again" : "lifts go up one last step");
  if (change.easyTo !== null) parts.push(`your easy run grows to ${change.easyTo} minutes`);
  if (change.longTo !== null) parts.push(`your long run reaches ${change.longTo} minutes`);
  if (change.tempoTo !== null) parts.push(`tempo efforts reach ${change.tempoTo} minutes`);
  if (change.intervalsTo !== null) parts.push(`intervals grow to ${change.intervalsTo}`);
  const reminder = ctx.hasLifts ? " Still stop every set with 1–2 good reps left." : "";
  if (week === 7) {
    if (parts.length === 0) return `Same as week 6: the last full week before the test.${reminder}`;
    return `Your heaviest week: ${joinWords(parts)}.${reminder}`;
  }
  if (parts.length === 0) return `Same as last week. Own these weights${ctx.hasPaces ? " and paces" : ""}.`;
  return `${week === 3 ? "First" : "Second"} step up: ${joinWords(parts)}.`;
}

export const TEMPLATE_LABEL: Record<TemplateId, string> = {
  strength_focus: "Strength focus",
  endurance_focus: "Endurance focus",
  balanced: "Balanced",
};

// ---- General guidance (once per plan) ---------------------------------------------

export function guidanceText(hasPaces: boolean, repRanges: boolean, missingLifts: LiftId[]): { paces: string; lifting: string[] } {
  const paces = hasPaces
    ? "Paces are a guide, not a target to force. On hills, in heat, on trails or on tired legs, go by effort and let the pace drift. Easy runs should always feel conversational."
    : "Run by effort: easy means you can talk in full sentences, tempo means you can say a few words, and intervals are hard but controlled.";
  const lifting = [
    "Before every lift session, warm up for 5 minutes: easy cardio, then bodyweight squats and hinges.",
    "Then do the ramp-up sets shown in the session before the first working set of each lift.",
    "Reps in reserve: finish each working set with 1–2 good reps left; on sets of 5 and light sets, leave 2–3. Never grind a rep.",
    "Rest 2–3 minutes between working sets and 1–2 minutes between light sets.",
  ];
  // Only for plans with sets like 5–8: fixed sets of 5 have no range to climb.
  if (repRanges) {
    lifting.push("Double progression: add a rep a week; when you hit the top of the range on every set, the planned weight goes up.");
  }
  if (missingLifts.length > 0) {
    lifting.push(
      `No ${missingLifts.map((l) => lower(LIFT_SHORT[l])).join(" or ")} number was entered, so choose a weight you could lift 2–3 more times than written, and use it again for the week 8 test.`,
    );
  }
  return { paces, lifting };
}

// ---- Lifts ------------------------------------------------------------------------

/** The run on the following day, if any: what a light-legs day keeps you fresh for. */
export type NextRun = { day: DayName; kind: RunKind } | null;

export type LiftTextContext = {
  template: TemplateId;
  liftTest: "working_set" | "rep_check";
  next: NextRun;
  /** The first lift session of the plan carries one short reminder. */
  first: boolean;
};

const TEST_STOP: Record<LiftTextContext["liftTest"], string> = {
  working_set: "stop 1 rep short of failure",
  rep_check: "stop 2–3 reps short of failure",
};

const RUN_NOUN: Record<RunKind, string> = {
  easy: "easy run",
  easy_strides: "easy run",
  tempo: "tempo run",
  intervals: "intervals",
  long: "long run",
  long_tempo_finish: "long run",
  run_walk: "run/walk",
  time_trial: "test",
  effort_check: "effort check",
};

const freshFor = (next: NextRun) => (next ? `${DAY_LONG[next.day]}'s ${RUN_NOUN[next.kind]}` : "the rest of your week");

const uniqueLifts = (sets: LiftSet[]) => [...new Set(sets.map((s) => s.lift))];

/** "Bench + squat", "Bench + light legs", "Light squat + bench", "Bench, squat + deadlift test". */
export function liftTitle(slot: LiftSlot, sets: LiftSet[]): string {
  const lifts = uniqueLifts(sets);
  if (slot === "test") return `${joinLifts(uniqueLifts(sets.filter((s) => s.load === "test")).map((l) => LIFT_SHORT[l]))} test`;
  if (slot === "light") return `Light ${lower(joinLifts(lifts.map((l) => LIFT_SHORT[l])))}`;
  if (slot === "C" || slot === "L") {
    const first = sets[0];
    if (first && first.load === "light") {
      return `Light ${lower(joinLifts(lifts.map((l) => LIFT_SHORT[l])))}`;
    }
    const heavy = uniqueLifts(sets.filter((s) => s.load !== "light")).map((l) => LIFT_SHORT[l]);
    return `${joinLifts(heavy)} + light legs`;
  }
  return joinLifts(lifts.map((l) => LIFT_SHORT[l]));
}

/** What the session is for. No weights, sets, reps or minutes. */
function liftLine(slot: LiftSlot, sets: LiftSet[], ctx: LiftTextContext, focus: LiftId | "overall" | null): string {
  const first = sets[0]?.lift;
  const second = sets.find((s) => s.lift !== first)?.lift;
  const F = first ? LIFT_SHORT[first] : "Lifting";
  const S = second ? LIFT_SHORT[second] : null;
  if (slot === "test") return "Retest day: see how many reps you get at your week 1 weights.";
  if (slot === "light") return "Easy lifting to stay fresh for the rest of test week.";
  if (slot === "F") {
    if (ctx.template === "strength_focus") return `One full-body session, with ${lower(F)} first while you're fresh.`;
    if (ctx.template === "endurance_focus") return "One full-body session that keeps all three lifts strong while running leads.";
    return "One full-body session that covers all three lifts.";
  }
  if (slot === "C" || slot === "L") {
    return sets[0]?.load === "light"
      ? `Lighter ${lower(F)}s today, so you're fresh for ${freshFor(ctx.next)}.`
      : `${F} again, with lighter legs so you're fresh for ${freshFor(ctx.next)}.`;
  }
  if (ctx.template === "endurance_focus") return "Keeps your strength steady while running takes priority.";
  if (ctx.template === "balanced") return `${F} and ${S ? lower(S) : "more"}: steady strength work that leaves energy for your runs.`;
  if (focus === "overall" || focus === null) return `${F} leads today${S ? `, with ${lower(S)} to follow` : ""}.`;
  return slot === "A"
    ? `Your main ${lower(F)} day. ${F} comes first while you're fresh.`
    : `Your second ${lower(F)} day${S ? `, paired with heavy ${lower(S)}` : ""}.`;
}

/** "4 sets of 5–8 reps at 77.5 kg". */
function setPhrase(s: LiftSet, unit: WeightUnit): string {
  if (s.load === "test") {
    return s.weight !== null ? `1 set, max good reps at ${formatWeight(s.weight[unit], unit)}` : "1 set, max good reps at your week-1 weight";
  }
  const scheme = `${s.sets} ${s.sets === 1 ? "set" : "sets"} of ${s.reps} reps`;
  return s.weight !== null ? `${scheme} at ${formatWeight(s.weight[unit], unit)}` : `${scheme}, a weight with 2–3 reps in reserve`;
}

/** One item per lift: a test day reads "1 set, max good reps at 77.5 kg, then 2 sets of 5 reps at 70 kg". */
function liftItems(sets: LiftSet[]): PlanItem[] {
  return uniqueLifts(sets).map((lift) => ({
    name: LIFT_NAME[lift],
    spec: eachWeight((unit) => sets.filter((s) => s.lift === lift).map((s) => setPhrase(s, unit)).join(", then ")),
  }));
}

/**
 * Ramp-up steps: one per lift, or one combined step for three or more lifts.
 * A lift gets a step when it needs ramp-up sets in either unit, so both units
 * always have the same steps.
 */
function rampSteps(sets: LiftSet[]): WeightText[] {
  const top = new Map<LiftId, Weights>();
  for (const s of sets) if (s.weight !== null && !top.has(s.lift)) top.set(s.lift, s.weight);
  const parts: WeightText[] = [];
  for (const [lift, weight] of top) {
    const ramps = { kg: warmUpSets(weight.kg, "kg"), lb: warmUpSets(weight.lb, "lb") };
    if (ramps.kg.length === 0 && ramps.lb.length === 0) continue;
    parts.push(
      eachWeight((unit) =>
        ramps[unit].length > 0
          ? `${LIFT_SHORT[lift]} ${ramps[unit].map((r) => `${formatWeight(r.weight, unit)} × ${r.reps}`).join(", ")}`
          : `${LIFT_SHORT[lift]} none needed (the empty bar is your working weight)`,
      ),
    );
  }
  if (parts.length === 0) return [];
  if (parts.length >= 3) return [eachWeight((unit) => `Ramp-up sets: ${parts.map((p) => p[unit]).join("; ")}.`)];
  return parts.map((p) => eachWeight((unit) => `Ramp-up: ${p[unit]}.`));
}

export function liftText(
  slot: LiftSlot,
  sets: LiftSet[],
  ctx: LiftTextContext,
  focus: LiftId | "overall" | null,
): { title: string; line: string; items: PlanItem[]; howTo: PlanText[] } {
  const howTo: PlanText[] = rampSteps(sets);
  const add = (...steps: string[]) => howTo.push(...steps.map(same));
  if (slot === "test") {
    add(
      `Test set: as many good reps as possible at the weight shown, then ${TEST_STOP[ctx.liftTest]}. Rest 3 minutes before each one.`,
      "Write down your reps for each lift, then finish with the lighter sets.",
    );
  } else if (slot === "light") {
    add("Keep every rep quick and easy.");
  } else if (sets.some((s) => (s.lift === "squat" || s.lift === "deadlift") && s.load === "light")) {
    add("Keep the light squats and deadlifts fast and smooth.");
  }
  if (ctx.first) add("Reminder: stop each set with 1–2 good reps left.");
  return { title: liftTitle(slot, sets), line: liftLine(slot, sets, ctx, focus), items: liftItems(sets), howTo };
}

export function combinedTitle(test: boolean): string {
  return test ? "Lift test + effort check" : "Full-body lift + easy run";
}

export function combinedLine(test: boolean): string {
  return test
    ? "Retest day: lift at your week 1 weights, then repeat your easy loop."
    : "Your whole week in one session: lifts first, then a short easy run.";
}

// ---- Runs -------------------------------------------------------------------------

export type Paces = { easy: PaceRange; tempo: PaceRange; interval: PaceRange; test: PaceRange | null } | null;

export type RunSpec =
  | { kind: "easy" | "long"; minutes: number }
  | { kind: "easy_strides"; minutes: number }
  | { kind: "tempo"; minutes: number; warm: number; reps: number; work: number; jog: number; cool: number }
  | { kind: "intervals"; minutes: number; warm: number; reps: number; work: number; jog: number; cool: number }
  | { kind: "long_tempo_finish"; minutes: number; finish: number }
  | { kind: "run_walk"; minutes: number; run: number; walk: number; long: boolean }
  | {
      kind: "time_trial";
      minutes: number;
      warm: number;
      cool: number;
      distanceLabel: string;
      standInFor: string | null;
      /** The benchmark time to beat, when the trial is at the benchmark distance. */
      target: string | null;
    }
  | { kind: "effort_check"; minutes: number; loop: number; runWalk: { run: number; walk: number } | null };

const EFFORT: Record<"easy" | "tempo" | "interval", string> = {
  easy: "easy, conversational effort",
  tempo: "comfortably hard effort",
  interval: "hard but controlled effort",
};

function paceText(paces: Paces, zone: "easy" | "tempo" | "interval"): UnitText {
  return paces ? paces[zone].display : same(EFFORT[zone]);
}

const distanceItem = (d: PlanDistance | null): PlanItem[] =>
  d ? [{ name: "Distance", spec: { km: `about ${d.display.km.replace("≈", "")}`, mi: `about ${d.display.mi.replace("≈", "")}` } }] : [];

export function runTitle(spec: RunSpec): string {
  switch (spec.kind) {
    case "easy": return "Easy run";
    case "long": return "Long run";
    case "easy_strides": return "Easy run + strides";
    case "tempo": return "Tempo run";
    case "intervals": return "Intervals";
    case "long_tempo_finish": return "Long run, tempo finish";
    case "run_walk": return spec.long ? "Long run/walk" : "Run/walk";
    case "time_trial": return `${spec.distanceLabel} test`;
    case "effort_check": return "Effort check";
  }
}

/** The at-a-glance cell for a run: bare numbers, or the session's name when it changes kind. */
export function glanceCell(rowKind: RunKind, spec: RunSpec): string {
  switch (spec.kind) {
    case "time_trial": return `${spec.distanceLabel} test`;
    case "effort_check": return "Check";
    case "tempo":
    case "intervals": {
      const v = `${spec.reps}×${spec.work}`;
      return spec.kind === rowKind ? v : `${upper(spec.kind === "tempo" ? "tempo" : "intervals")} ${v}`;
    }
    default: {
      const v = String(spec.minutes);
      if (spec.kind === rowKind || (rowKind === "easy" && spec.kind === "easy_strides") || (rowKind === "long" && spec.kind === "long_tempo_finish")) return v;
      if (spec.kind === "run_walk") return rowKind === "run_walk" ? v : `Run/walk ${v}`;
      return `${spec.kind === "long" || spec.kind === "long_tempo_finish" ? "Long" : "Easy"} ${v}`;
    }
  }
}

/** The at-a-glance sub-label for a run row: "Tuesday · min", "Wednesday · main set". */
export function glanceRunSub(day: DayName, spec: RunSpec): string {
  return `${DAY_LONG[day]} · ${spec.kind === "tempo" || spec.kind === "intervals" ? "main set" : "min"}`;
}

export type RunTextContext = {
  /** Minutes of the week-1 effort-check loop to record in this run; null for none. */
  baselineLoop: number | null;
  /** Hard runs in this week, so a lone tempo run can say so. */
  hardRunsInWeek: number;
  week8: boolean;
  /** The first run of the plan carries one short reminder. */
  first: boolean;
};

function runLine(spec: RunSpec, ctx: RunTextContext): string {
  switch (spec.kind) {
    case "easy":
      return ctx.week8 ? "Short and easy, to stay fresh for test week." : "Slow enough to talk in full sentences.";
    case "easy_strides": return "Easy running with a few quick, relaxed strides to stay sharp.";
    case "tempo":
      return ctx.hardRunsInWeek <= 1
        ? "Your one hard run of the week. This keeps your speed."
        : "Comfortably hard, sustained running that lifts your threshold.";
    case "intervals": return "Short, fast repeats that build your top-end speed.";
    case "long": return "Your longest run, all at easy pace.";
    case "long_tempo_finish": return "Your longest run, with a strong finish at tempo pace.";
    case "run_walk":
      return spec.long
        ? "Your longest session of the week, running and walking in turns."
        : "Running and walking in turns, building your running a little at a time.";
    case "time_trial":
      return spec.standInFor
        ? `Test day: a ${spec.distanceLabel} time trial, recorded as a plain ${spec.distanceLabel} time.`
        : `Test day: run your ${spec.distanceLabel} as fast as you can hold evenly.`;
    case "effort_check": return "Repeat your week 1 loop at the same easy effort and compare.";
  }
}

export function runText(
  spec: RunSpec,
  paces: Paces,
  distance: PlanDistance | null,
  ctx: RunTextContext,
): { title: string; line: string; items: PlanItem[]; howTo: UnitText[] } {
  const easy = paceText(paces, "easy");
  const tempo = paceText(paces, "tempo");
  const interval = paceText(paces, "interval");
  let items: PlanItem[];
  let howTo: UnitText[];

  switch (spec.kind) {
    case "easy":
    case "long":
      items = [
        { name: "Time", spec: same(`${spec.minutes} min, no stopping`) },
        { name: "Pace", spec: easy },
        ...distanceItem(distance),
      ];
      howTo = [
        same(spec.kind === "long" ? "Start slower than feels necessary and stay easy to the end." : "Keep it conversational the whole way."),
      ];
      break;
    case "easy_strides":
      items = [
        { name: "Time", spec: same(`${spec.minutes} min`) },
        { name: "Pace", spec: easy },
        { name: "Strides", spec: same("4 × 20 s, relaxed, near the end") },
        ...distanceItem(distance),
      ];
      howTo = [
        same("Run easy for most of it."),
        same("In the last 5 minutes, add 4 relaxed strides of about 20 seconds: quick and smooth, not a sprint. Walk back between them."),
      ];
      break;
    case "tempo":
    case "intervals": {
      const zone = spec.kind === "tempo" ? tempo : interval;
      items = [
        { name: "Warm-up", spec: same(`${spec.warm} min easy`) },
        { name: "Main set", spec: each((u) => `${spec.reps} × ${spec.work} min at ${zone[u]}`) },
        { name: "Between", spec: same(`${spec.jog} min easy jog`) },
        { name: "Cool-down", spec: same(`${spec.cool} min easy`) },
        ...distanceItem(distance),
      ];
      howTo = [
        same(
          spec.kind === "tempo"
            ? "Comfortably hard: steady breathing, only a few words at a time."
            : "Hard but controlled. The last rep should be as fast as the first.",
        ),
        same("Every effort should be the same pace. If the last one is much slower, start the first one slower next week."),
      ];
      break;
    }
    case "long_tempo_finish":
      items = [
        { name: "Time", spec: same(`${spec.minutes} min`) },
        { name: "Easy", spec: each((u) => `${spec.minutes - spec.finish} min at ${easy[u]}`) },
        { name: "Finish", spec: each((u) => `${spec.finish} min at ${tempo[u]}`) },
        ...distanceItem(distance),
      ];
      howTo = [
        same(`Run the first ${spec.minutes - spec.finish} min easy.`),
        same(`Finish with ${spec.finish} min at tempo, comfortably hard and even.`),
      ];
      break;
    case "run_walk":
      items = [
        { name: "Time", spec: same(`${spec.minutes} min`) },
        { name: "Pattern", spec: same(`run ${spec.run} min, walk ${spec.walk} min`) },
      ];
      howTo = [
        same(`Alternate ${spec.run} min running with ${spec.walk} min brisk walking.`),
        same("If you can't talk while running, slow down."),
      ];
      break;
    case "time_trial": {
      const test = paces?.test ?? null;
      items = [
        { name: "Warm-up", spec: same(`${spec.warm} min easy + 3 relaxed strides`) },
        { name: "Test", spec: test ? each((u) => `${spec.distanceLabel} at about ${test.display[u]}`) : same(`${spec.distanceLabel}, fastest even pace`) },
        { name: "Cool-down", spec: same(`${spec.cool} min easy`) },
        ...(spec.target ? [{ name: "Target", spec: same(`under ${spec.target}`) }] : []),
      ];
      howTo = [
        test
          ? each((u) => `Start at about ${test.display[u]}, not faster. Speed up only near the end if you feel good. That pace is a guide, not a prediction.`)
          : same("Start steady, not fast. Speed up only near the end if you feel good."),
        ...(spec.standInFor
          ? [same(`This is a ${spec.distanceLabel} time trial, not a ${spec.standInFor.toLowerCase()}. Record it as a ${spec.distanceLabel} time.`)]
          : []),
        same("Write down your time."),
      ];
      break;
    }
    case "effort_check":
      items = [
        { name: "Loop", spec: same(`about ${spec.loop} min, same route as week 1`) },
        { name: "Effort", spec: same(spec.runWalk ? `conversational, run ${spec.runWalk.run} min / walk ${spec.runWalk.walk} min` : "conversational") },
        { name: "Record", spec: same("time and effort, 1–10") },
      ];
      howTo = [
        ...(spec.minutes > spec.loop ? [same(`Jog or walk easily for ${Math.round((spec.minutes - spec.loop) / 2)} min first.`)] : []),
        same("Run the same route as week 1 at the same easy effort."),
        same("Record the time and rate the effort from 1 to 10. Faster or easier at the same effort is progress."),
      ];
      break;
  }
  if (ctx.baselineLoop !== null) {
    howTo.push(
      same(
        `Effort-check baseline: inside this run, time a route of about ${ctx.baselineLoop} min you can repeat, at conversational effort. Note the time and rate the effort 1–10; you'll repeat it in week 8.`,
      ),
    );
  }
  if (ctx.first && spec.kind !== "run_walk") {
    howTo.push(same(paces ? "Reminder: paces are a guide; go by effort on hills or tired legs." : "Reminder: run by feel, at an effort you could talk through."));
  }
  return { title: runTitle(spec), line: runLine(spec, ctx), items, howTo };
}
