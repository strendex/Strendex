// Performance Blueprint report: recommended-scenario selection, scenario
// number integrity, structured-plan validation against the athlete's limits,
// invalid model output, schema strict-mode compatibility, version handling and
// the rendered report. No OpenAI call is made: the report text is the
// hand-written fixture in tests/fixtures/blueprint.ts.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import ReportView from "../app/athlete-review/components/ReportView";
import { diagnose } from "../lib/athleteReview/diagnosis";
import { planLimits, SESSION_MINUTES_MAX } from "../lib/athleteReview/planLimits";
import {
  headlineTarget,
  isCurrentReport,
  recommendationReason,
  scoreScale,
} from "../lib/athleteReview/reportFormat";
import {
  CANONICAL_DISCLAIMER,
  REPORT_JSON_SCHEMA,
  REPORT_PROMPT_VERSION,
  validateReport,
} from "../lib/athleteReview/reportSchema";
import { computeScenarios } from "../lib/athleteReview/scenarios";
import type { AssessmentAnswers, AthleteReviewReport, PlanSession } from "../lib/athleteReview/types";
import { computeScore } from "../lib/scoring";
import {
  FIXTURE_ANSWERS,
  FIXTURE_ATHLETE,
  FIXTURE_DATASET,
  FIXTURE_INPUT,
  FIXTURE_REPORT,
  MINIMAL_REPORT,
  fixtureResponse,
} from "./fixtures/blueprint";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const render = (goal: AssessmentAnswers["primaryGoal"] = "raise_score", report?: AthleteReviewReport) =>
  renderToStaticMarkup(
    createElement(ReportView, {
      result: fixtureResponse({ answers: { ...FIXTURE_ANSWERS, primaryGoal: goal }, report }),
      onRetake: () => {},
    }),
  );

const OPEN = planLimits({ ...FIXTURE_ANSWERS, daysAvailable: 7, sessionDuration: "90p", mainConstraint: "unsure", strengthSessions: 0, enduranceSessions: 6, weeklyRunVolume: "36_50" });

function withSessions(sessions: PlanSession[]): AthleteReviewReport {
  return { ...FIXTURE_REPORT, weekPlan: { ...FIXTURE_REPORT.weekPlan, sessions } };
}
const S = (over: Partial<PlanSession> = {}): PlanSession => ({
  type: "strength",
  intensity: "moderate",
  title: "Strength",
  durationMinutes: 40,
  prescription: "Squat 3 × 5, stop with 2 reps in reserve.",
  purpose: "Holds strength.",
  ...over,
});

describe("recommended scenario selection", () => {
  const computed = computeScore(FIXTURE_INPUT, FIXTURE_DATASET);
  const pick = (primaryGoal: AssessmentAnswers["primaryGoal"]) =>
    computeScenarios({ input: FIXTURE_INPUT, dataset: FIXTURE_DATASET, current: computed, primaryGoal }).find((s) => s.isPrimary)!;

  it("follows the goal first, and records why", () => {
    assert.equal(pick("strength").id, "strength_push");
    assert.equal(pick("strength").selectedFor, "goal");
    assert.equal(pick("endurance").id, "endurance_push");
    assert.equal(pick("race_prep").selectedFor, "goal");
  });

  it("otherwise pushes a side that trails by 15+ points, or balances close sides", () => {
    // The fixture athlete's endurance trails strength by well over 15 points.
    assert.ok(computed.strengthPercentile - computed.endurancePercentile >= 15);
    assert.equal(pick("raise_score").id, "endurance_push");
    assert.equal(pick("raise_score").selectedFor, "lower_side");
  });

  it("marks exactly one scenario, and only it, with a reason", () => {
    const all = computeScenarios({ input: FIXTURE_INPUT, dataset: FIXTURE_DATASET, current: computed, primaryGoal: "balance" });
    assert.equal(all.filter((s) => s.isPrimary).length, 1);
    assert.equal(all.filter((s) => s.selectedFor !== undefined).length, 1);
  });

  it("says 'only option' when the intended scenario can't be modelled", () => {
    const noRun = { ...FIXTURE_INPUT, enduranceSeconds: null };
    const c = computeScore(noRun, FIXTURE_DATASET);
    const p = computeScenarios({ input: noRun, dataset: FIXTURE_DATASET, current: c, primaryGoal: "endurance" }).find((s) => s.isPrimary)!;
    assert.equal(p.id, "strength_push");
    assert.equal(p.selectedFor, "only_option");
  });

  it("explains each reason in plain words", () => {
    const d = fixtureResponse().diagnosis;
    assert.equal(recommendationReason(d), "Based on your performance profile: your endurance trails your strength by 15 or more percentile points.");
    const s = fixtureResponse({ answers: { ...FIXTURE_ANSWERS, primaryGoal: "strength" } }).diagnosis;
    assert.equal(recommendationReason(s), "Matches your goal: your main goal is strength-focused.");
  });
});

describe("scenario numbers are the engine's, unchanged", () => {
  it("every rendered scenario shows exactly its own modelled score and change", () => {
    const res = fixtureResponse();
    const page = text(render());
    for (const s of res.scenarios.filter((x) => x.projected)) {
      const sign = s.projected!.hqDelta > 0 ? "+" : s.projected!.hqDelta < 0 ? "−" : "";
      const gain = s.projected!.hqDelta === 0 ? "No change" : `${sign}${Math.abs(s.projected!.hqDelta)} pt`;
      assert.ok(page.includes(`Hybrid Score ${res.computed.hq} → to ${s.projected!.hq} ${gain}`), s.id);
    }
  });

  it("re-scoring the fixture reproduces its numbers", () => {
    const res = fixtureResponse();
    const again = computeScore(FIXTURE_INPUT, FIXTURE_DATASET);
    assert.equal(res.computed.hq, again.hq);
    assert.deepEqual(res.diagnosis, diagnose(again, res.scenarios, FIXTURE_ATHLETE));
  });

  it("the shared score axis contains every value and stays within 0–100", () => {
    for (const values of [[62, 67, 63, 66], [5, 6], [97, 100], [50]]) {
      const { min, max } = scoreScale(values);
      assert.ok(min >= 0 && max <= 100 && max - min >= 10, JSON.stringify({ values, min, max }));
      for (const v of values) assert.ok(v >= min && v <= max);
    }
  });

  it("the headline target is the scenario's own run target first, else its first lift target", () => {
    const d = fixtureResponse().diagnosis;
    assert.deepEqual(headlineTarget(d.bestFit!.targets), {
      label: "5K",
      current: "28:00",
      target: `~${d.bestFit!.targets.run!.target}`,
    });
    const s = fixtureResponse({ answers: { ...FIXTURE_ANSWERS, primaryGoal: "strength" } }).diagnosis;
    const t = headlineTarget(s.bestFit!.targets)!;
    assert.match(t.target, /^~\d+(\.5)? lb$/);
  });
});

describe("goal-based recommendation vs the largest modelled change", () => {
  it("identifies the largest modelled change by the scenarios' own numbers", () => {
    const res = fixtureResponse({ answers: { ...FIXTURE_ANSWERS, primaryGoal: "strength" } });
    const deltas = res.scenarios.filter((s) => s.projected).map((s) => s.projected!.hqDelta);
    const top = Math.max(...deltas);
    assert.equal(res.scenarios.find((s) => s.id === res.diagnosis.largestModelled)!.projected!.hqDelta, top);
    assert.equal(deltas.filter((d) => d === top).length, 1);
  });

  it("when they differ, the page says the recommendation follows the goal, not the largest number", () => {
    const res = fixtureResponse({ answers: { ...FIXTURE_ANSWERS, primaryGoal: "strength" } });
    assert.equal(res.diagnosis.bestFit!.id, "strength_push");
    assert.equal(res.diagnosis.largestModelled, "endurance_push");
    const page = text(render("strength"));
    assert.match(page, /Strength emphasis Matches your goal/i);
    assert.doesNotMatch(page, /Recommended for you/i);
    assert.match(page, /Endurance emphasis Largest modelled change/);
    assert.match(page, /Your focus follows your goal and profile, not the largest number\./);
  });

  it("when they agree, there is no contradiction note", () => {
    const res = fixtureResponse();
    assert.equal(res.diagnosis.bestFit!.id, res.diagnosis.largestModelled);
    assert.doesNotMatch(text(render()), /not the largest number/);
  });

  it("a tie names no largest scenario", () => {
    const c = computeScore(FIXTURE_INPUT, FIXTURE_DATASET);
    const scenarios = computeScenarios({ input: FIXTURE_INPUT, dataset: FIXTURE_DATASET, current: c, primaryGoal: "raise_score" });
    const tied = scenarios.map((s) => (s.projected ? { ...s, projected: { ...s.projected, hqDelta: 3 } } : s));
    assert.equal(diagnose(c, tied, FIXTURE_ATHLETE).largestModelled, null);
  });

  it("says the scenarios assume different changes and are not predictions", () => {
    const page = text(render());
    assert.match(page, /hypothetical calculations, not predictions/);
    assert.match(page, /they assume different changes — so they don’t take equal training effort\./);
    // Said once, clearly — not repeated in every section.
    assert.equal((page.match(/not (?:a )?predictions?/gi) ?? []).length, 1);
    assert.doesNotMatch(page, /biggest opportunity|most achievable|guaranteed/i);
  });
});

describe("strengths and limiters: one to three, never padded", () => {
  for (const n of [1, 2, 3]) {
    it(`${n} of each is valid and renders exactly ${n}`, () => {
      const report = {
        ...FIXTURE_REPORT,
        strengths: Array.from({ length: n }, (_, i) => ({ title: `Strong ${i}`, detail: "d", evidence: "e" })),
        limiters: Array.from({ length: n }, (_, i) => ({ title: `Limit ${i}`, detail: "d", evidence: "e" })),
      };
      assert.equal(validateReport(report).ok, true);
      const page = text(render("raise_score", report));
      assert.equal((page.match(/Strong \d/g) ?? []).length, n);
      assert.equal((page.match(/Limit \d/g) ?? []).length, n);
    });
  }

  it("zero or four of either is rejected", () => {
    for (const k of ["strengths", "limiters"] as const) {
      assert.equal(validateReport({ ...FIXTURE_REPORT, [k]: [] }).ok, false);
      assert.equal(validateReport({ ...FIXTURE_REPORT, [k]: [...FIXTURE_REPORT[k], ...FIXTURE_REPORT[k], ...FIXTURE_REPORT[k]].slice(0, 4) }).ok, false);
    }
  });

  it("the scoring limitation is Strendex's; the model's limiters are training-only", () => {
    const html = render();
    // Exactly one scoring limit, rendered from the diagnosis, ahead of the AI's training limits.
    assert.equal((html.match(/data-limit="scoring"/g) ?? []).length, 1);
    assert.equal((html.match(/data-limit="training"/g) ?? []).length, FIXTURE_REPORT.limiters.length);
    assert.ok(html.indexOf('data-limit="scoring"') < html.indexOf('data-limit="training"'));
    assert.match(text(html), /Your endurance side holds the total down/);
    // The schema no longer lets the model label a limit as "scoring".
    const items = (REPORT_JSON_SCHEMA.properties.limiters.items.properties as Record<string, unknown>);
    assert.deepEqual(Object.keys(items).sort(), ["detail", "evidence", "title"]);
  });
});

describe("plan limits from the athlete's answers", () => {
  it("the fixture athlete: five days, an hour, two runs, no hard runs on a low base", () => {
    assert.deepEqual(planLimits(FIXTURE_ANSWERS), {
      maxSessions: 5,
      maxMinutes: 60,
      maxLongRunMinutes: 60,
      maxRunSessions: 2,
      maxHardSessions: 2,
      allowHardRuns: false,
      recoveryLimited: false,
      noAddedSessions: true,
      injury: false,
      newToTraining: false,
      lowRunBase: true,
    });
  });

  it("session length follows the athlete's typical duration", () => {
    assert.deepEqual(SESSION_MINUTES_MAX, { u30: 30, "30_45": 45, "46_60": 60, "61_90": 90, "90p": 120 });
  });

  it("time or recovery limits mean reallocating, not adding days", () => {
    const l = planLimits({ ...FIXTURE_ANSWERS, daysAvailable: 6, strengthSessions: 2, enduranceSessions: 1, mainConstraint: "time" });
    assert.equal(l.maxSessions, 3);
    const free = planLimits({ ...FIXTURE_ANSWERS, daysAvailable: 6, strengthSessions: 2, enduranceSessions: 1, mainConstraint: "programming" });
    assert.equal(free.maxSessions, 6);
  });

  it("running grows by at most one session, two from zero", () => {
    assert.equal(planLimits({ ...FIXTURE_ANSWERS, enduranceSessions: 0, mainConstraint: "programming" }).maxRunSessions, 2);
    assert.equal(planLimits({ ...FIXTURE_ANSWERS, enduranceSessions: 3, daysAvailable: 7, mainConstraint: "programming" }).maxRunSessions, 4);
  });

  it("poor recovery, injury or inexperience allow only one hard session; injury and a low base allow no hard runs", () => {
    for (const a of [
      { recovery: "poor" as const },
      { sleepHours: "5_6" as const },
      { stress: "very_high" as const },
      { mainConstraint: "injury" as const },
      { trainingYears: "u1" as const },
      { consistency: "returning" as const },
    ]) {
      assert.equal(planLimits({ ...FIXTURE_ANSWERS, ...a }).maxHardSessions, 1, JSON.stringify(a));
    }
    assert.equal(planLimits({ ...FIXTURE_ANSWERS, weeklyRunVolume: "36_50", mainConstraint: "injury" }).allowHardRuns, false);
    assert.equal(planLimits({ ...FIXTURE_ANSWERS, weeklyRunVolume: "36_50" }).allowHardRuns, true);
  });
});

describe("structured sessions are checked against those limits", () => {
  const limits = planLimits(FIXTURE_ANSWERS); // 5 sessions, 60 min, 2 runs, no hard runs

  it("the fixture plan passes its own athlete's limits", () => {
    assert.equal(validateReport(FIXTURE_REPORT, { limits }).ok, true);
  });

  it("more sessions than allowed is rejected", () => {
    const six = Array.from({ length: 6 }, (_, i) => S({ title: `S${i}` }));
    assert.equal(validateReport(withSessions(six), { limits }).ok, false);
  });

  it("durations round to the nearest 5 minutes — and are never silently shortened", () => {
    const r = validateReport(withSessions([S({ durationMinutes: 47 })]), { limits });
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.report.weekPlan.sessions[0].durationMinutes, 45);
    for (const minutes of [75, 63, 5, 0, -10]) {
      const bad = validateReport(withSessions([S({ durationMinutes: minutes })]), { limits });
      assert.equal(bad.ok, false, String(minutes));
      if (!bad.ok) assert.match(bad.error, /duration/);
    }
    assert.equal(validateReport(withSessions([S({ durationMinutes: "45" as unknown as number })]), { limits }).ok, false);
  });

  it("more run sessions than the base supports is rejected", () => {
    const runs = [1, 2, 3].map((i) => S({ type: "run", intensity: "easy", title: `Run ${i}`, prescription: "30 min easy." }));
    assert.equal(validateReport(withSessions(runs), { limits }).ok, false);
  });

  it("a hard run is rejected for a low running base; too many hard sessions are rejected", () => {
    assert.equal(validateReport(withSessions([S({ type: "run", intensity: "hard", prescription: "5 × 3 min comfortably hard." })]), { limits }).ok, false);
    const recovery = planLimits({ ...FIXTURE_ANSWERS, recovery: "poor" });
    assert.equal(validateReport(withSessions([S({ intensity: "hard" }), S({ intensity: "hard", title: "B" })]), { limits: recovery }).ok, false);
    assert.equal(validateReport(withSessions([S({ intensity: "hard" }), S({ title: "B" })]), { limits: recovery }).ok, true);
  });

  it("injury: one hard session at most and no hard running, whatever the base", () => {
    const injury = planLimits({ ...FIXTURE_ANSWERS, mainConstraint: "injury", weeklyRunVolume: "36_50", enduranceSessions: 3 });
    assert.equal(validateReport(withSessions([S({ type: "run", intensity: "hard", prescription: "Tempo." })]), { limits: injury }).ok, false);
    assert.equal(validateReport(withSessions([S({ intensity: "hard" }), S({ intensity: "hard", title: "B" })]), { limits: injury }).ok, false);
  });

  it("unknown session types or intensities are rejected", () => {
    assert.equal(validateReport(withSessions([{ ...S(), type: "crossfit" as PlanSession["type"] }])).ok, false);
    assert.equal(validateReport(withSessions([{ ...S(), intensity: "max" as PlanSession["intensity"] }])).ok, false);
  });
});

describe("invented precision and malformed output are rejected", () => {
  const cases: [string, AthleteReviewReport][] = [
    ["absolute load in a session", withSessions([S({ prescription: "Squat 3 × 5 at 100 kg." })])],
    ["absolute load in lb", withSessions([S({ prescription: "Bench 4 × 5 with 185 lbs." })])],
    ["percentage of a max", withSessions([S({ prescription: "Squat 3 × 5 at 75% of your 1RM." })])],
    ["a pace per km", withSessions([S({ type: "run", intensity: "easy", prescription: "30 min at 6:00/km." })])],
    ["a pace per mile", { ...FIXTURE_REPORT, phases: FIXTURE_REPORT.phases.map((p, i) => (i === 1 ? { ...p, guidance: "Run at 9:30 per mile." } : p)) }],
    ["a heart-rate number", { ...FIXTURE_REPORT, recoveryGuardrails: ["Keep easy runs under 150 bpm."] }],
    ["a heart-rate zone with a number range", withSessions([S({ type: "run", intensity: "easy", prescription: "40 min in zone 2 (130–145)." })])],
    ["a heart rate figure", withSessions([S({ type: "run", intensity: "easy", prescription: "40 min keeping heart rate under 150." })])],
  ];
  for (const [name, report] of cases) {
    it(name, () => {
      const r = validateReport(report, { limits: OPEN });
      assert.equal(r.ok, false, name);
    });
  }

  it("ordinary training language is not mistaken for invented precision", () => {
    const ok = withSessions([
      S({ prescription: "Squat 4 × 5, stop with 2 reps in reserve. Rest 2–3 min between sets." }),
      S({ type: "run", intensity: "moderate", title: "Run", prescription: "10 min easy, then 5 × 3 min comfortably hard with 2 min easy jog between, 10 min easy." }),
    ]);
    assert.equal(validateReport(ok, { limits: OPEN }).ok, true);
  });

  it("phases must be exactly three; required text must be present", () => {
    assert.equal(validateReport({ ...FIXTURE_REPORT, phases: FIXTURE_REPORT.phases.slice(0, 2) }).ok, false);
    assert.equal(validateReport({ ...FIXTURE_REPORT, weekPlan: { ...FIXTURE_REPORT.weekPlan, arrangement: "  " } }).ok, false);
    assert.equal(validateReport({ ...FIXTURE_REPORT, trainingDirection: { ...FIXTURE_REPORT.trainingDirection, reduce: [] } }).ok, false);
    assert.equal(validateReport({ ...FIXTURE_REPORT, recoveryGuardrails: [] }).ok, false);
    assert.equal(validateReport({ ...FIXTURE_REPORT, retest: { ...FIXTURE_REPORT.retest, nextDecision: "" } }).ok, false);
    assert.equal(validateReport(null).ok, false);
    assert.equal(validateReport("{}").ok, false);
  });

  it("the disclaimer is always Strendex's, never the model's", () => {
    const r = validateReport(MINIMAL_REPORT);
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.report.disclaimer, CANONICAL_DISCLAIMER);
  });
});

describe("report version compatibility", () => {
  it("the page renders only the current report format", () => {
    assert.equal(REPORT_PROMPT_VERSION, "ar-v11");
    assert.equal(isCurrentReport(fixtureResponse()), true);
    assert.equal(isCurrentReport({ meta: { ...fixtureResponse().meta, promptVersion: "ar-v4" } }), false);
    assert.equal(isCurrentReport(null), false);
    const page = read("../app/athlete-review/page.tsx").replace(/\s+/g, " ");
    assert.match(page, /if \(!isCurrentReport\(review\)\) \{/);
  });

  it("a legacy (ar-v4) report is rejected by the validator", () => {
    const legacy = {
      headline: "h", athleteSummary: "s", profileInterpretation: "p",
      strengths: [1, 2, 3].map((i) => ({ title: `S${i}`, explanation: "e", evidence: "v" })),
      limiters: [1, 2, 3].map((i) => ({ title: `L${i}`, impact: "medium", explanation: "e", evidence: "v" })),
      highestLeverageMove: { title: "t", why: "w", whatToDo: "d", whatToMaintain: "m", deprioritize: "p" },
      priorities: [1, 2, 3].map((priority) => ({ priority, action: "a", reason: "r" })),
      focusPlan: { durationWeeks: 8, strengthFocus: "s", enduranceFocus: "e", recoveryFocus: "r", weeklyStructure: ["1"] },
      retest: { recommendedWeeks: 8, metricsToRetest: ["5K"], successSignal: "f" },
      confidenceNote: "c", disclaimer: "d",
    };
    assert.equal(validateReport(legacy).ok, false);
  });
});

describe("strict structured-output compatibility", () => {
  // Only the keywords the shipped schema already used with OpenAI strict mode.
  const ALLOWED = new Set(["type", "properties", "required", "additionalProperties", "enum", "items", "minItems", "maxItems"]);

  function walk(node: unknown, path: string) {
    assert.ok(typeof node === "object" && node !== null, path);
    const n = node as Record<string, unknown>;
    for (const k of Object.keys(n)) assert.ok(ALLOWED.has(k), `${path}: keyword "${k}"`);
    if (n.type === "object") {
      assert.equal(n.additionalProperties, false, `${path}: additionalProperties`);
      const props = Object.keys(n.properties as object);
      assert.deepEqual([...(n.required as string[])].sort(), [...props].sort(), `${path}: every property required`);
      for (const [k, v] of Object.entries(n.properties as object)) walk(v, `${path}.${k}`);
    } else if (n.type === "array") {
      walk(n.items, `${path}[]`);
    } else {
      assert.ok(["string", "integer"].includes(n.type as string), `${path}: type ${String(n.type)}`);
      if (n.enum) assert.ok(Array.isArray(n.enum) && (n.enum as unknown[]).every((v) => typeof v === "string"));
    }
  }

  it("every object is closed with all properties required; only proven keywords are used", () => {
    walk(REPORT_JSON_SCHEMA, "report");
  });

  it("the fixture report has exactly the schema's fields, plus the server-owned disclaimer", () => {
    assert.deepEqual(Object.keys(FIXTURE_REPORT).filter((k) => k !== "disclaimer").sort(), [...REPORT_JSON_SCHEMA.required].sort());
    // The model is never asked for legal copy.
    assert.equal("disclaimer" in REPORT_JSON_SCHEMA.properties, false);
  });
});

describe("eight-week block and the rendered plan", () => {
  it("phases are labelled by Strendex: weeks 1–2, 3–6, 7–8", () => {
    const page = text(render());
    for (const w of ["Weeks 1–2", "Weeks 3–6", "Weeks 7–8"]) assert.ok(page.includes(w), w);
    assert.match(page, /How the 8 weeks progress/);
  });

  it("each session shows its order, type, minutes, effort, prescription and purpose", () => {
    const page = text(render());
    assert.match(page, /Session 1 Strength Up to 55 min Moderate effort Lower-body strength Back squat 4 × 5/);
    assert.match(page, /Session 2 Run Up to 20 min Easy effort Easy run 20 min of continuous running at conversational effort/);
    assert.doesNotMatch(page, /\bDay [1-7]\b/);
    assert.equal((page.match(/Why: /g) ?? []).length, FIXTURE_REPORT.weekPlan.sessions.length);
  });

  it("the retest separates what the scenario assumed from expected outcomes", () => {
    const page = text(render());
    assert.match(page, /Scenario assumed/);
    assert.match(page, /for comparison, not a target/);
    assert.match(page, /Compare fairly/);
  });

  it("print is the browser's own print, with no external service", () => {
    const actions = read("../app/athlete-review/components/report/ReportActions.tsx");
    assert.match(actions, /window\.print\(\)/);
    assert.doesNotMatch(actions, /fetch\(|pdf-lib|jspdf|html2canvas/i);
  });
});
