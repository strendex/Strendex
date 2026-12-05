// Display text for the Blueprint plan engine. Pure module.
//
// Every title, line, how-to step and guidance note in the plan is written here
// from fixed templates and the engine's own numbers — never by AI.
//
// - `line` says what a session is FOR, in plain English. It never carries a
//   weight, set, rep or duration: those live in `items`.
// - `howTo` holds only steps specific to that session, at most a handful.
//   General advice (paces are a guide, warm-up, reps in reserve, rest, double
//   progression) is written once, in `guidance`.
// - Anything that names a pace or a distance is written once per run unit.

import { LIFT_LABEL, formatWeight, warmUpSets } from "./loads";
import type {
  DayName,
  LiftId,
  LiftSet,
  LiftSlot,
  PaceRange,
  PlanDistance,
  PlanItem,
  RunKind,
  RunUnit,
  TemplateId,
  UnitText,
  WeightUnit,
} from "./types";

export const same = (text: string): UnitText => ({ km: text, mi: text });
const each = (fn: (unit: RunUnit) => string): UnitText => ({ km: fn("km"), mi: fn("mi") });
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

const DAY_LONG: Record<DayName, string> = {
  Mon: "Monday",
  Tue: "Tuesday",
  Wed: "Wednesday",
  Thu: "Thursday",
  Fri: "Friday",
  Sat: "Saturday",
  Sun: "Sunday",
};

// ---- Phases and templates ----------------------------------------------------------

export const PHASE_NAMES = ["Foundation", "Build", "Peak and retest"] as const;

const PHASE_FOCUS: Record<TemplateId, readonly [string, string, string]> = {
  strength_focus: [
    "Settle into your working weights. Start each rep range at the bottom with clean reps, and keep every run easy enough to talk.",
    "The weights go up every two weeks. Add a rep inside the range before the weight rises; the runs grow slowly.",
    "Week 7 is the heaviest week. Week 8 cuts the volume and retests your lifts and your run.",
  ],
  endurance_focus: [
    "Learn your paces. Lifting holds your strength with steady sets of five.",
    "The quality runs get longer and the long run grows. Lifting stays at maintenance.",
    "Week 7 is the biggest running week. Week 8 backs off and retests your run and your lifts.",
  ],
  balanced: [
    "Learn your weights and your paces. Finish every session feeling you had more to give.",
    "Lifts and runs build together, one small step at a time.",
    "Week 7 is the peak for both. Week 8 backs off and retests both.",
  ],
};

export function phaseFocus(template: TemplateId, phaseIndex: 0 | 1 | 2): string {
  return PHASE_FOCUS[template][phaseIndex];
}

export const TEMPLATE_LABEL: Record<TemplateId, string> = {
  strength_focus: "Strength focus",
  endurance_focus: "Endurance focus",
  balanced: "Balanced",
};

// ---- General guidance (once per plan) ---------------------------------------------

export function guidanceText(hasPaces: boolean, missingLifts: LiftId[]): { paces: string; lifting: string[] } {
  const paces = hasPaces
    ? "Paces are a guide, not a target to force. On hills, in heat, on trails or on tired legs, go by effort and let the pace drift. Easy runs should always feel conversational."
    : "Run by effort: easy means you can talk in full sentences, tempo means you can say a few words, and intervals are hard but controlled.";
  const lifting = [
    "Before every lift session, warm up for 5 minutes: easy cardio, then bodyweight squats and hinges.",
    "Then do the ramp-up sets shown in the session before the first working set of each lift.",
    "Reps in reserve: finish each working set with 1–2 good reps left; on sets of 5 and light sets, leave 2–3. Never grind a rep.",
    "Rest 2–3 minutes between working sets and 1–2 minutes between light sets.",
    "Double progression: add a rep a week; when you hit the top of the range on every set, the planned weight goes up.",
  ];
  if (missingLifts.length > 0) {
    lifting.push(
      `No ${missingLifts.map((l) => LIFT_LABEL[l].toLowerCase()).join(" or ")} number was entered, so choose a weight you could lift 2–3 more times than written, and use it again for the week 8 test.`,
    );
  }
  return { paces, lifting };
}

// ---- Lifts ------------------------------------------------------------------------

/** The run on the following day, if any: what a light-legs day keeps you fresh for. */
export type NextRun = { day: DayName; kind: RunKind } | null;

export type LiftTextContext = {
  template: TemplateId;
  unit: WeightUnit;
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
  time_trial: "time trial",
  effort_check: "effort check",
};

const freshFor = (next: NextRun) => (next ? `${DAY_LONG[next.day]}'s ${RUN_NOUN[next.kind]}` : "the rest of your week");

export function liftTitle(template: TemplateId, slot: LiftSlot, sets: LiftSet[]): string {
  if (slot === "test") return "Lift test";
  if (slot === "light") return "Light lift";
  if (slot === "F") return "Full-body lift";
  if (template === "endurance_focus") return slot === "L" ? "Strength maintenance · light legs" : "Strength maintenance";
  if (slot === "C") return "Lift C · light legs";
  if (template === "strength_focus" && sets.length > 0) return `Lift ${slot} · ${LIFT_LABEL[sets[0].lift]} first`;
  return `Lift ${slot}`;
}

/** What the session is for. No weights, sets, reps or minutes. */
function liftLine(slot: LiftSlot, sets: LiftSet[], ctx: LiftTextContext, focus: LiftId | "overall" | null): string {
  const first = sets[0]?.lift;
  const second = sets.find((s) => s.lift !== first)?.lift;
  const F = first ? LIFT_LABEL[first] : "Lifting";
  const S = second ? LIFT_LABEL[second] : null;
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

function setSpec(s: LiftSet, ctx: LiftTextContext): string {
  if (s.load === "test") {
    const at = s.weight !== null ? ` @ ${formatWeight(s.weight, ctx.unit)}` : " @ your week-1 weight";
    return `1 set, as many good reps as possible${at} · ${TEST_STOP[ctx.liftTest]}`;
  }
  const scheme = `${s.sets} × ${s.reps}`;
  return s.weight !== null
    ? `${scheme} @ ${formatWeight(s.weight, ctx.unit)}`
    : `${scheme} · a weight that leaves 2–3 reps in reserve`;
}

function setName(s: LiftSet): string {
  const label = LIFT_LABEL[s.lift];
  if (s.load === "test") return `${label} test`;
  if (s.load === "light" || s.load === "test_light") return `${label} (light)`;
  return label;
}

/** Ramp-up steps: one per lift, or one combined step for three or more lifts. */
function rampSteps(sets: LiftSet[], unit: WeightUnit): string[] {
  const top = new Map<LiftId, number>();
  for (const s of sets) if (s.weight !== null && !top.has(s.lift)) top.set(s.lift, s.weight);
  const parts: string[] = [];
  for (const [lift, weight] of top) {
    const ramp = warmUpSets(weight, unit);
    if (ramp.length > 0) parts.push(`${LIFT_LABEL[lift]} ${ramp.map((r) => `${formatWeight(r.weight, unit)} × ${r.reps}`).join(", ")}`);
  }
  if (parts.length === 0) return [];
  if (parts.length >= 3) return [`Ramp-up sets: ${parts.join("; ")}.`];
  return parts.map((p) => `Ramp-up: ${p}.`);
}

export function liftText(
  slot: LiftSlot,
  sets: LiftSet[],
  ctx: LiftTextContext,
  focus: LiftId | "overall" | null,
): { title: string; line: string; items: PlanItem[]; howTo: string[] } {
  const items = sets.map((s) => ({ name: setName(s), spec: same(setSpec(s, ctx)) }));
  const howTo = rampSteps(sets, ctx.unit);
  if (slot === "test") {
    howTo.push(
      `Test set: as many good reps as possible at the weight shown, then ${TEST_STOP[ctx.liftTest]}. Rest 3 minutes before each one.`,
      "Write down your reps for each lift, then finish with the lighter sets.",
    );
  } else if (slot === "light") {
    howTo.push("Keep every rep quick and easy.");
  } else if (sets.some((s) => (s.lift === "squat" || s.lift === "deadlift") && s.load === "light")) {
    howTo.push("Keep the light squats and deadlifts fast and smooth.");
  }
  if (ctx.first) howTo.push("Reminder: stop each set with 1–2 good reps left.");
  return { title: liftTitle(ctx.template, slot, sets), line: liftLine(slot, sets, ctx, focus), items, howTo };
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
  | { kind: "time_trial"; minutes: number; warm: number; cool: number; distanceLabel: string; standInFor: string | null }
  | { kind: "effort_check"; minutes: number; loop: number; runWalk: { run: number; walk: number } | null };

const EFFORT: Record<"easy" | "tempo" | "interval", string> = {
  easy: "easy, conversational effort",
  tempo: "comfortably hard effort",
  interval: "hard but controlled effort",
};

function paceText(paces: Paces, zone: "easy" | "tempo" | "interval"): UnitText {
  return paces ? paces[zone].display : same(EFFORT[zone]);
}

/** The whole session, for runs with several parts. */
const total = (minutes: number, d: PlanDistance | null): PlanItem => ({
  name: "Total",
  spec: d ? { km: `${minutes} min · ${d.display.km}`, mi: `${minutes} min · ${d.display.mi}` } : same(`${minutes} min`),
});

const withDistance = (text: UnitText, d: PlanDistance | null): UnitText =>
  d ? { km: `${text.km} · ${d.display.km}`, mi: `${text.mi} · ${d.display.mi}` } : text;

export function runTitle(spec: RunSpec): string {
  switch (spec.kind) {
    case "easy": return "Easy run";
    case "long": return "Long run";
    case "easy_strides": return "Easy run + strides";
    case "tempo": return "Tempo run";
    case "intervals": return "Intervals";
    case "long_tempo_finish": return "Long run, tempo finish";
    case "run_walk": return spec.long ? "Long run/walk" : "Run/walk";
    case "time_trial": return `Time trial: ${spec.distanceLabel}`;
    case "effort_check": return "Effort check";
  }
}

/** A short summary for the at-a-glance table. */
export function runGlance(spec: RunSpec): string {
  switch (spec.kind) {
    case "easy":
    case "long":
      return `${spec.minutes} min`;
    case "easy_strides": return `${spec.minutes} min + strides`;
    case "tempo": return `${spec.reps} × ${spec.work} min`;
    case "intervals": return `${spec.reps} × ${spec.work} min`;
    case "long_tempo_finish": return `${spec.minutes} min · last ${spec.finish} tempo`;
    case "run_walk": return `${spec.minutes} min · ${spec.run}:${spec.walk}`;
    case "time_trial": return `${spec.distanceLabel} time trial`;
    case "effort_check": return "Effort check";
  }
}

const GLANCE_KIND: Record<RunKind, string> = {
  easy: "Easy",
  long: "Long",
  easy_strides: "Easy",
  tempo: "Tempo",
  intervals: "Intervals",
  long_tempo_finish: "Long",
  run_walk: "Run/walk",
  time_trial: "",
  effort_check: "",
};

/** A cell under a row whose week-1 session was `rowKind`: names the session when it is a different one. */
export function glanceCell(rowKind: RunKind, spec: RunSpec): string {
  const summary = runGlance(spec);
  if (spec.kind === rowKind || spec.kind === "time_trial" || spec.kind === "effort_check") return summary;
  return `${GLANCE_KIND[spec.kind]} ${summary}`;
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
  const title = runTitle(spec);
  let items: PlanItem[];
  let howTo: UnitText[];

  switch (spec.kind) {
    case "easy":
    case "long":
      items = [{ name: title, spec: withDistance(each((u) => `${spec.minutes} min · ${easy[u]}`), distance) }];
      howTo = [
        same(spec.kind === "long" ? "Start slower than feels necessary and stay easy to the end." : "Keep it conversational the whole way."),
      ];
      break;
    case "easy_strides":
      items = [
        { name: "Easy run", spec: withDistance(each((u) => `${spec.minutes} min · ${easy[u]}`), distance) },
        { name: "Strides", spec: same("4 × 20 s relaxed, walk back between") },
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
        { name: "Warm-up", spec: each((u) => `${spec.warm} min · ${easy[u]}`) },
        {
          name: spec.kind === "tempo" ? "Tempo" : "Intervals",
          spec: each((u) => `${spec.reps} × ${spec.work} min · ${zone[u]} · ${spec.jog} min easy jog between`),
        },
        { name: "Cool-down", spec: each((u) => `${spec.cool} min · ${easy[u]}`) },
        total(spec.minutes, distance),
      ];
      howTo = [
        same(`Warm up ${spec.warm} min easy.`),
        each((u) =>
          spec.kind === "tempo"
            ? `Run ${spec.reps} × ${spec.work} min at ${zone[u]}, with ${spec.jog} min easy jog between: you can say a few words, not hold a conversation.`
            : `Run ${spec.reps} × ${spec.work} min at ${zone[u]}, with ${spec.jog} min easy jog between. The last rep should be as fast as the first.`,
        ),
        same(`Cool down ${spec.cool} min easy.`),
      ];
      break;
    }
    case "long_tempo_finish":
      items = [
        { name: "Easy", spec: each((u) => `${spec.minutes - spec.finish} min · ${easy[u]}`) },
        { name: "Tempo finish", spec: each((u) => `${spec.finish} min · ${tempo[u]}`) },
        total(spec.minutes, distance),
      ];
      howTo = [
        same(`Run the first ${spec.minutes - spec.finish} min easy.`),
        each((u) => `Finish with ${spec.finish} min at ${tempo[u]}, comfortably hard and even.`),
      ];
      break;
    case "run_walk":
      items = [{ name: title, spec: same(`${spec.minutes} min · run ${spec.run} min / walk ${spec.walk} min`) }];
      howTo = [
        same(`Alternate ${spec.run} min running with ${spec.walk} min brisk walking.`),
        same("If you can't talk while running, slow down."),
      ];
      break;
    case "time_trial": {
      const test = paces?.test ?? null;
      items = [
        { name: "Warm-up", spec: each((u) => `${spec.warm} min · ${easy[u]} · finish with 3 relaxed strides`) },
        { name: `${spec.distanceLabel} time trial`, spec: test ? each((u) => `Start around ${test.display[u]}`) : same("Fastest even pace you can hold") },
        { name: "Cool-down", spec: each((u) => `${spec.cool} min · ${easy[u]}`) },
        total(spec.minutes, distance),
      ];
      howTo = [
        same(`Warm up ${spec.warm} min easy, then 3 relaxed strides.`),
        test
          ? each((u) => `Run ${spec.distanceLabel} at the fastest pace you can hold evenly, starting around ${test.display[u]}. That pace is a guide, not a prediction.`)
          : same(`Run ${spec.distanceLabel} at the fastest pace you can hold evenly. Start steady and pick it up only near the end.`),
        ...(spec.standInFor
          ? [same(`This is a ${spec.distanceLabel} time trial, not a ${spec.standInFor.toLowerCase()}. Record it as a ${spec.distanceLabel} time.`)]
          : []),
        same(`Record your time, then cool down ${spec.cool} min easy.`),
      ];
      break;
    }
    case "effort_check":
      items = [{ name: "Effort-check loop", spec: same(`${spec.loop} min · conversational effort · record time and effort 1–10`) }];
      howTo = [
        ...(spec.minutes > spec.loop ? [same(`Jog or walk easily for ${Math.round((spec.minutes - spec.loop) / 2)} min first.`)] : []),
        same(
          `Run the same route as week 1, about ${spec.loop} min, at the same easy effort${spec.runWalk ? ` and the same run/walk pattern (${spec.runWalk.run} min / ${spec.runWalk.walk} min)` : ""}.`,
        ),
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
  return { title, line: runLine(spec, ctx), items, howTo };
}
