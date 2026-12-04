// Blueprint plan engine (lib/blueprint): the deterministic eight-week plan.
// Inputs are built the production way (buildSnapshot → computeScore →
// computeScenarios → diagnose) against a simulated test dataset.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";

import { planLimits } from "../lib/athleteReview/planLimits";
import type { AssessmentAnswers } from "../lib/athleteReview/types";
import { WEIGHT_UNITS, testLightWeight, weekOneWeight } from "../lib/blueprint/loads";
import { buildTrainingPlan } from "../lib/blueprint/trainingPlan";
import type { LiftId, PlanDay, RunKind, TemplateId, TrainingPlan } from "../lib/blueprint/types";
import { REFERENCE_ATHLETE, athleteInput, type AthleteSpec } from "./helpers/trainingPlan";

const plan = (spec: AthleteSpec) => buildTrainingPlan(athleteInput(spec));
const withAnswers = (spec: AthleteSpec, answers: Partial<AssessmentAnswers>): AthleteSpec => ({
  ...spec,
  answers: { ...spec.answers, ...answers },
});

/** The weight of `lift` in its first set with this role on the first day it appears, week by week. */
function weights(p: TrainingPlan, lift: LiftId, role: string, load = "working"): (number | null)[] {
  return p.weeks.map((w) => {
    for (const d of w.days) {
      const s = d.lift?.sets.find((x) => x.lift === lift && x.role === role && x.load === load);
      if (s) return s.weight;
    }
    return null;
  });
}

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
    injuryNote: "Knee aches on stairs.",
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
    assert.equal(p.weeks[7].days[2].title, "Time trial: 5K");
  });
});

describe("weights", () => {
  it("gives a lb athlete 5 lb steps and a 45 lb bar", () => {
    const p = plan(LB_LIFTER);
    assert.equal(p.units.weight, "lb");
    assert.deepEqual([p.units.step, p.units.bar], [5, 45]);
    // 0.78 × 315 = 245.7 → 245 lb, then +1, +2, +3 steps.
    assert.deepEqual(weights(p, "squat", "priority").slice(0, 7), [245, 245, 250, 250, 255, 255, 260]);
    for (const w of p.warmUps) for (const b of w.byWeight) assert.deepEqual(b.sets[0], { weight: 45, reps: 10 });
  });

  it("keeps every weight a whole multiple of the step and never below the bar", () => {
    for (const { name, p } of ALL) {
      const { step, bar } = WEIGHT_UNITS[p.units.weight];
      for (const w of p.weeks) for (const d of w.days) for (const s of d.lift?.sets ?? []) {
        if (s.weight === null) continue;
        assert.equal(Math.round((s.weight / step) * 1e6) % 1e6, 0, `${name} ${s.weight}`);
        assert.ok(s.weight >= bar, name);
      }
    }
  });

  it("floors a very light lift at the bar", () => {
    assert.equal(weekOneWeight(20, "kg"), 20);
    assert.equal(weekOneWeight(45, "lb"), 45);
  });

  it("tests in week 8 at the week-1 weight, with light sets at 90%", () => {
    for (const { name, p } of ALL) {
      const test = p.weeks[7].days.find((d) => d.lift?.slot === "test");
      assert.ok(test, name);
      for (const s of test.lift!.sets) {
        if (s.weight === null) continue;
        const w1 = weekOneWeight(p.goal.lifts.find((l) => l.lift === s.lift)!.current, p.units.weight);
        assert.equal(s.weight, s.load === "test" ? w1 : testLightWeight(w1, p.units.weight), name);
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
      for (const w of p.warmUps) for (const b of w.byWeight) {
        let last = 0;
        for (const s of b.sets) {
          assert.ok(s.weight > last && s.weight < b.weight && s.weight >= p.units.bar, `${name} ${w.lift} ${b.weight}`);
          last = s.weight;
        }
        if (b.weight > p.units.bar) assert.equal(b.sets[0].weight, p.units.bar);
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
        assert.match(d.line.km, /km/);
        assert.match(d.line.mi, /mi/);
        assert.doesNotMatch(d.line.mi, /\/km|≈[\d.]+ km/);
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
    assert.ok(tt.howTo.some((h) => h.km.includes("not a half marathon") && h.km.includes("Record it as a 5K time")));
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
    assert.deepEqual(trailing.schedule.order, ["H", "E", "-", "L", "T", "-", "LR"]);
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
    assert.ok(p.weeks[0].days.some((d) => d.howTo.some((h) => h.km.startsWith("Effort-check baseline"))));
    assert.ok(p.weeks[7].days[0].items.some((it) => it.spec.km.includes("stop 2–3 reps short of failure")));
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
    const own = plan(withAnswers(REFERENCE_ATHLETE, { targetLiftValue: 110 }));
    assert.deepEqual(own.goal.lifts[0], { lift: "bench", label: "Bench", current: 100, target: 110, source: "athlete" });
    const input = athleteInput(REFERENCE_ATHLETE);
    const p = buildTrainingPlan(input);
    for (const l of p.goal.lifts) {
      assert.equal(l.target, input.diagnosis.bestFit!.targets.lifts.find((t) => t.lift === l.lift)!.target);
    }
  });

  it("shows the athlete's own run target as theirs", () => {
    const p = plan(withAnswers(ENDURANCE, { targetEvent: "10k", targetTime: "45:00" }));
    assert.deepEqual(p.goal.run?.target, { label: "10K", time: "45:00", source: "athlete" });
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
    for (const file of readdirSync(dir)) {
      const src = readFileSync(new URL(file, dir), "utf8");
      assert.doesNotMatch(src, /\bDate\b|Math\.random|performance\.now|crypto/, file);
    }
  });
});
