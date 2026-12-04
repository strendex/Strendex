// Display text for the Blueprint plan engine. Pure module.
//
// Every title, line, how-to step and phase note in the plan is written here
// from fixed templates and the engine's own numbers — never by AI. Anything
// naming a pace or a distance is written once per run unit (UnitText).

import { LIFT_LABEL, formatWeight, warmUpSets } from "./loads";
import type {
  LiftId,
  LiftSet,
  LiftSlot,
  PaceRange,
  PlanDistance,
  PlanItem,
  RunUnit,
  TemplateId,
  UnitText,
  WeightUnit,
} from "./types";

export const same = (text: string): UnitText => ({ km: text, mi: text });
const each = (fn: (unit: RunUnit) => string): UnitText => ({ km: fn("km"), mi: fn("mi") });

// ---- Phases ---------------------------------------------------------------------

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

// ---- Lifts ----------------------------------------------------------------------

export type LiftTextContext = {
  template: TemplateId;
  unit: WeightUnit;
  liftTest: "working_set" | "rep_check";
};

const TEST_STOP: Record<LiftTextContext["liftTest"], string> = {
  working_set: "stop 1 rep short of failure",
  rep_check: "stop 2–3 reps short of failure",
};

export function liftTitle(template: TemplateId, slot: LiftSlot, sets: LiftSet[]): string {
  if (slot === "test") return "Lift test";
  if (slot === "light") return "Light lift";
  if (slot === "F") return "Full-body lift";
  if (template === "endurance_focus") return slot === "L" ? "Strength maintenance · light legs" : "Strength maintenance";
  if (slot === "C") return "Lift C · light legs";
  if (template === "strength_focus" && sets.length > 0) return `Lift ${slot} · ${LIFT_LABEL[sets[0].lift]} first`;
  return `Lift ${slot}`;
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

function setPhrase(s: LiftSet, ctx: LiftTextContext): string {
  const label = LIFT_LABEL[s.lift];
  if (s.load === "test") {
    return s.weight !== null
      ? `${label}: one set of as many good reps as possible at ${formatWeight(s.weight, ctx.unit)}`
      : `${label}: one set of as many good reps as possible at your week-1 weight`;
  }
  const at = s.weight !== null ? ` at ${formatWeight(s.weight, ctx.unit)}` : " by feel";
  return `${label} ${s.sets} × ${s.reps}${at}`;
}

export function liftText(
  slot: LiftSlot,
  sets: LiftSet[],
  ctx: LiftTextContext,
): { title: string; line: string; items: PlanItem[]; howTo: string[] } {
  const title = liftTitle(ctx.template, slot, sets);
  // The line names the main work; a day of only light sets names those.
  const heavy = sets.filter((s) => s.load !== "test_light");
  const main = heavy.length > 0 ? heavy : sets;
  const line =
    slot === "test"
      ? `Retest day. ${main.map((s) => setPhrase(s, ctx)).join("; ")}. Then lighter sets to finish.`
      : `${main.map((s) => setPhrase(s, ctx)).join(", ")}.`;
  const items = sets.map((s) => ({ name: setName(s), spec: same(setSpec(s, ctx)) }));

  const howTo: string[] = ["Warm up for 5 minutes: easy cardio, then bodyweight squats and hinges."];
  const firstWeight = new Map<LiftId, number>();
  for (const s of sets) if (s.weight !== null && !firstWeight.has(s.lift)) firstWeight.set(s.lift, s.weight);
  for (const [lift, weight] of firstWeight) {
    const ramp = warmUpSets(weight, ctx.unit);
    if (ramp.length > 0) {
      howTo.push(`${LIFT_LABEL[lift]} warm-up: ${ramp.map((r) => `${formatWeight(r.weight, ctx.unit)} × ${r.reps}`).join(", ")}.`);
    }
  }
  if (slot === "test") {
    howTo.push(
      `Test set: as many good reps as possible at the weight shown, then ${TEST_STOP[ctx.liftTest]}. A good rep has the same depth and control as your first.`,
      "Write down the reps for each lift: that is your week-8 result.",
      "Finish with the lighter sets shown. Rest 3 minutes before each test set.",
    );
  } else {
    if (sets.some((s) => s.reps === "5–8")) {
      howTo.push("5–8 reps: finish each set with 1–2 good reps left. Add a rep a week while the weight stays the same.");
    }
    if (sets.some((s) => s.reps === "5" && s.load === "working")) {
      howTo.push("Sets of 5: smooth and repeatable, with 2–3 reps left in the tank.");
    }
    howTo.push("Rest 2–3 minutes between working sets, a little less on light sets.");
  }
  const byFeel = [...new Set(sets.filter((s) => s.weight === null).map((s) => s.lift))];
  if (byFeel.length > 0) {
    howTo.push(
      `No ${byFeel.map((l) => LIFT_LABEL[l].toLowerCase()).join(" or ")} number was entered, so pick a weight you could lift 2–3 more times than written. Use the same weight in week 8.`,
    );
  }
  return { title, line, items, howTo };
}

// ---- Runs -----------------------------------------------------------------------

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
  if (!paces) return same(EFFORT[zone]);
  return paces[zone].display;
}

/** "45 min at 5:45–6:10 /km." → "45 min at 5:45–6:10 /km (≈7.5 km)." */
const withDistance = (text: UnitText, d: PlanDistance | null): UnitText => {
  if (!d) return text;
  const add = (t: string, dist: string) => (t.endsWith(".") ? `${t.slice(0, -1)} (${dist}).` : `${t} (${dist})`);
  return { km: add(text.km, d.display.km), mi: add(text.mi, d.display.mi) };
};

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

const baselineStep = (loop: number) =>
  `Effort-check baseline: inside this run, pick a route of about ${loop} minutes you can repeat. Run it at conversational effort, record the time, and rate the effort from 1 to 10. You will repeat it in week 8.`;

export function runText(
  spec: RunSpec,
  paces: Paces,
  distance: PlanDistance | null,
  /** Minutes of the week-1 effort-check loop to record in this run; null for none. */
  baselineLoop: number | null,
): { title: string; line: UnitText; items: PlanItem[]; howTo: UnitText[] } {
  const easy = paceText(paces, "easy");
  const tempo = paceText(paces, "tempo");
  const interval = paceText(paces, "interval");
  const title = runTitle(spec);
  let line: UnitText;
  let items: PlanItem[];
  let howTo: UnitText[];
  const PACE_NOTE = same("Paces are a guide. On hills, in heat or on tired legs, go by effort and let the pace drift.");

  switch (spec.kind) {
    case "easy":
    case "long":
      line = withDistance(each((u) => `${spec.minutes} min at ${easy[u]}.`), distance);
      items = [{ name: title, spec: each((u) => `${spec.minutes} min · ${easy[u]}`) }];
      howTo = [
        same(spec.kind === "long"
          ? "Easy the whole way: you should be able to talk in full sentences at the end."
          : "Conversational: you can talk in full sentences."),
        PACE_NOTE,
      ];
      break;
    case "easy_strides":
      line = withDistance(each((u) => `${spec.minutes} min at ${easy[u]}, with 4 relaxed strides near the end.`), distance);
      items = [
        { name: "Easy run", spec: each((u) => `${spec.minutes} min · ${easy[u]}`) },
        { name: "Strides", spec: same("4 × 20 s relaxed, walk back between") },
      ];
      howTo = [
        same("Run easy and conversational."),
        same("In the last 5 minutes, add 4 strides of about 20 seconds: quick and smooth, not a sprint. Walk back between them."),
        PACE_NOTE,
      ];
      break;
    case "tempo":
      line = withDistance(
        each((u) => `${spec.minutes} min: ${spec.reps} × ${spec.work} min at ${tempo[u]}, ${spec.jog} min easy jog between.`),
        distance,
      );
      items = [
        { name: "Warm-up", spec: each((u) => `${spec.warm} min · ${easy[u]}`) },
        { name: "Tempo", spec: each((u) => `${spec.reps} × ${spec.work} min · ${tempo[u]} · ${spec.jog} min easy jog between`) },
        { name: "Cool-down", spec: each((u) => `${spec.cool} min · ${easy[u]}`) },
      ];
      howTo = [
        same(`Warm up for ${spec.warm} minutes at easy pace.`),
        each((u) => `Run ${spec.reps} × ${spec.work} minutes at ${tempo[u]}: comfortably hard, you can say a few words but not hold a conversation.`),
        same(`Jog easily for ${spec.jog} minutes between them.`),
        same(`Cool down for ${spec.cool} minutes at easy pace.`),
        PACE_NOTE,
      ];
      break;
    case "intervals":
      line = withDistance(
        each((u) => `${spec.minutes} min: ${spec.reps} × ${spec.work} min at ${interval[u]}, ${spec.jog} min easy jog between.`),
        distance,
      );
      items = [
        { name: "Warm-up", spec: each((u) => `${spec.warm} min · ${easy[u]}`) },
        { name: "Intervals", spec: each((u) => `${spec.reps} × ${spec.work} min · ${interval[u]} · ${spec.jog} min easy jog between`) },
        { name: "Cool-down", spec: each((u) => `${spec.cool} min · ${easy[u]}`) },
      ];
      howTo = [
        same(`Warm up for ${spec.warm} minutes at easy pace.`),
        each((u) => `Run ${spec.reps} × ${spec.work} minutes at ${interval[u]}: hard but controlled. The last rep should be as fast as the first.`),
        same(`Jog easily for ${spec.jog} minutes between them.`),
        same(`Cool down for ${spec.cool} minutes at easy pace.`),
        PACE_NOTE,
      ];
      break;
    case "long_tempo_finish":
      line = withDistance(
        each((u) => `${spec.minutes} min: easy at ${easy[u]}, the last ${spec.finish} min at ${tempo[u]}.`),
        distance,
      );
      items = [
        { name: "Easy", spec: each((u) => `${spec.minutes - spec.finish} min · ${easy[u]}`) },
        { name: "Tempo finish", spec: each((u) => `${spec.finish} min · ${tempo[u]}`) },
      ];
      howTo = [
        same(`Run the first ${spec.minutes - spec.finish} minutes easy and conversational.`),
        each((u) => `Run the last ${spec.finish} minutes at ${tempo[u]}: comfortably hard and even.`),
        same("Walk for a few minutes afterwards."),
        PACE_NOTE,
      ];
      break;
    case "run_walk":
      line = same(`${spec.minutes} min alternating ${spec.run} min running and ${spec.walk} min walking.`);
      items = [{ name: title, spec: same(`${spec.minutes} min · run ${spec.run} min / walk ${spec.walk} min`) }];
      howTo = [
        same(`Alternate ${spec.run} minute${spec.run === 1 ? "" : "s"} of running with ${spec.walk} minute${spec.walk === 1 ? "" : "s"} of brisk walking.`),
        same("Run slowly enough to talk. If you can't, slow down; the walking breaks are part of the plan."),
      ];
      break;
    case "time_trial": {
      const test = paces?.test ?? null;
      line = withDistance(same(`${spec.warm} min easy, then a ${spec.distanceLabel} time trial, then ${spec.cool} min easy.`), distance);
      items = [
        { name: "Warm-up", spec: each((u) => `${spec.warm} min · ${easy[u]} · finish with 3 relaxed strides`) },
        { name: `${spec.distanceLabel} time trial`, spec: test ? each((u) => `Start around ${test.display[u]}`) : same("Fastest even pace you can hold") },
        { name: "Cool-down", spec: each((u) => `${spec.cool} min · ${easy[u]}`) },
      ];
      howTo = [
        same(`Warm up for ${spec.warm} minutes at easy pace, then 3 relaxed strides.`),
        test
          ? each((u) => `Run ${spec.distanceLabel} at the fastest pace you can hold evenly. Start around ${test.display[u]} and pick it up only in the last part. The starting pace is a guide, not a prediction.`)
          : same(`Run ${spec.distanceLabel} at the fastest pace you can hold evenly. Start steady and pick it up only in the last part.`),
        ...(spec.standInFor
          ? [same(`This is a ${spec.distanceLabel} time trial, not a ${spec.standInFor.toLowerCase()}. Record it as a ${spec.distanceLabel} time.`)]
          : []),
        same("Record your time. Choose a flat route, or the same route as your benchmark if you can."),
        same(`Cool down for ${spec.cool} minutes at easy pace.`),
      ];
      break;
    }
    case "effort_check":
      line = same(`The same easy loop as week 1, about ${spec.loop} min, timed and rated.`);
      items = [{ name: "Effort-check loop", spec: same(`${spec.loop} min · conversational effort · record time and effort 1–10`) }];
      howTo = [
        same(`Run the same route you used in week 1, about ${spec.loop} minutes, at conversational effort.`),
        ...(spec.runWalk ? [same(`Use the same run/walk pattern as week 1: ${spec.runWalk.run} min running, ${spec.runWalk.walk} min walking.`)] : []),
        same("Record the time and rate the effort from 1 to 10. The same route at the same effort, faster or easier, is progress."),
        same("This is not a race: keep it conversational."),
      ];
      if (spec.minutes > spec.loop) howTo.unshift(same(`Jog or walk easily for ${Math.round((spec.minutes - spec.loop) / 2)} minutes before and after.`));
      break;
  }
  if (baselineLoop !== null) howTo.push(same(baselineStep(baselineLoop)));
  return { title, line, items, howTo };
}
