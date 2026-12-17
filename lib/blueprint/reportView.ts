// What each section of the Performance Blueprint v2 screen shows, worked out
// from the stored report. Pure module — no React, no I/O — so every value on
// the page is testable. Numbers come from the engine (plan) and the server's
// score facts; the only arithmetic here is formatting.
//
// Section copy that the design shows as fixed text is kept here too, with any
// day or lift it names filled in from this athlete's plan.

import { PHASE_WEEKS } from "@/lib/athleteReview/types";
import { DAY_LONG, LIFT_NAME, LIFT_SHORT, joinWords, textIn } from "./copy";
import { WEIGHT_UNITS, convertWeight, formatWeight, roundToStep, warmUpSets } from "./loads";
import { formatClock } from "./paces";
import type { BlueprintV2Result, RecoveryAnswers } from "./reportTypes";
import type { DayName, GoalLift, GoalRun, LiftId, PaceRange, PaceZone, PlanDay, ReportUnits, RunUnit, TrainingPlan, WeightUnit } from "./types";

const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
const upper = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** 98 → "98th", 62 → "62nd", 1 → "1st", 13 → "13th". */
export function ordinal(value: number): string {
  const n = Math.max(0, Math.min(100, Math.round(value)));
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th";
  return `${n}${suffix}`;
}

/** 275 → "4h 35m"; 55 → "55m". */
export function formatHours(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

const num = (w: number) => (Number.isInteger(w) ? String(w) : w.toFixed(1));

/** Whether the athlete has any running numbers to switch between km and mi. */
export function hasRunUnits(plan: TrainingPlan): boolean {
  return (plan.paces?.used.length ?? 0) > 0 || plan.weeks.some((w) => w.totals.runDistance !== null);
}

/** Whether the plan prescribes any weight to switch between kg and lb. */
export function hasWeightUnits(plan: TrainingPlan): boolean {
  return plan.weeks.some((w) => w.days.some((d) => d.lift?.sets.some((s) => s.weight !== null)));
}

/**
 * The units the report opens on: the athlete's own weight unit, and the
 * distance unit of the viewer's browser region when it is known (`browserRun`),
 * else the plan's.
 */
export function defaultUnits(plan: TrainingPlan, browserRun: RunUnit | null = null): ReportUnits {
  return { weight: plan.units.weightDefault, run: browserRun ?? plan.units.runDefault };
}

// ---- Header and summary -------------------------------------------------------------

export const INTRO_KICKER = "8-week block · built from your results";
export const INTRO_REST =
  "Every session is worked out from your results, your goals and your schedule.";

export function introSentence(plan: TrainingPlan): string {
  const hasRun = !plan.flags.noRun;
  const byGoal = plan.template.selectedFor === "goal";
  if (plan.template.id === "strength_focus") {
    const lift = plan.template.priorityLift && plan.template.priorityLift !== "overall" ? lower(LIFT_SHORT[plan.template.priorityLift]) : null;
    const held = hasRun ? ", with your running held steady" : "";
    if (byGoal) return `An 8-week plan built around your ${lift ?? "strength"} goal${held}.`;
    return `An 8-week plan built to raise your strength${held}.`;
  }
  if (plan.template.id === "endurance_focus") {
    const held = plan.goal.lifts.length > 0 ? ", with your lifting held steady" : "";
    return byGoal ? `An 8-week plan built around your running goal${held}.` : `An 8-week plan built to raise your running${held}.`;
  }
  return "An 8-week plan that builds your lifting and your running together.";
}

export type SummaryBar = { label: string; text: string; value: number; kind: "lift" | "run" };

export function summaryBars(result: BlueprintV2Result): SummaryBar[] {
  const bars: SummaryBar[] = [];
  if (result.plan.goal.lifts.length > 0) {
    const v = result.computed.strengthPercentile;
    bars.push({ label: "Strength", text: `${ordinal(v)} percentile`, value: v, kind: "lift" });
  }
  if (!result.plan.flags.noRun) {
    const v = result.computed.endurancePercentile;
    bars.push({ label: "Endurance", text: `${ordinal(v)} percentile`, value: v, kind: "run" });
  }
  return bars;
}

// ---- Goal card -------------------------------------------------------------------

export type GoalView = {
  big: string;
  caption: string;
  rows: { label: string; value: string }[];
  /** The athlete's own target when it is not the goal shown, and when week 8 only repeats an easy loop. */
  note: string | null;
};

/** "5K" → "a 5K", "Half marathon" → "a half marathon", "3 miles" → "a 3-mile run". */
function aRun(label: string): string {
  if (label === "3 miles") return "a 3-mile run";
  return `a ${/^\d/.test(label) ? label : lower(label)}`;
}

const NEXT_STEP = "That’s further than 8 weeks, so this is the next step.";
const NOT_THIS_PLAN = "This plan doesn’t set or test that.";

/** What became of a target the athlete typed that is not the goal shown above it. */
function ownTargetNote(goal: GoalLift | GoalRun | null, unit: WeightUnit): string | null {
  if (!goal?.ownTarget) return null;
  if ("lift" in goal) {
    return `Your own target is ${formatWeight(goal.ownTarget[unit], unit)}. ${goal.target ? NEXT_STEP : NOT_THIS_PLAN}`;
  }
  const { label, time } = goal.ownTarget;
  if (label === goal.benchmark.label) return `Your own target is ${time}. ${goal.target ? NEXT_STEP : NOT_THIS_PLAN}`;
  const article = /^(?:8|11|18):/.test(time) ? "an" : "a";
  return `Your own target is ${article} ${time} ${/^\d/.test(label) ? label : lower(label)}. ${NOT_THIS_PLAN}`;
}

export function goalView(plan: TrainingPlan, unit: WeightUnit): GoalView | null {
  const w = (n: Record<WeightUnit, number>) => formatWeight(n[unit], unit);
  const lifts = plan.goal.lifts;
  const run = plan.goal.run;
  const firstGlanceLift = plan.atAGlance.rows.find((r) => r.kind === "lift")?.key as LiftId | undefined;
  const focusLift =
    plan.template.priorityLift && plan.template.priorityLift !== "overall" ? plan.template.priorityLift : firstGlanceLift;

  const bigIsRun =
    run !== null &&
    (plan.template.id === "endurance_focus" || (plan.template.id === "balanced" && run.target !== null) || lifts.length === 0);
  const bigLift = bigIsRun ? null : lifts.find((l) => l.lift === focusLift) ?? lifts[0] ?? null;
  if (!bigIsRun && !bigLift) return null;

  const easyLoopCheck = plan.flags.runTest.kind === "effort_check";
  let big: string;
  let caption: string;
  if (bigIsRun && run) {
    if (run.target) {
      big = run.target.time;
      caption =
        run.target.label === run.benchmark.label
          ? `${run.benchmark.label}, down from ${run.benchmark.time}`
          : `${run.target.label}, your own target. Your ${run.benchmark.label} now: ${run.benchmark.time}`;
    } else {
      big = run.benchmark.time;
      caption = `${run.benchmark.label}, hold${easyLoopCheck ? "" : " and retest in week 8"}`;
    }
  } else {
    const l = bigLift!;
    big = w(l.target ?? l.current);
    caption = l.target !== null ? `${lower(LIFT_NAME[l.lift])}, up from ${w(l.current)}` : `${lower(LIFT_NAME[l.lift])}, hold and retest in week 8`;
  }

  const rows: GoalView["rows"] = [];
  for (const l of lifts) {
    if (bigLift && l.lift === bigLift.lift) continue;
    rows.push({ label: LIFT_SHORT[l.lift], value: l.target !== null ? `${w(l.current)} → ${w(l.target)}` : `hold ${w(l.current)}` });
  }
  if (run && !bigIsRun) {
    const test = easyLoopCheck ? "effort check in week 8" : "test in week 8";
    rows.push({
      label: run.benchmark.label,
      value: run.target && run.target.label === run.benchmark.label ? `${run.benchmark.time} → ${run.target.time}` : `hold ${run.benchmark.time}, ${test}`,
    });
  }
  const loopNote =
    run && easyLoopCheck && (bigIsRun || run.target !== null)
      ? `Your week 8 check is an easy loop, not ${aRun((run.target ?? run.benchmark).label)}.`
      : null;
  const note = [ownTargetNote(bigIsRun ? run : bigLift, unit), loopNote].filter(Boolean).join(" ") || null;
  return { big, caption, rows, note };
}

// ---- Week panel ---------------------------------------------------------------------

export type SessionView = {
  day: DayName;
  dot: "lift" | "run" | "rest";
  title: string;
  mins: string;
  line: string;
  items: { name: string; spec: string }[];
  how: string[];
};

export type StatTile = { value: string; label: string; run: boolean };

export type WeekView = { range: string; title: string; note: string; tiles: StatTile[]; sessions: SessionView[] };

function sessionView(d: PlanDay, units: ReportUnits): SessionView {
  const dot = d.kind === "rest" ? "rest" : d.kind === "run" ? "run" : "lift";
  const how = d.howTo.map((h) => textIn(h, units));
  return {
    day: d.day,
    dot,
    title: d.title,
    mins: d.durationMinutes !== null ? `${d.durationMinutes} min` : "",
    line: d.line[units.run],
    items: d.items.map((i) => ({ name: i.name, spec: textIn(i.spec, units) })),
    how: how.length > 1 ? how.map((t, i) => `${i + 1}. ${t}`) : how,
  };
}

/** The week panel for week `index` (0–7), in the chosen units. */
export function weekView(plan: TrainingPlan, index: number, units: ReportUnits): WeekView {
  const unit = units.run;
  const week = plan.weeks[index];
  const phaseIndex = PHASE_WEEKS.indexOf(week.phase.range);
  const tiles: StatTile[] = [];

  const liftRow = plan.atAGlance.rows.find((r) => r.kind === "lift");
  if (liftRow) {
    const cell = textIn(liftRow.cells[index], units);
    const value = cell === "Test" ? "Test" : cell === "Feel" ? "By feel" : /^\d/.test(cell) ? `${cell} ${units.weight}` : cell;
    tiles.push({ value, label: `${lower(LIFT_SHORT[liftRow.key as LiftId])} weight`, run: false });
  }
  if (week.totals.runMinutes > 0) {
    const d = week.totals.runDistance;
    tiles.push({ value: d ? `${num(d[unit])} ${unit}` : `${week.totals.runMinutes} min`, label: "running this week", run: true });
  }
  if (week.totals.longRunMinutes !== null) tiles.push({ value: `${week.totals.longRunMinutes} min`, label: "long run", run: false });
  tiles.push({ value: formatHours(week.totals.totalMinutes), label: "total training", run: false });

  return {
    range: `Phase ${phaseIndex + 1} of 3 · ${week.phase.range.toLowerCase()}`,
    title: `Week ${week.week} · ${week.phase.name}`,
    note: week.note,
    tiles,
    sessions: week.days.map((d) => sessionView(d, units)),
  };
}

// ---- At a glance ---------------------------------------------------------------------

export type GlanceViewRow = { key: string; name: string; sub: string; kind: "lift" | "run" | "total"; cells: string[] };

export function glanceView(plan: TrainingPlan, units: ReportUnits): GlanceViewRow[] {
  return plan.atAGlance.rows.map((r) => ({
    key: r.key,
    name: r.label,
    sub: textIn(r.sub, units),
    kind: r.kind,
    cells: r.cells.map((c) => textIn(c, units)),
  }));
}

// ---- Paces ---------------------------------------------------------------------------

export type PaceCard = { zone: PaceZone; label: string; value: string; suffix: string; text: string };

const PACE_TEXT: Record<PaceZone, string> = {
  easy: "You can talk in full sentences. Most of your running happens here. It should feel too slow.",
  tempo: "Comfortably hard. A pace you could hold for about an hour in a race. A few words at a time.",
  interval: "Hard but controlled. Hold the same pace on the last rep as the first.",
  test: "Your current best effort. Run it evenly; starting too fast is the most common way to lose time.",
};

/** "Wednesday" for one day, "Tue and Sun" or "Tue, Fri and Sun" for several. */
function dayList(days: DayName[]): string {
  if (days.length === 1) return DAY_LONG[days[0]];
  return joinWords(days);
}

function paceValue(range: PaceRange, unit: RunUnit): string {
  const fast = unit === "km" ? range.fastSecPerKm : range.fastSecPerMi;
  const slow = unit === "km" ? range.slowSecPerKm : range.slowSecPerMi;
  return fast === slow ? formatClock(fast) : `${formatClock(fast)}–${formatClock(slow)}`;
}

export function paceCards(plan: TrainingPlan, unit: RunUnit): PaceCard[] {
  const paces = plan.paces;
  if (!paces) return [];
  const week1 = plan.weeks[0].days;
  const daysWith = (kinds: string[]) => week1.filter((d) => d.run && kinds.includes(d.run.kind)).map((d) => d.day);
  const cards: PaceCard[] = [];
  for (const zone of paces.used) {
    const range = zone === "easy" ? paces.easy : zone === "tempo" ? paces.tempo : zone === "interval" ? paces.interval : paces.test;
    if (!range) continue;
    let label: string;
    if (zone === "test") {
      label = `${plan.flags.runTest.kind === "time_trial" ? plan.flags.runTest.distanceLabel : "Test"} pace · week 8 test`;
    } else {
      const days =
        zone === "easy"
          ? daysWith(["easy", "long", "easy_strides"])
          : zone === "tempo"
            ? daysWith(["tempo", "long_tempo_finish"])
            : daysWith(["intervals"]);
      const name = zone === "easy" ? "Easy" : zone === "tempo" ? "Tempo" : "Intervals";
      label = days.length > 0 ? `${name} · ${dayList(days)}` : name;
    }
    cards.push({ zone, label, value: paceValue(range, unit), suffix: ` /${unit}`, text: PACE_TEXT[zone] });
  }
  return cards;
}

export function pacesIntro(plan: TrainingPlan): string {
  const basis = plan.paces?.basis;
  const from = basis ? `Worked out from your ${basis.distanceLabel} of ${basis.time}. ` : "";
  return `${from}${plan.guidance.paces}`;
}

// ---- Lifting well --------------------------------------------------------------------

export const LIFTING_INTRO =
  "Warm up the same way every session, then three things to focus on for each lift. Warm-up weights below are for week 1 and scale with your working weight.";

const CUES: Record<LiftId, string[]> = {
  bench: [
    "Squeeze your shoulder blades back and down before you unrack.",
    "Lower the bar to your lower chest with control, about 2 seconds.",
    "Keep your feet planted and drive through the floor as you press.",
  ],
  squat: [
    "Take a big breath and brace before every rep.",
    "Knees track over your toes; hips reach knee height or just below.",
    "If a rep slows down a lot, that was your last one for the set.",
  ],
  deadlift: [
    "Bar over the middle of your foot, shins close to the bar.",
    "Pull the slack out of the bar before it leaves the floor.",
    "Reset on the floor every rep. No bouncing.",
  ],
};

export type LiftCard = { lift: LiftId; name: string; steps: { w: string; r: string }[]; cues: string[] };

export function liftCards(plan: TrainingPlan, unit: WeightUnit): LiftCard[] {
  const sets = plan.weeks[0].days.flatMap((d) => d.lift?.sets ?? []);
  return plan.atAGlance.rows
    .filter((r) => r.kind === "lift")
    .map((r) => {
      const lift = r.key as LiftId;
      const working =
        sets.find((s) => s.lift === lift && s.load === "working" && s.role === "priority") ??
        sets.find((s) => s.lift === lift && s.load === "working");
      const steps =
        working?.weight != null
          ? warmUpSets(working.weight[unit], unit).map((s) => ({
              w: s.weight === plan.units.bar[unit] ? `${formatWeight(s.weight, unit)} bar` : formatWeight(s.weight, unit),
              r: `× ${s.reps}`,
            }))
          : [];
      return { lift, name: LIFT_NAME[lift], steps, cues: CUES[lift] };
    });
}

// ---- When things don't go to plan --------------------------------------------------------

export type RowItem = { title: string; text: string };

export function planBRows(plan: TrainingPlan): RowItem[] {
  const week1 = plan.weeks[0].days;
  const firstLift = week1.find((d) => d.lift);
  const hard = week1.find((d) => d.kind === "run" && d.run?.hard && d.run.kind !== "long_tempo_finish");
  const long = week1.find(
    (d) => d.run && (d.run.kind === "long" || d.run.kind === "long_tempo_finish" || d.title === "Long run/walk"),
  );

  const keep: string[] = [];
  if (firstLift && firstLift.kind === "lift") {
    const f = firstLift.lift!.sets[0]?.lift;
    const what = firstLift.lift!.slot === "F" || !f ? "full-body session" : `${lower(LIFT_SHORT[f])} session`;
    keep.push(`${DAY_LONG[firstLift.day]}'s ${what}`);
  }
  if (hard) keep.push(`${DAY_LONG[hard.day]}'s ${hard.run!.kind === "intervals" ? "intervals" : "tempo"}`);
  if (long) keep.push(`${DAY_LONG[long.day]}'s long run`);

  const busy =
    week1.filter((d) => d.kind !== "rest").length <= 1
      ? "Keep your one session, even if it has to be shorter."
      : keep.length >= 2
        ? `Keep ${joinWords(keep)}. Those ${keep.length === 3 ? "three" : "two"} matter most.`
        : `Keep ${keep[0] ?? "your first session"}. It matters most.`;

  return [
    { title: "Missed a session", text: "Skip it and carry on with the next one. Never cram two sessions into one day." },
    {
      title: "Couldn't get 5 reps",
      text: "Repeat that weight next week instead of moving up. Missed it two weeks running? Go back one step and build again.",
    },
    {
      title: "Feeling run down",
      text: hard
        ? `Do one less set on each lift and make ${DAY_LONG[hard.day]} an easy run. Back to normal next week.`
        : "Do one less set on each lift and keep every run short and easy. Back to normal next week.",
    },
    { title: "Travelling or busy", text: busy },
    {
      title: "Sick or injured",
      text: "Stop and rest. When you're back, repeat the last full week you completed. Pain that doesn't go away needs a professional, not this plan.",
    },
  ];
}

// ---- Recovery basics --------------------------------------------------------------------

const SLEEP_HOURS: Record<RecoveryAnswers["sleepHours"], string> = {
  u5: "under 5 hours",
  "5_6": "5–6 hours",
  "6_7": "6–7 hours",
  "7_8": "7–8 hours",
  "8_9": "8–9 hours",
  "9p": "9+ hours",
};

export const RECOVERY_INTRO = "Training is the signal. Recovery is when you actually get stronger.";

export function recoveryCards(plan: TrainingPlan, answers: RecoveryAnswers): RowItem[] {
  let sleep: string;
  if (answers.sleepHours === "u5" || answers.sleepHours === "5_6" || answers.sleepHours === "6_7") {
    sleep = `Aim for 7–9 hours. You said you sleep ${SLEEP_HOURS[answers.sleepHours]} a night, so this is your easiest win.`;
  } else if (answers.sleepQuality === "poor" || answers.sleepQuality === "inconsistent" || answers.sleepQuality === "fair") {
    sleep = `Aim for 7–9 hours. You said your sleep is ${answers.sleepQuality}, so this is your easiest win.`;
  } else {
    sleep = `Aim for 7–9 hours. You said your sleep is ${answers.sleepQuality}, so keep protecting it.`;
  }
  const rest = plan.weeks[0].days.filter((d) => d.kind === "rest").map((d) => DAY_LONG[d.day]);
  const restText =
    rest.length === 0
      ? "Take at least one full day off each week. A walk is fine. Extra training is not."
      : rest.length > 3
        ? "Your rest days are part of the plan. A walk is fine. Extra training is not."
        : `${joinWords(rest)} ${rest.length > 1 ? "are" : "is"} part of the plan. A walk is fine. Extra training is not.`;
  return [
    { title: "Sleep", text: sleep },
    {
      title: "Food",
      text: "Protein at every meal and enough carbs on run days. If your lifts stall and you feel flat, you're probably not eating enough.",
    },
    { title: rest.length > 1 ? "Rest days" : "Rest day", text: restText },
  ];
}

// ---- After week 8 ---------------------------------------------------------------------

export type OutcomeCard = { kicker: string; title: string; text: string };

const RETAKE = "Retake your Hybrid Score with your new numbers and get a new Blueprint from a higher starting point.";
const BASICS: OutcomeCard = {
  kicker: "Little change",
  title: "Check the basics.",
  text: "Sleep, food and missed sessions explain most stalls. Fix those before changing the plan.",
};

export function afterWeek8Cards(result: BlueprintV2Result): OutcomeCard[] {
  const { plan, diagnosis } = result;
  const runName = plan.flags.noRun ? null : plan.flags.runTest.kind === "time_trial" ? plan.flags.runTest.distanceLabel : "easy loop";
  const fastest = (side: "running" | "lifting") =>
    (side === "running" && diagnosis.largestModelled === "endurance_push") || (side === "lifting" && diagnosis.largestModelled === "strength_push")
      ? " It's also the fastest way to raise your score."
      : "";

  if (plan.template.id === "endurance_focus" && runName) {
    return [
      { kicker: `${upper(runName)} faster, lifts held`, title: "It worked. Go again.", text: RETAKE },
      { kicker: `${upper(runName)} faster, lifts down`, title: "Rebalance.", text: `Make your next block lean toward lifting.${fastest("lifting")}` },
      BASICS,
    ];
  }
  if (plan.template.id === "balanced" && runName) {
    return [
      { kicker: `Lifts up and ${runName} faster`, title: "It worked. Go again.", text: RETAKE },
      { kicker: "One side moved, the other didn't", title: "Rebalance.", text: "Lean your next block toward the side that stalled." },
      BASICS,
    ];
  }
  const focus = plan.template.priorityLift && plan.template.priorityLift !== "overall" ? lower(LIFT_SHORT[plan.template.priorityLift]) : "lift";
  const cards: OutcomeCard[] = [
    { kicker: runName ? `More ${focus} reps, ${runName} held` : `More ${focus} reps`, title: "It worked. Go again.", text: RETAKE },
  ];
  if (runName) {
    cards.push({
      kicker: `${upper(focus === "lift" ? "lifts" : focus)} up, ${runName} slower`,
      title: "Rebalance.",
      text: `Make your next block lean toward running.${fastest("running")}`,
    });
  }
  cards.push(BASICS);
  return cards;
}

// ---- What would move your score most? ---------------------------------------------------

export type ScenarioRow = { id: string; label: string; from: number; to: number; isPlan: boolean };

/**
 * A scenario's lift target, rounded to `unit`'s step. In the athlete's own unit
 * it is the diagnosis' target; in the other unit it comes from the scenario's
 * projected kilograms, never from the rounded target converted.
 */
function scenarioLiftTarget(
  result: BlueprintV2Result,
  scenario: BlueprintV2Result["scenarios"][number],
  lift: { lift: LiftId; target: number },
  unit: WeightUnit,
): number {
  const native = result.plan.units.weightDefault;
  const projectedKg = scenario.projected?.inputs[`${lift.lift}Kg`] ?? null;
  const raw =
    unit === native || projectedKg === null ? convertWeight(lift.target, native, unit) : convertWeight(projectedKg, "kg", unit);
  return roundToStep(raw, WEIGHT_UNITS[unit].step);
}

export function scenarioRows(result: BlueprintV2Result, unit: WeightUnit): { rows: ScenarioRow[]; note: string | null } {
  const { diagnosis, scenarios, computed } = result;
  const from = Math.round(computed.hq);
  const rows: ScenarioRow[] = [];
  for (const s of scenarios) {
    if (!s.available || !s.projected) continue;
    const t = diagnosis.scenarioTargets[s.id];
    if (!t) continue;
    const isPlan = diagnosis.bestFit?.id === s.id;
    const moved = t.lifts.filter((l) => l.target !== null);
    const liftsText = joinWords(
      moved.map((l) => `${lower(l.label)} ${formatWeight(scenarioLiftTarget(result, s, { lift: l.lift, target: l.target! }, unit), unit)}`),
    );
    const pct = s.changes.benchPct || s.changes.squatPct || s.changes.deadliftPct;
    let label: string;
    if (s.id === "endurance_push") {
      label = t.run?.target ? `${isPlan ? "This plan: " : "Get your "}${t.run.label}${isPlan ? " about " : " down to about "}${t.run.target}` : s.title;
    } else if (s.id === "strength_push") {
      label = moved.length > 0 ? `${isPlan ? "This plan" : "Lift more"}: ${liftsText}` : s.title;
    } else {
      const run = t.run?.target ? `${t.run.label} about ${t.run.target}, ` : "";
      label = `${isPlan ? "This plan" : "A bit of both"}: ${run}lifts up ${pct}%`;
    }
    rows.push({ id: s.id, label, from, to: Math.round(s.projected.hq), isPlan });
  }
  rows.sort((a, b) => b.to - a.to);

  let note: string | null = null;
  const best = diagnosis.bestFit?.id ?? null;
  const largest = diagnosis.largestModelled;
  if (best && largest && best !== largest) {
    const side =
      largest === "endurance_push" ? "Running would move your score most right now." : largest === "strength_push" ? "Lifting would move your score most right now." : "Building both together would move your score most right now.";
    const why =
      diagnosis.bestFit?.selectedFor === "goal"
        ? "This plan follows your goal, not the score."
        : diagnosis.bestFit?.selectedFor === "lower_side"
          ? "This plan works on your lower side first."
          : "This plan builds both sides together.";
    note = `${side} ${why}`;
  } else if (best && largest && best === largest) {
    note = "This plan is also the change that would move your score most.";
  }
  return { rows, note };
}

export const DISCLAIMER =
  "Scores and the plan are calculated by Strendex. Two short passages may be written by AI from your results and answers. Training guidance, not medical advice.";
