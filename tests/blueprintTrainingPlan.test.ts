// Blueprint plan engine (lib/blueprint): the deterministic eight-week plan.
// Inputs are built the production way (buildSnapshot → computeScore →
// computeScenarios → diagnose) against a simulated test dataset.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";

import { planLimits } from "../lib/athleteReview/planLimits";
import type { AssessmentAnswers } from "../lib/athleteReview/types";
import { textIn } from "../lib/blueprint/copy";
import { WEIGHT_UNITS, testLightWeight, weekOneWeight } from "../lib/blueprint/loads";
import { buildTrainingPlan } from "../lib/blueprint/trainingPlan";
import type { LiftId, PlanDay, PlanText, RunKind, TemplateId, TrainingPlan, WeightUnit } from "../lib/blueprint/types";
import { SAMPLE_ATHLETES } from "../lib/blueprint/devSample";
import { REFERENCE_ATHLETE, athleteInput, planInOneUnit, type AthleteSpec } from "./helpers/trainingPlan";

const plan = (spec: AthleteSpec) => buildTrainingPlan(athleteInput(spec));
const withAnswers = (spec: AthleteSpec, answers: Partial<AssessmentAnswers>): AthleteSpec => ({
  ...spec,
  answers: { ...spec.answers, ...answers },
});

/**
 * The weight of `lift` in its first set with this role on the first day it
 * appears, week by week — in the athlete's own unit unless `unit` is given.
 */
function weights(p: TrainingPlan, lift: LiftId, role: string, load = "working", unit?: WeightUnit): (number | null)[] {
  return p.weeks.map((w) => {
    for (const d of w.days) {
      const s = d.lift?.sets.find((x) => x.lift === lift && x.role === role && x.load === load);
      if (s) return s.weight?.[unit ?? p.units.weightDefault] ?? null;
    }
    return null;
  });
}

/** Plan text in the athlete's own weight unit, with running in km (K) or mi (M). */
const K = (p: TrainingPlan, t: PlanText) => textIn(t, { weight: p.units.weightDefault, run: "km" });
const M = (p: TrainingPlan, t: PlanText) => textIn(t, { weight: p.units.weightDefault, run: "mi" });

const runOf = (p: TrainingPlan, week: number, kind: RunKind) =>
  p.weeks[week - 1].days.find((d) => d.run?.kind === kind)?.run ?? null;
const minutesOf = (p: TrainingPlan, kind: RunKind) => p.weeks.slice(0, 7).map((w) => runOf(p, w.week, kind)?.minutes ?? null);
const sessions = (days: PlanDay[]) => days.filter((d) => d.kind !== "rest");

// Athletes that land on each template through the diagnosis' own best fit.
const STRENGTH: AthleteSpec = withAnswers(REFERENCE_ATHLETE, { strengthSessions: 3, enduranceSessions: 5 });
const ENDURANCE: AthleteSpec = withAnswers(REFERENCE_ATHLETE, {
  primaryGoal: "endurance",
  targetEvent: "5k",
  strengthSessions: 3,
  enduranceSessions: 5,
});
const BALANCED: AthleteSpec = {
  unit: "kg",
  bodyweight: 80,
  bench: 90,
  squat: 120,
  deadlift: 150,
  run: { distance: "5k", time: "26:00" },
  answers: { primaryGoal: "balance", strengthSessions: 3, enduranceSessions: 5, weeklyRunVolume: "21_35" },
};
const BEGINNER: AthleteSpec = {
  unit: "kg",
  bodyweight: 75,
  bench: 50,
  squat: 70,
  deadlift: 80,
  run: { distance: "5k", time: "34:00" },
  answers: {
    primaryGoal: "athleticism",
    trainingYears: "u1",
    background: "general",
    consistency: "inconsistent",
    strengthSessions: 1,
    enduranceSessions: 0,
    weeklyRunVolume: "none",
    sessionDuration: "30_45",
    daysAvailable: 3,
    mainConstraint: "injury",
  },
};
const LB_LIFTER: AthleteSpec = {
  unit: "lb",
  bodyweight: 200,
  bench: 225,
  squat: 315,
  deadlift: 405,
  run: { distance: "5k", time: "26:00" },
  answers: { primaryGoal: "strength", priorityLift: "squat", daysAvailable: 4, weeklyRunVolume: "10_20", enduranceSessions: 2 },
};

const TEMPLATE_ATHLETES: [TemplateId, AthleteSpec][] = [
  ["strength_focus", STRENGTH],
  ["endurance_focus", ENDURANCE],
  ["balanced", BALANCED],
];

/** Every template × days 1–7, plus the special athletes. */
function matrix(): { name: string; spec: AthleteSpec; p: TrainingPlan }[] {
  const out: { name: string; spec: AthleteSpec; p: TrainingPlan }[] = [];
  for (const [t, spec] of TEMPLATE_ATHLETES) {
    for (let days = 1; days <= 7; days++) {
      const s = withAnswers(spec, { daysAvailable: days });
      out.push({ name: `${t}/${days}`, spec: s, p: plan(s) });
    }
  }
  for (const [name, spec] of [["reference", REFERENCE_ATHLETE], ["beginner", BEGINNER], ["lb", LB_LIFTER]] as const) {
    out.push({ name, spec, p: plan(spec) });
  }
  return out;
}
const ALL = matrix();

describe("reference athlete (100 / 140 / 180 kg, 5K 22:30, 36–50 km, 6 days, bench priority)", () => {
  const p = plan(REFERENCE_ATHLETE);

  it("uses STRENGTH FOCUS from the diagnosis' best fit, in the recommended day order", () => {
    assert.equal(p.template.id, "strength_focus");
    assert.equal(p.template.scenarioId, "strength_push");
    assert.deepEqual(p.schedule.order, ["H", "E", "T", "H", "-", "L", "LR"]);
  });

  it("produces the exact lift numbers", () => {
    assert.deepEqual(weights(p, "bench", "priority").slice(0, 7), [77.5, 77.5, 80, 80, 82.5, 82.5, 85]);
    assert.deepEqual(weights(p, "squat", "main").slice(0, 7), [110, 110, 112.5, 112.5, 115, 115, 117.5]);
    assert.deepEqual(weights(p, "deadlift", "main").slice(0, 7), [140, 140, 142.5, 142.5, 145, 145, 147.5]);
    // Week 8 is the test week.
    assert.equal(p.weeks[7].days[0].lift?.slot, "test");
    assert.deepEqual(weights(p, "bench", "test", "test")[7], 77.5);
  });

  it("produces the exact running numbers", () => {
    assert.deepEqual(minutesOf(p, "easy"), [45, 45, 50, 50, 50, 50, 50]);
    assert.deepEqual(minutesOf(p, "long"), [55, 55, 60, 60, 65, 65, 65]);
    assert.deepEqual(minutesOf(p, "tempo"), [40, 40, 40, 40, 45, 45, 45]);
    assert.equal(p.weeks[0].totals.runDistance?.km, 24);
    assert.equal(p.paces?.easy.display.km, "5:45–6:10 /km");
    assert.equal(p.paces?.tempo.display.km, "4:45–4:55 /km");
  });

  it("retests with a 5K time trial in the tempo slot of week 8", () => {
    assert.deepEqual(p.flags.runTest, { kind: "time_trial", distanceLabel: "5K" });
    assert.equal(p.weeks[7].days[2].run?.kind, "time_trial");
    assert.equal(p.weeks[7].days[2].title, "5K test");
  });
});

describe("weights", () => {
  it("gives a lb athlete 5 lb steps and a 45 lb bar", () => {
    const p = plan(LB_LIFTER);
    assert.equal(p.units.weightDefault, "lb");
    assert.deepEqual([p.units.step.lb, p.units.bar.lb], [5, 45]);
    // 0.78 × 315 = 245.7 → 245 lb, then +1, +2, +3 steps.
    assert.deepEqual(weights(p, "squat", "priority").slice(0, 7), [245, 245, 250, 250, 255, 255, 260]);
    for (const w of p.warmUps) for (const b of w.byWeight.lb) assert.deepEqual(b.sets[0], { weight: 45, reps: 10 });
  });

  it("keeps every weight, in both units, a whole multiple of that unit's step and never below its bar", () => {
    for (const { name, p } of ALL) {
      for (const u of ["kg", "lb"] as const) {
        const { step, bar } = WEIGHT_UNITS[u];
        for (const w of p.weeks) for (const d of w.days) for (const s of d.lift?.sets ?? []) {
          if (s.weight === null) continue;
          assert.equal(Math.round((s.weight[u] / step) * 1e6) % 1e6, 0, `${name} ${s.weight[u]} ${u}`);
          assert.ok(s.weight[u] >= bar, name);
        }
      }
    }
  });

  it("floors a very light lift at the bar", () => {
    assert.equal(weekOneWeight(20, "kg"), 20);
    assert.equal(weekOneWeight(45, "lb"), 45);
  });

  it("tests in week 8 at the week-1 weight, with light sets at 90%, in each unit", () => {
    for (const { name, p } of ALL) {
      const test = p.weeks[7].days.find((d) => d.lift?.slot === "test");
      assert.ok(test, name);
      for (const u of ["kg", "lb"] as const) {
        for (const s of test.lift!.sets) {
          if (s.weight === null) continue;
          // Every lift is trained at working weight in week 1, and that is the week-1 weight.
          const w1 = p.weeks[0].days.flatMap((d) => d.lift?.sets ?? []).find((x) => x.lift === s.lift && x.load === "working")!.weight![u];
          assert.equal(s.weight[u], s.load === "test" ? w1 : testLightWeight(w1, u), `${name} ${s.lift} ${u}`);
        }
      }
      // In the athlete's own unit, the week-1 weight is 78% of the lift as entered.
      const own = p.units.weightDefault;
      for (const s of test.lift!.sets) {
        if (s.weight === null || s.load !== "test") continue;
        assert.equal(s.weight[own], weekOneWeight(p.goal.lifts.find((l) => l.lift === s.lift)!.current[own], own), name);
      }
    }
  });

  it("puts light-day weights two steps under the working weight", () => {
    const p = plan(REFERENCE_ATHLETE);
    assert.deepEqual(weights(p, "squat", "light", "light").slice(0, 7), [105, 105, 107.5, 107.5, 110, 110, 112.5]);
  });

  it("holds ENDURANCE maintenance lifts in weeks 1–4 and adds one step from week 5", () => {
    const p = plan(withAnswers(ENDURANCE, { daysAvailable: 6 }));
    assert.equal(p.template.id, "endurance_focus");
    assert.deepEqual(weights(p, "squat", "maintenance").slice(0, 7), [110, 110, 110, 110, 112.5, 112.5, 112.5]);
  });

  it("builds warm-ups from the empty bar, rising, below the working weight", () => {
    for (const { name, p } of ALL) {
      for (const u of ["kg", "lb"] as const) for (const w of p.warmUps) for (const b of w.byWeight[u]) {
        let last = 0;
        for (const s of b.sets) {
          assert.ok(s.weight > last && s.weight < b.weight && s.weight >= p.units.bar[u], `${name} ${w.lift} ${b.weight} ${u}`);
          last = s.weight;
        }
        if (b.weight > p.units.bar[u]) assert.equal(b.sets[0].weight, p.units.bar[u]);
      }
    }
  });

  it("allows at most two heavy deadlift sessions a week for a deadlift priority", () => {
    const p = plan(withAnswers(STRENGTH, { priorityLift: "deadlift", daysAvailable: 6 }));
    for (const w of p.weeks.slice(0, 7)) {
      const heavy = w.days.filter((d) => d.lift?.sets.some((s) => s.lift === "deadlift" && s.load === "working"));
      assert.ok(heavy.length <= 2, `week ${w.week}`);
      assert.equal(w.days.find((d) => d.lift)?.lift?.sets[0].lift, "deadlift");
    }
  });

  it("rotates the first lift for overall strength", () => {
    const three = plan(withAnswers(STRENGTH, { priorityLift: "overall", daysAvailable: 6 }));
    const firsts = three.weeks[0].days.filter((d) => d.lift).map((d) => d.lift!.sets[0].lift);
    assert.deepEqual(new Set(firsts), new Set(["bench", "squat", "deadlift"]));
    const two = plan(withAnswers(STRENGTH, { priorityLift: "overall", daysAvailable: 4 }));
    const opening = two.weeks.slice(0, 2).flatMap((w) => w.days.filter((d) => d.lift).map((d) => d.lift!.sets[0].lift));
    assert.deepEqual(opening, ["bench", "squat", "deadlift", "bench"]);
  });
});

describe("running", () => {
  it("provides every pace and distance in km and in mi, opening on the calculator's unit", () => {
    const kg = plan(REFERENCE_ATHLETE);
    const lb = plan(LB_LIFTER);
    assert.equal(kg.units.runDefault, "km");
    assert.equal(lb.units.runDefault, "mi");
    assert.equal(kg.paces?.easy.display.mi, "9:15–9:55 /mi");
    assert.equal(kg.paces?.tempo.display.mi, "7:40–7:55 /mi");
    for (const w of kg.weeks) for (const d of w.days) {
      if (d.run?.distance) {
        assert.equal((d.run.distance.mi * 2) % 1, 0);
        assert.equal((d.run.distance.km * 2) % 1, 0);
        const km = d.items.map((it) => K(kg, it.spec)).join(" ");
        const mi = d.items.map((it) => M(kg, it.spec)).join(" ");
        assert.match(km, /km/);
        assert.match(mi, /mi/);
        assert.doesNotMatch(mi, /\/km|≈[\d.]+ km/);
      }
    }
  });

  it("never raises weekly running time or displayed distance by more than 10% a week, or 20% over week 1", () => {
    for (const { name, p } of ALL) {
      const w = p.weeks.slice(0, 7).map((x) => x.totals);
      for (let i = 1; i < 7; i++) {
        assert.ok(w[i].runMinutes <= w[i - 1].runMinutes * 1.1 + 1e-9, `${name} minutes week ${i + 1}`);
        assert.ok(w[i].runMinutes <= w[0].runMinutes * 1.2 + 1e-9, `${name} total minutes week ${i + 1}`);
        for (const u of ["km", "mi"] as const) {
          const now = w[i].runDistance?.[u];
          const before = w[i - 1].runDistance?.[u];
          if (now === undefined || before === undefined) continue;
          assert.ok(now <= before * 1.1 + 1e-9, `${name} ${u} week ${i + 1}`);
          assert.ok(now <= w[0].runDistance![u] * 1.2 + 1e-9, `${name} total ${u} week ${i + 1}`);
        }
      }
    }
  });

  it("floors weekly running at 10 km for every template", () => {
    const none = plan(withAnswers(STRENGTH, { weeklyRunVolume: "none" }));
    const u10 = plan(withAnswers(STRENGTH, { weeklyRunVolume: "u10" }));
    assert.equal(none.weeks[0].totals.runMinutes, u10.weeks[0].totals.runMinutes);
    const endNone = plan(withAnswers(ENDURANCE, { weeklyRunVolume: "none", daysAvailable: 6 }));
    assert.ok(endNone.weeks[0].totals.runMinutes > 0);
  });

  it("caps the long run at 120 minutes and at the athlete's own limits", () => {
    for (const { name, spec, p } of ALL) {
      const limits = planLimits(athleteInput(spec).snapshot.answers);
      for (const w of p.weeks) for (const d of w.days) {
        if (d.run?.kind === "long" || d.run?.kind === "long_tempo_finish") {
          assert.ok(d.run.minutes <= Math.min(120, limits.maxLongRunMinutes), name);
        }
      }
    }
  });

  it("uses the athlete's own distance for 5K and 10K time trials, and a plain 5K for longer benchmarks", () => {
    const tenK = plan(withAnswers({ ...ENDURANCE, run: { distance: "10k", time: "48:00" } }, { daysAvailable: 6 }));
    assert.deepEqual(tenK.flags.runTest, { kind: "time_trial", distanceLabel: "10K" });
    const half = plan(withAnswers({ ...ENDURANCE, run: { distance: "half", time: "1:45:00" } }, { daysAvailable: 6 }));
    assert.deepEqual(half.flags.runTest, { kind: "time_trial", distanceLabel: "5K" });
    assert.equal(half.paces?.test, null);
    const tt = half.weeks[7].days.find((d) => d.run?.kind === "time_trial")!;
    assert.ok(tt.howTo.some((h) => K(half, h).includes("not a half marathon") && K(half, h).includes("Record it as a 5K time")));
  });
});

describe("schedule", () => {
  it("never plans more sessions than the days available or than planLimits allows, and keeps a rest day", () => {
    for (const { name, spec, p } of ALL) {
      const answers = athleteInput(spec).snapshot.answers;
      const limits = planLimits(answers);
      for (const w of p.weeks) {
        assert.equal(w.days.length, 7);
        const n = sessions(w.days).length;
        assert.ok(n <= answers.daysAvailable && n <= limits.maxSessions && n <= 6, `${name} week ${w.week}`);
        const runs = w.days.filter((d) => d.run).length;
        assert.ok(runs <= limits.maxRunSessions, `${name} runs`);
      }
    }
  });

  it("never puts a heavy-legs lift the day before a long or quality run", () => {
    const demanding: RunKind[] = ["tempo", "intervals", "long", "long_tempo_finish", "time_trial"];
    for (const { name, p } of ALL) {
      for (const w of p.weeks) {
        w.days.forEach((d, i) => {
          if (d.lift?.legs !== "heavy") return;
          const next = w.days[(i + 1) % 7];
          assert.ok(!next.run || !demanding.includes(next.run.kind), `${name} week ${w.week} ${d.day}`);
        });
      }
    }
  });

  it("matches the day-order table for every template × 3–7 days", () => {
    const expected: Record<TemplateId, Record<number, [number, number]>> = {
      strength_focus: { 7: [3, 3], 6: [3, 3], 5: [3, 2], 4: [2, 2], 3: [2, 1] },
      endurance_focus: { 7: [2, 4], 6: [2, 4], 5: [2, 3], 4: [2, 2], 3: [1, 2] },
      // This athlete's endurance trails, so five days is two lifts and three runs.
      balanced: { 7: [3, 3], 6: [3, 3], 5: [2, 3], 4: [2, 2], 3: [2, 1] },
    };
    for (const [t, spec] of TEMPLATE_ATHLETES) {
      for (let days = 3; days <= 7; days++) {
        const p = plan(withAnswers(spec, { daysAvailable: days }));
        assert.equal(p.template.id, t);
        assert.deepEqual([p.schedule.liftSessions, p.schedule.runSessions], expected[t][days], `${t}/${days}`);
        for (const w of p.weeks) for (const d of w.days) {
          if (d.durationMinutes !== null) assert.equal(d.durationMinutes % 5, 0, `${t}/${days}`);
          assert.ok(d.items.length > 0 || d.kind === "rest");
          assert.match(d.line.km, /\w/, `${t}/${days} week ${w.week} ${d.day} has an empty line`);
        }
        assert.equal(p.weeks.length, 8);
        assert.equal(p.atAGlance.columns.length, 8);
        for (const r of p.atAGlance.rows) assert.equal(r.cells.length, 8);
      }
    }
  });

  it("keeps every session within the athlete's session length", () => {
    for (const { name, spec, p } of ALL) {
      const limits = planLimits(athleteInput(spec).snapshot.answers);
      for (const w of p.weeks) for (const d of w.days) {
        if (d.durationMinutes === null) continue;
        const cap = d.run?.kind === "long" || d.run?.kind === "long_tempo_finish" ? limits.maxLongRunMinutes : limits.maxMinutes;
        assert.ok(d.durationMinutes <= cap, `${name} week ${w.week} ${d.day} ${d.durationMinutes} > ${cap}`);
      }
    }
  });

  it("follows the trailing side for BALANCED with five days", () => {
    const trailing = plan(withAnswers(BALANCED, { daysAvailable: 5 }));
    assert.equal(trailing.template.id, "balanced");
    assert.deepEqual(trailing.schedule.order, ["H", "E", "T", "H", "-", "-", "LR"]);
    const even = plan(withAnswers({ ...BALANCED, run: { distance: "5k", time: "25:00" } }, { daysAvailable: 5 }));
    assert.equal(even.template.id, "balanced");
    assert.deepEqual(even.schedule.order, ["H", "-", "T", "H", "-", "L", "LR"]);
  });

  it("gives a one-day athlete one combined session, flagged", () => {
    for (const [, spec] of TEMPLATE_ATHLETES) {
      const p = plan(withAnswers(spec, { daysAvailable: 1 }));
      assert.equal(p.flags.minimumDaysNote, true);
      for (const w of p.weeks) {
        assert.equal(sessions(w.days).length, 1);
        const d = w.days[0];
        assert.equal(d.kind, "combined");
        assert.ok(d.lift && d.run);
      }
      assert.deepEqual(p.flags.runTest, { kind: "effort_check" });
    }
  });

  it("gives a two-day athlete a full-body lift and a long run with tempo finish, flagged", () => {
    const p = plan(withAnswers(STRENGTH, { daysAvailable: 2 }));
    assert.equal(p.flags.minimumDaysNote, true);
    assert.deepEqual(p.schedule.order, ["F", "-", "-", "LT", "-", "-", "-"]);
    assert.equal(p.weeks[0].days[3].run?.kind, "long_tempo_finish");
  });
});

describe("plan limits (D1)", () => {
  it("gives an injured beginner no hard running, run/walk, an effort check and a rep check", () => {
    const p = plan(BEGINNER);
    assert.equal(p.flags.hardRunsAllowed, false);
    assert.equal(p.flags.runWalk, true);
    assert.deepEqual(p.flags.runTest, { kind: "effort_check" });
    assert.equal(p.flags.liftTest, "rep_check");
    for (const w of p.weeks) for (const d of w.days) assert.notEqual(d.run?.hard, true);
    assert.ok(p.weeks[0].days.some((d) => d.howTo.some((h) => K(p, h).startsWith("Effort-check baseline"))));
    assert.ok(p.weeks[7].days[0].howTo.some((h) => K(p, h).includes("stop 2–3 reps short of failure")));
  });

  it("turns tempo into easy running with strides when hard runs are not allowed", () => {
    // Consistent, but under 10 km a week: no hard runs, and continuous running (not run/walk).
    const p = plan(withAnswers(STRENGTH, { weeklyRunVolume: "u10" }));
    assert.equal(p.flags.hardRunsAllowed, false);
    assert.equal(p.flags.runWalk, false);
    assert.ok(p.weeks[0].days.some((d) => d.run?.kind === "easy_strides"));
  });

  it("drops intervals when only one hard session is allowed", () => {
    const p = plan(withAnswers(ENDURANCE, { daysAvailable: 6, stress: "high", strengthSessions: 3, enduranceSessions: 5 }));
    assert.equal(planLimits(athleteInput(withAnswers(ENDURANCE, { stress: "high" })).snapshot.answers).maxHardSessions, 1);
    for (const w of p.weeks) assert.ok(w.days.filter((d) => d.run?.hard).length <= 1, `week ${w.week}`);
  });

  it("drops runs over maxRunSessions, easy first", () => {
    const p = plan(withAnswers(STRENGTH, { enduranceSessions: 0, strengthSessions: 6 }));
    assert.equal(p.schedule.runSessions, 2);
    assert.deepEqual(p.schedule.order, ["H", "-", "T", "H", "-", "L", "LR"]);
  });
});

describe("template and goal", () => {
  it("maps the best fit to a template", () => {
    assert.equal(plan(STRENGTH).template.id, "strength_focus");
    assert.equal(plan(withAnswers(ENDURANCE, { daysAvailable: 6 })).template.id, "endurance_focus");
    assert.equal(plan(BALANCED).template.id, "balanced");
  });

  it("falls back to ENDURANCE FOCUS when there is no best fit", () => {
    // A runner with no lifts whose run already earns the maximum endurance index.
    const input = athleteInput({ unit: "kg", bodyweight: 60, run: { distance: "5k", time: "14:30" }, answers: { primaryGoal: "endurance" } });
    assert.equal(input.diagnosis.bestFit, null);
    const p = buildTrainingPlan(input);
    assert.equal(p.template.id, "endurance_focus");
    assert.equal(p.flags.templateFallback, true);
    assert.deepEqual(p.flags.missingLifts, ["bench", "squat", "deadlift"]);
  });

  it("uses the athlete's own lift target, otherwise the diagnosis' targets", () => {
    const own = plan(withAnswers(REFERENCE_ATHLETE, { targetLiftValue: 105 }));
    // 105 kg typed, within the plan's 107.5; in lb it is 231.49 exactly, so 230 to the nearest 5 lb. 100 kg is 220.5 lb to the half pound.
    assert.deepEqual(own.goal.lifts[0], {
      lift: "bench",
      label: "Bench",
      current: { kg: 100, lb: 220.5 },
      target: { kg: 105, lb: 230 },
      targetRaw: { kg: 105, lb: 231.49 },
      source: "athlete",
      ownTarget: null,
    });
    const input = athleteInput(REFERENCE_ATHLETE);
    const p = buildTrainingPlan(input);
    const projected = input.scenarios.find((s) => s.id === input.diagnosis.bestFit!.id)!.projected!;
    for (const l of p.goal.lifts) {
      assert.equal(l.targetRaw?.kg, input.diagnosis.bestFit!.targets.lifts.find((t) => t.lift === l.lift)!.target);
      // The other unit comes from the scenario's projected kilograms, not the rounded kg target.
      const kg = projected.inputs[`${l.lift}Kg`]!;
      assert.equal(l.targetRaw?.lb, Number((kg * 2.2046226218).toFixed(2)));
    }
  });

  it("keeps a target for another distance beside the goal, never as the goal", () => {
    const p = plan(withAnswers(ENDURANCE, { targetEvent: "10k", targetTime: "45:00" }));
    assert.equal(p.goal.run?.target?.source, "scenario");
    assert.deepEqual(p.goal.run?.ownTarget, { label: "10K", time: "45:00" });
  });

  it("prescribes missing lifts by feel and runs by effort when nothing was entered", () => {
    const p = plan({ unit: "kg", bodyweight: 80, bench: 80, answers: { primaryGoal: "strength", priorityLift: "bench" } });
    assert.deepEqual(p.flags.missingLifts, ["squat", "deadlift"]);
    assert.equal(p.flags.noRun, true);
    assert.equal(p.paces, null);
    assert.deepEqual(p.flags.runTest, { kind: "effort_check" });
    for (const w of p.weeks) for (const d of w.days) {
      assert.equal(d.run?.distance ?? null, null);
      for (const s of d.lift?.sets ?? []) if (s.lift !== "bench") assert.equal(s.weight, null);
    }
  });
});

describe("determinism", () => {
  it("gives the same plan for the same input, and survives JSON", () => {
    for (const { spec, p } of ALL.slice(0, 6)) {
      assert.deepEqual(plan(spec), p);
      assert.deepEqual(JSON.parse(JSON.stringify(p)), p);
    }
  });

  it("uses no clock and no randomness", () => {
    const dir = new URL("../lib/blueprint/", import.meta.url);
    for (const file of readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (!file.isFile()) continue;
      const src = readFileSync(`${file.parentPath}/${file.name}`, "utf8");
      assert.doesNotMatch(src, /\bDate\b|Math\.random|performance\.now|crypto/, file.name);
    }
  });
});

// ---- Fixes before Phase B --------------------------------------------------------

describe("lift coverage (fix 1)", () => {
  it("trains every lift in the table or the week-8 test at working weight every week, and shows only prescribed weights", () => {
    for (const { name, p } of ALL) {
      const testLifts = new Set(
        p.weeks[7].days.flatMap((d) => d.lift?.sets.filter((s) => s.load === "test").map((s) => s.lift) ?? []),
      );
      const rows = p.atAGlance.rows.filter((r) => r.kind === "lift");
      const lifts = new Set<string>([...testLifts, ...rows.map((r) => r.key)]);
      for (const w of p.weeks.slice(0, 7)) {
        const sets = w.days.flatMap((d) => d.lift?.sets ?? []);
        for (const lift of lifts) {
          assert.ok(sets.some((s) => s.lift === lift && s.load === "working"), `${name}: ${lift} has no working set in week ${w.week}`);
        }
        for (const r of rows) {
          const cell = K(p, r.cells[w.week - 1]);
          const weight = Number(cell.split(" ")[0]);
          if (Number.isNaN(weight)) continue;
          assert.ok(
            sets.some((s) => s.lift === r.key && s.load === "working" && s.weight?.[p.units.weightDefault] === weight),
            `${name}: ${r.key} week ${w.week} shows ${cell} but no session prescribes it`,
          );
        }
      }
    }
  });

  it("gives BALANCED and STRENGTH with two lift days an A and a B session", () => {
    for (const spec of [withAnswers(BALANCED, { daysAvailable: 5 }), withAnswers(BALANCED, { daysAvailable: 4 }), withAnswers(STRENGTH, { daysAvailable: 4 })]) {
      const p = plan(spec);
      assert.equal(p.schedule.liftSessions, 2);
      assert.deepEqual(p.weeks[0].days.filter((d) => d.lift).map((d) => d.lift!.slot), ["A", "B"]);
    }
  });
});

describe("lift session length (fix 2)", () => {
  it("is 5 min warm-up + 5 min per lift + 4 min per working set + 2.5 min per light set, to the nearest 5", () => {
    assert.equal(plan(REFERENCE_ATHLETE).weeks[0].days[0].durationMinutes, 45);
    for (const { p } of ALL) {
      for (const w of p.weeks) for (const d of w.days) {
        if (d.kind !== "lift") continue;
        const sets = d.lift!.sets;
        const raw =
          5 +
          5 * new Set(sets.map((s) => s.lift)).size +
          sets.reduce((a, s) => a + s.sets * (s.load === "light" || s.load === "test_light" ? 2.5 : 4), 0);
        assert.equal(d.durationMinutes, Math.max(10, Math.round(raw / 5) * 5));
      }
    }
  });
});

describe("session text (fixes 3 and 4)", () => {
  it("writes each line as a purpose, with no weights, sets, reps or minutes", () => {
    for (const { name, p } of ALL) {
      for (const w of p.weeks) for (const d of w.days) {
        for (const text of [d.line.km, d.line.mi]) {
          assert.doesNotMatch(text, /\d\s*(kg|lb|min|×)/, `${name} week ${w.week} ${d.day}: ${text}`);
          assert.match(text, /[a-z]/);
        }
      }
    }
    const ref = plan(REFERENCE_ATHLETE);
    assert.equal(ref.weeks[0].days[0].line.km, "Your main bench day. Bench comes first while you're fresh.");
    assert.equal(ref.weeks[0].days[5].line.km, "Bench again, with lighter legs so you're fresh for Sunday's long run.");
    assert.equal(ref.weeks[0].days[1].line.km, "Slow enough to talk in full sentences.");
    assert.equal(ref.weeks[0].days[2].line.km, "Your one hard run of the week. This keeps your speed.");
    assert.equal(ref.weeks[0].days[6].line.km, "Your longest run, all at easy pace.");
    assert.equal(ref.weeks[7].days[0].line.km, "Retest day: see how many reps you get at your week 1 weights.");
  });

  it("keeps how-to steps short and session-specific, with general advice in guidance", () => {
    for (const { name, p } of ALL) {
      let reminders = 0;
      for (const w of p.weeks) for (const d of w.days) {
        assert.ok(d.howTo.length <= 6, `${name} week ${w.week} ${d.day} has ${d.howTo.length} steps`);
        for (const h of d.howTo) {
          assert.doesNotMatch(K(p, h), /Paces are a guide|Warm up for 5 minutes|Rest 2–3 minutes|Sets of 5:|5–8 reps:/, name);
          if (K(p, h).startsWith("Reminder:")) {
            reminders++;
            assert.equal(w.week, 1, name);
          }
        }
      }
      assert.ok(reminders <= 2, name);
      const ranges = p.weeks.some((w) => w.days.some((d) => d.lift?.sets.some((s) => s.reps.includes("–"))));
      assert.equal(p.guidance.lifting.some((g) => g.includes("add a rep a week; when you hit the top of the range on every set, the planned weight goes up")), ranges, name);
      if (p.template.id === "endurance_focus") assert.equal(ranges, false, name);
      assert.ok(p.guidance.lifting.some((g) => g.startsWith("Reps in reserve")));
      assert.match(p.guidance.paces, p.paces ? /Paces are a guide/ : /Run by effort/);
    }
  });

  it("asks for an extra rep in week 2 only when a set has a rep range", () => {
    for (const { name, p } of ALL) {
      const ranges = p.weeks[1].days.some((d) => d.lift?.sets.some((s) => s.reps.includes("–")));
      assert.equal(/extra rep|more reps/.test(p.weeks[1].note), ranges, name);
    }
  });

  it("never mentions paces to an athlete whose plan shows none", () => {
    const withoutPaces = ALL.filter(({ p }) => !p.paces?.used.length);
    assert.ok(withoutPaces.length > 0);
    for (const { name, p } of withoutPaces) {
      for (const w of p.weeks) assert.doesNotMatch(`${w.note} ${w.phase.focus}`, /your paces|and paces/, `${name} week ${w.week}`);
    }
  });
});

describe("goal targets (fix 5)", () => {
  it("rounds every displayed lift target to each unit's step", () => {
    for (const { name, p } of ALL) {
      for (const l of p.goal.lifts) {
        if (l.target === null) continue;
        for (const u of ["kg", "lb"] as const) {
          const step = p.units.step[u];
          assert.equal(Math.round((l.target[u] / step) * 1e6) % 1e6, 0, `${name} ${l.lift} ${l.target[u]} ${u}`);
          assert.ok(Math.abs(l.target[u] - l.targetRaw![u]) <= step / 2 + 1e-9);
        }
      }
    }
    const lb = plan(LB_LIFTER);
    assert.deepEqual(lb.goal.lifts.map((l) => l.target?.lb), [230, 340, 415]);
  });
});

const RUNNER: AthleteSpec = {
  unit: "kg",
  bodyweight: 70,
  bench: 60,
  squat: 90,
  deadlift: 110,
  run: { distance: "10k", time: "48:00" },
  answers: {
    primaryGoal: "endurance", targetEvent: "10k", daysAvailable: 6, weeklyRunVolume: "50p",
    strengthSessions: 2, enduranceSessions: 5, background: "running",
  },
};

describe("running caps (fix 6)", () => {
  const easyKinds: RunKind[] = ["easy", "easy_strides"];
  it("keeps every easy run at least 10 minutes shorter than that week's long run", () => {
    for (const { name, p } of [...ALL, { name: "runner", p: plan(RUNNER) }]) {
      for (const w of p.weeks) {
        const long = w.days.find((d) => d.run && (d.run.kind === "long" || d.run.kind === "long_tempo_finish"))?.run
          ?? w.days.find((d) => d.title === "Long run/walk")?.run;
        if (!long) continue;
        for (const d of w.days) {
          const r = d.run;
          if (!r || d.kind === "combined") continue;
          if (easyKinds.includes(r.kind) || (r.kind === "run_walk" && d.title === "Run/walk")) {
            assert.ok(r.minutes <= long.minutes - 10, `${name} week ${w.week} ${d.day}: ${r.minutes} vs long ${long.minutes}`);
          }
        }
      }
    }
  });

  it("runs less than the target, flagged, when caps stop it fitting", () => {
    const p = plan(RUNNER);
    assert.equal(p.flags.volumeCapped, true);
    for (const w of p.weeks.slice(0, 7)) {
      assert.ok(w.days.filter((d) => d.run?.kind === "easy").every((d) => d.run!.minutes <= 80));
      assert.equal(w.totals.longRunMinutes, 90);
    }
    // The long run is capped, so the build comes from the quality sessions.
    assert.ok(p.weeks[6].totals.runMinutes > p.weeks[0].totals.runMinutes);
    assert.equal(plan(REFERENCE_ATHLETE).flags.volumeCapped, false);
  });
});

describe("at a glance and paces used (fixes 7 and 8)", () => {
  it("names the session when a slot changes kind", () => {
    const p = plan(RUNNER);
    const tempo = p.atAGlance.rows.find((r) => r.label === "Tempo run")!;
    assert.equal(K(p, tempo.sub), "Friday · main set");
    assert.equal(K(p, tempo.cells[0]), "2×8");
    assert.match(K(p, tempo.cells[7]), /^Easy \d+$/);
    const intervals = p.atAGlance.rows.find((r) => r.label === "Intervals")!;
    assert.equal(K(p, intervals.cells[7]), "10K test");
  });

  it("lists only the paces this athlete's sessions use", () => {
    assert.deepEqual(plan(REFERENCE_ATHLETE).paces?.used, ["easy", "tempo", "test"]);
    assert.deepEqual(plan(RUNNER).paces?.used, ["easy", "tempo", "interval", "test"]);
    assert.deepEqual(plan(BEGINNER).paces?.used, []);
    const half = plan(withAnswers({ ...ENDURANCE, run: { distance: "half", time: "1:45:00" } }, { daysAvailable: 6 }));
    assert.ok(!half.paces!.used.includes("test"));
    for (const { p } of ALL) {
      if (!p.paces) continue;
      const zones = new Set(p.weeks.flatMap((w) => w.days.flatMap((d) => d.run?.zones ?? [])));
      assert.deepEqual(new Set(p.paces.used), zones);
    }
  });
});

describe("design wording (Phase B copy pass)", () => {
  const p = plan(REFERENCE_ATHLETE);
  const w1 = p.weeks[0].days;

  it("titles sessions by their lifts and runs", () => {
    assert.deepEqual(w1.map((d) => d.title), [
      "Bench + squat", "Easy run", "Tempo run", "Bench + deadlift", "Rest", "Bench + light legs", "Long run",
    ]);
    assert.equal(p.weeks[7].days[0].title, "Bench, squat + deadlift test");
    assert.equal(p.weeks[7].days[3].title, "Light bench + deadlift");
  });

  it("writes lift items as sets of reps at a weight", () => {
    assert.deepEqual(w1[0].items.map((i) => [i.name, K(p, i.spec)]), [
      ["Bench press", "4 sets of 5–8 reps at 77.5 kg"],
      ["Squat", "3 sets of 5 reps at 110 kg"],
    ]);
    assert.equal(K(p, p.weeks[7].days[0].items[0].spec), "1 set, max good reps at 77.5 kg, then 2 sets of 5 reps at 70 kg");
  });

  it("splits run items into time, pace and distance", () => {
    assert.deepEqual(w1[1].items.map((i) => [i.name, K(p, i.spec), M(p, i.spec)]), [
      ["Time", "45 min, no stopping", "45 min, no stopping"],
      ["Pace", "5:45–6:10 /km", "9:15–9:55 /mi"],
      ["Distance", "about 7.5 km", "about 4.5 mi"],
    ]);
    assert.deepEqual(w1[2].items.map((i) => i.name), ["Warm-up", "Main set", "Between", "Cool-down", "Distance"]);
    assert.deepEqual(p.weeks[7].days[2].items.map((i) => [i.name, K(p, i.spec)]), [
      ["Warm-up", "15 min easy + 3 relaxed strides"],
      ["Test", "5K at about 4:30 /km"],
      ["Cool-down", "10 min easy"],
      ["Target", "under 22:30"],
    ]);
  });

  it("names the phases and writes a note for every week from what changes", () => {
    assert.deepEqual([...new Set(p.weeks.map((w) => w.phase.name))], ["Find your footing", "Build", "Peak and test"]);
    assert.match(p.weeks[2].note, /^First step up: every lift goes up a little, your easy run grows to 50 minutes, your long run reaches 60 minutes and tempo efforts reach 9 minutes\.$/);
    assert.match(p.weeks[4].note, /lifts go up again.*long run reaches 65 minutes.*tempo efforts reach 10 minutes/);
    assert.match(p.weeks[1].note, /more reps on every bench set/);
    assert.equal(p.weeks[7].note, "A lighter week, then you test your lifts and your 5K.");
    for (const { p: q } of ALL) for (const w of q.weeks) assert.ok(w.note.length > 10);
  });

  it("gives the at-a-glance table short cells, a sub-label per row and a weekly running row", () => {
    const rows = p.atAGlance.rows;
    const bench = rows.find((r) => r.key === "bench")!;
    assert.deepEqual([bench.label, K(p, bench.sub)], ["Bench press", "4 × 5–8 · kg"]);
    assert.deepEqual(bench.cells.map((c) => K(p, c)), ["77.5", "77.5", "80", "80", "82.5", "82.5", "85", "Test"]);
    const easy = rows.find((r) => r.label === "Easy run")!;
    assert.equal(K(p, easy.sub), "Tuesday · min");
    assert.deepEqual(easy.cells.map((c) => K(p, c)), ["45", "45", "50", "50", "50", "50", "50", "35"]);
    const total = rows.find((r) => r.kind === "total")!;
    assert.deepEqual([K(p, total.sub), M(p, total.sub)], ["per week · km", "per week · mi"]);
    assert.deepEqual(total.cells.map((c) => K(p, c)), p.weeks.map((w) => String(w.totals.runDistance!.km)));
    assert.equal(K(p, total.cells[0]), "24");
  });
});

describe("weights in both units (one units control)", () => {
  const lbAthlete = buildTrainingPlan(athleteInput(SAMPLE_ATHLETES.b.spec));

  it("leaves the lb athlete's lb plan exactly as it was before kg was added", () => {
    // Fixture: sample b's whole plan as the engine built it before weights were stored in both units.
    const before = JSON.parse(readFileSync(new URL("./fixtures/blueprintPlanSampleB.lb.json", import.meta.url), "utf8"));
    assert.equal(lbAthlete.units.weightDefault, "lb");
    const now = JSON.parse(JSON.stringify(planInOneUnit(lbAthlete, "lb")));
    // Fields added since; this athlete typed no target and chose no injury.
    assert.equal(now.flags.injury, false);
    delete now.flags.injury;
    for (const g of [...now.goal.lifts, now.goal.run]) {
      assert.equal(g.ownTarget, null);
      delete g.ownTarget;
    }
    assert.deepEqual(now, before);
  });

  it("builds the kg version of the lb athlete natively, in 2.5 kg steps on a 20 kg bar", () => {
    // 315 lb = 142.88 kg; 78% = 111.45 → 112.5 kg. Not 245 lb converted (111.13 → 110 kg).
    assert.deepEqual(weights(lbAthlete, "squat", "priority", "working", "kg").slice(0, 7), [112.5, 112.5, 115, 115, 117.5, 117.5, 120]);
    assert.deepEqual(weights(lbAthlete, "squat", "priority", "working", "lb").slice(0, 7), [245, 245, 250, 250, 255, 255, 260]);
    assert.deepEqual([lbAthlete.units.step.kg, lbAthlete.units.bar.kg], [2.5, 20]);
    for (const w of lbAthlete.warmUps) for (const b of w.byWeight.kg) assert.deepEqual(b.sets[0], { weight: 20, reps: 10 });
    const sets = lbAthlete.weeks.flatMap((w) => w.days.flatMap((d) => d.lift?.sets ?? []));
    for (const s of sets) if (s.weight) assert.equal(Math.round((s.weight.kg / 2.5) * 1e6) % 1e6, 0, `${s.lift} ${s.weight.kg}`);
    const kgText = lbAthlete.weeks.flatMap((w) => w.days.flatMap((d) => [...d.items.map((i) => i.spec), ...d.howTo]))
      .map((t) => textIn(t, { weight: "kg", run: "mi" }))
      .join(" ");
    assert.match(kgText, /112\.5 kg/);
    assert.doesNotMatch(kgText, /\d lb\b/);
  });

  it("never changes sets, reps, days or runs when the weight unit changes", () => {
    // Sets, reps, days, durations and runs are stored once; only weights exist per unit. So the
    // only thing that can differ is text: kg and lb text must match once the weights are taken out.
    const strip = (t: string) => t.replace(/\d+(\.\d+)? (kg|lb)\b/g, "W").replace(/^(Light )?\d+(\.\d+)?$/, "$1W").replace(/ · (kg|lb)$/, " · U");
    const both = (t: PlanText, run: "km" | "mi") =>
      [strip(textIn(t, { weight: "kg", run })), strip(textIn(t, { weight: "lb", run }))] as const;
    for (const { name, p } of [...ALL, { name: "sample b", p: lbAthlete }]) {
      const texts = [
        ...p.weeks.flatMap((w) => w.days.flatMap((d) => [...d.items.map((i) => i.spec), ...d.howTo])),
        ...p.atAGlance.rows.flatMap((r) => [r.sub, ...r.cells]),
      ];
      for (const t of texts) {
        for (const run of ["km", "mi"] as const) {
          const [kg, lb] = both(t, run);
          assert.equal(kg, lb, `${name}: "${textIn(t, { weight: "kg", run })}" vs "${textIn(t, { weight: "lb", run })}"`);
        }
      }
      // Lift text is per weight unit; run text never is, and no text names both a weight and a distance.
      for (const t of texts) {
        if ("kg" in t) assert.doesNotMatch(`${t.kg} ${t.lb}`, /\b(km|mi)\b|\/km|\/mi/, name);
        else assert.doesNotMatch(`${t.km} ${t.mi}`, /\d (kg|lb)\b/, name);
      }
    }
  });
});
