// Dev-only: prints sample Blueprint training plans as Markdown. Not imported by
// the app. No network, no database: each athlete is scored against the test
// dataset in tests/helpers/trainingPlan.ts (simulated), then run through the
// real diagnosis and the plan engine.
//
//   node --import tsx scripts/printBlueprintSamples.ts > docs/blueprint-samples.md

import { buildTrainingPlan } from "../lib/blueprint/trainingPlan";
import type { PlanDay, TrainingPlan, UnitText } from "../lib/blueprint/types";
import { REFERENCE_ATHLETE, athleteInput, type AthleteSpec } from "../tests/helpers/trainingPlan";

const SAMPLES: { id: string; title: string; spec: AthleteSpec }[] = [
  {
    id: "a",
    title: "Reference athlete (kg, 5K 22:30, 36–50 km, 6 days, bench priority, strength goal)",
    spec: REFERENCE_ATHLETE,
  },
  {
    id: "b",
    title: "lb lifter (bench 225 / squat 315 / deadlift 405 lb, 5K 26:00, 10–20 km, 4 days, squat priority)",
    spec: {
      unit: "lb",
      bodyweight: 200,
      bench: 225,
      squat: 315,
      deadlift: 405,
      run: { distance: "5k", time: "26:00" },
      answers: {
        primaryGoal: "strength",
        priorityLift: "squat",
        daysAvailable: 4,
        weeklyRunVolume: "10_20",
        strengthSessions: 4,
        enduranceSessions: 2,
        background: "strength",
      },
    },
  },
  {
    id: "c",
    title: "Endurance runner (10K 48:00, lifts 60/90/110 kg, 50+ km, 6 days, endurance goal)",
    spec: {
      unit: "kg",
      bodyweight: 70,
      bench: 60,
      squat: 90,
      deadlift: 110,
      run: { distance: "10k", time: "48:00" },
      answers: {
        primaryGoal: "endurance",
        targetEvent: "10k",
        daysAvailable: 6,
        weeklyRunVolume: "50p",
        strengthSessions: 2,
        enduranceSessions: 5,
        background: "running",
      },
    },
  },
  {
    id: "d",
    title: "Balanced athlete (5 days, endurance trailing, 21–35 km)",
    spec: {
      unit: "kg",
      bodyweight: 80,
      bench: 90,
      squat: 120,
      deadlift: 150,
      run: { distance: "5k", time: "26:00" },
      answers: {
        primaryGoal: "balance",
        daysAvailable: 5,
        weeklyRunVolume: "21_35",
        strengthSessions: 2,
        enduranceSessions: 3,
        sessionDuration: "46_60",
      },
    },
  },
  {
    id: "e",
    title: "Beginner with an injury note, no running background, 3 days",
    spec: {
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
        programming: "no_plan",
        strengthSessions: 1,
        enduranceSessions: 0,
        weeklyRunVolume: "none",
        sessionDuration: "30_45",
        daysAvailable: 3,
        mainConstraint: "injury",
        injuryNote: "Left knee aches on stairs after long walks.",
      },
    },
  },
  {
    id: "f",
    title: "1-day athlete",
    spec: {
      unit: "kg",
      bodyweight: 82,
      bench: 85,
      squat: 110,
      deadlift: 140,
      run: { distance: "5k", time: "25:00" },
      answers: {
        primaryGoal: "raise_score",
        daysAvailable: 1,
        weeklyRunVolume: "10_20",
        strengthSessions: 1,
        enduranceSessions: 1,
        sessionDuration: "46_60",
      },
    },
  },
];

const both = (t: UnitText) => (t.km === t.mi ? t.km : `${t.km} — ${t.mi}`);

function day(d: PlanDay): string[] {
  if (d.kind === "rest") return [`- **${d.day} · Rest**`];
  const out = [`- **${d.day} · ${d.title}** (${d.durationMinutes} min) — _${both(d.line)}_`];
  for (const it of d.items) out.push(`  - ${it.name}: ${both(it.spec)}`);
  d.howTo.forEach((h, i) => out.push(`    ${i + 1}. ${both(h)}`));
  return out;
}

function render(id: string, title: string, plan: TrainingPlan): string {
  const lines: string[] = [];
  const f = plan.flags;
  lines.push(`## ${id}. ${title}`, "");
  lines.push(
    `- **Template:** ${plan.template.label} (scenario ${plan.template.scenarioId ?? "none"}, selected for ${plan.template.selectedFor ?? "—"}; priority lift ${plan.template.priorityLift ?? "—"})`,
  );
  lines.push(
    `- **Units:** ${plan.units.weight} (step ${plan.units.step}, bar ${plan.units.bar}); run units default ${plan.units.runDefault}, both km and mi provided`,
  );
  lines.push(
    `- **Schedule:** ${plan.schedule.daysAvailable} days available → ${plan.schedule.sessionsPerWeek} sessions (${plan.schedule.liftSessions} lift, ${plan.schedule.runSessions} run), ${plan.schedule.restDays} rest`,
  );
  lines.push(
    `- **Flags:** templateFallback ${f.templateFallback} · minimumDaysNote ${f.minimumDaysNote} · cappedByLimits ${f.cappedByLimits} · volumeCapped ${f.volumeCapped} · runWalk ${f.runWalk} · hardRunsAllowed ${f.hardRunsAllowed} · runTest ${f.runTest.kind === "time_trial" ? `time trial (${f.runTest.distanceLabel})` : "effort check"} · liftTest ${f.liftTest}${f.missingLifts.length ? ` · missing lifts ${f.missingLifts.join(", ")}` : ""}${f.noRun ? " · no run" : ""}`,
  );
  if (plan.paces) {
    const p = plan.paces;
    lines.push(
      `- **Paces** (from ${p.basis.distanceLabel} ${p.basis.time}; 5K equivalent ${p.basis.fiveKEquivalentSeconds} s): easy ${both(p.easy.display)} · tempo ${both(p.tempo.display)} · intervals ${both(p.interval.display)} · test ${p.test ? both(p.test.display) : "—"} · used: ${p.used.join(", ") || "none"}`,
    );
  }
  const goalLifts = plan.goal.lifts
    .map((l) => `${l.label} ${l.current} → ${l.target ?? "hold"}${l.source ? ` (${l.source})` : ""}`)
    .join(", ");
  const goalRun = plan.goal.run
    ? `${plan.goal.run.benchmark.label} ${plan.goal.run.benchmark.time} → ${plan.goal.run.target ? `${plan.goal.run.target.label} ${plan.goal.run.target.time} (${plan.goal.run.target.source})` : "hold"}`
    : "no run";
  lines.push(`- **Goal:** ${goalLifts || "no lifts"}; run: ${goalRun}`);
  lines.push(`- **Guidance — paces:** ${plan.guidance.paces}`);
  lines.push(`- **Guidance — lifting:** ${plan.guidance.lifting.join(" ")}`);
  lines.push(`- **Day order:** ${plan.schedule.order.map((c, i) => `${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][i]} ${c}`).join(" · ")}`, "");

  lines.push("### Weekly totals", "", "| Week | Phase | Lift min | Run min | Run distance | Long run | Total min |", "|---|---|---|---|---|---|---|");
  for (const w of plan.weeks) {
    const t = w.totals;
    lines.push(
      `| ${w.week} | ${w.phase.name} | ${t.liftMinutes} | ${t.runMinutes} | ${t.runDistance ? `${t.runDistance.display.km} / ${t.runDistance.display.mi}` : "—"} | ${t.longRunMinutes ?? "—"} | ${t.totalMinutes} |`,
    );
  }
  lines.push("", "### At a glance", "", `| | ${plan.atAGlance.columns.map((c) => c.replace("Week ", "W")).join(" | ")} |`, `|---|${plan.atAGlance.columns.map(() => "---").join("|")}|`);
  for (const r of plan.atAGlance.rows) lines.push(`| ${r.label} | ${r.cells.map(both).join(" | ")} |`);

  for (const wk of [1, 8]) {
    const w = plan.weeks[wk - 1];
    lines.push("", `### Week ${wk} — ${w.phase.name} (${w.phase.range})`, "", `_${w.phase.focus}_`, "");
    for (const d of w.days) lines.push(...day(d));
  }
  lines.push("");
  return lines.join("\n");
}

const header = [
  "# Blueprint plan engine — sample plans",
  "",
  "Generated by `scripts/printBlueprintSamples.ts` from `lib/blueprint` (Phase A: engine only).",
  "Athletes are fictional and scored against the simulated test dataset in `tests/helpers/trainingPlan.ts`.",
  "Where km and mi text differ, both are shown as `km — mi`.",
  "",
  "",
].join("\n");

process.stdout.write(header + SAMPLES.map((s) => render(s.id, s.title, buildTrainingPlan(athleteInput(s.spec)))).join("\n"));
