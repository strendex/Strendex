// Blueprint v2 text (prompt bp-v2.2): the facts the model is sent, the prompt,
// the validator's refusals, the template fallback, and a v2 report built and
// stored for every sample athlete with a mocked model. No network, no paid call.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createClient } from "@supabase/supabase-js";

import BlueprintReport from "../app/athlete-review/components/blueprint-v2/BlueprintReport";
import { aiTextModelSettings } from "../lib/athleteReview/modelSettings";
import type { AssessmentAnswers } from "../lib/athleteReview/types";
import { aiTextFacts, citableNumbers, type AiTextFacts, type RunningVsNow } from "../lib/blueprint/aiText/facts";
import {
  AI_TEXT_JSON_SCHEMA,
  AI_TEXT_PROMPT_VERSION,
  AI_TEXT_STYLE_EXAMPLES,
  AI_TEXT_SYSTEM_PROMPT,
  buildAiTextInput,
} from "../lib/blueprint/aiText/prompt";
import { writeTemplateText } from "../lib/blueprint/aiText/template";
import { AI_TEXT_ERROR_CODES, AI_TEXT_WORDS, BANNED_PHRASES, validateAiText, type AiTextErrorCode } from "../lib/blueprint/aiText/validate";
import { SAMPLE_ATHLETES, SAMPLE_IDS, buildAthlete, sampleResult, type SampleId } from "../lib/blueprint/devSample";
import { isBlueprintV2Result } from "../lib/blueprint/reportTypes";
import { MAX_REPORT_BYTES, runGeneration } from "../lib/server/blueprint/delivery";
import { prepareBlueprint, writeAiText } from "../lib/server/blueprint/generateReport";
import { hashBrowserToken } from "../lib/server/payments/browserSession";
import { reserveReviewAttempt } from "../lib/server/reviewCap";
import { createSupabaseScoreRepository } from "../lib/server/scoreRepository";
import { FakeReports, MODEL_TEXT, MODEL_TEXT_INJURY, fakeBackend, frozenSnapshot, rawBenchmark, validAnswers } from "./helpers/blueprint";

function factsFor(id: SampleId): AiTextFacts {
  const { input } = buildAthlete(SAMPLE_ATHLETES[id].spec);
  return aiTextFacts(sampleResult(id).plan, input.diagnosis, input.snapshot.answers);
}

/** A copy of `f` with changes, its citable numbers recomputed. */
function variant(f: AiTextFacts, plan: Partial<AiTextFacts["plan"]> = {}, rest: Partial<Omit<AiTextFacts, "plan">> = {}): AiTextFacts {
  const next: AiTextFacts = { ...f, ...rest, plan: { ...f.plan, ...plan } };
  return { ...next, citableNumbers: citableNumbers(next) };
}

const FREE_TEXT = { injuryNote: "Zanzibar knee ache quokka stairs.", holdingBack: "Marmalade schedule pelican commute." };
const FREE_WORDS = ["Zanzibar", "quokka", "Marmalade", "pelican"];

// ---- The facts --------------------------------------------------------------------

describe("the facts the model is sent", () => {
  it("say what each sample's plan and scores say", () => {
    for (const id of SAMPLE_IDS) {
      const r = sampleResult(id);
      const f = factsFor(id);
      assert.equal(f.plan.focus, r.plan.template.label, id);
      assert.equal(f.plan.chosenBecause, r.plan.template.selectedFor ?? "no_scenario", id);
      assert.deepEqual(
        [f.plan.daysAvailable, f.plan.sessionsPerWeek, f.plan.liftSessions, f.plan.runSessions, f.plan.restDays],
        [r.plan.schedule.daysAvailable, r.plan.schedule.sessionsPerWeek, r.plan.schedule.liftSessions, r.plan.schedule.runSessions, r.plan.schedule.restDays],
        id,
      );
      assert.deepEqual([f.plan.weeks, f.plan.phaseCount], [8, 3], id);
      assert.deepEqual(f.plan.phases, ["Weeks 1–2: Find your footing", "Weeks 3–6: Build", "Weeks 7–8: Peak and test"], id);
      assert.deepEqual([f.scores.leadingSide, f.scores.trailingSide], [r.diagnosis.leadingSide, r.diagnosis.trailingSide], id);
      assert.equal(f.plan.runWalk, r.plan.flags.runWalk, id);
    }
  });

  it("compare the plan's running with what each athlete runs now, in words", () => {
    const expected: Record<SampleId, [RunningVsNow, RunningVsNow]> = {
      a: ["less_than_now", "less_than_now"],
      b: ["less_than_now", "less_than_now"],
      c: ["about_the_same", "about_the_same"],
      d: ["less_than_now", "less_than_now"],
      e: ["new_to_running", "new_to_running"],
      f: ["less_than_now", "less_than_now"],
    };
    for (const id of SAMPLE_IDS) {
      const f = factsFor(id);
      assert.deepEqual([f.plan.runningAtStart, f.plan.runningAtPeak], expected[id], id);
    }
  });

  it("hold what the plan builds and holds steady, from its template", () => {
    assert.deepEqual([factsFor("a").plan.builds, factsFor("a").plan.holdsSteady, factsFor("a").plan.priorityLift], ["lifting", "running", "bench press"]);
    assert.deepEqual([factsFor("c").plan.builds, factsFor("c").plan.holdsSteady], ["running", "lifting"]);
    assert.deepEqual([factsFor("d").plan.builds, factsFor("d").plan.holdsSteady], ["both", "nothing"]);
  });

  it("read the athlete's numbers into words: score lever, session change, structure, gap, experience", () => {
    const b = factsFor("b");
    assert.deepEqual(b.insights, {
      goalVsScore: { planFollows: "goal", biggestScoreLever: "running" },
      sessionChange: { lifting: { now: 4, plan: 2, change: "fewer" }, running: { now: 2, plan: 2, change: "same" } },
      structure: "has_a_plan",
      gap: "clearly",
      experience: "several years of training",
    });
    const e = factsFor("e");
    assert.deepEqual([e.insights.structure, e.insights.experience, e.insights.sessionChange.running], ["no_consistent_plan", "new to training", { now: 0, plan: 2, change: "more" }]);
    assert.equal(e.insights.goalVsScore, null, "the plan follows the largest modelled change");
    assert.deepEqual([factsFor("a").insights.gap, factsFor("c").insights.gap], ["balanced", "far"]);
    for (const id of SAMPLE_IDS) {
      const d = sampleResult(id).diagnosis;
      const f = factsFor(id);
      assert.equal(f.insights.goalVsScore === null, d.largestModelled === null || d.largestModelled === d.bestFit?.id, id);
      const expected = d.leadingSide === "balanced" ? "balanced" : d.percentileGap < 10 ? "slightly" : d.percentileGap > 25 ? "far" : "clearly";
      assert.equal(f.insights.gap, expected, id);
    }
  });

  it("list the kinds of run in the plan, in words", () => {
    assert.deepEqual(factsFor("a").plan.runKinds, ["easy run", "tempo run", "long run"]);
    assert.deepEqual(factsFor("e").plan.runKinds, ["run/walk session"]);
  });

  it("carry no weight, distance, pace, time or score, so the text cannot either", () => {
    for (const id of SAMPLE_IDS) {
      const json = JSON.stringify(factsFor(id));
      assert.doesNotMatch(json, /\b(?:kg|lb|lbs|km|mi|miles?)\b|\d:\d\d|hybridScore|"hq"|Index|tier|archetype/i, id);
    }
  });

  it("list every number in the plan and athlete facts as citable, and never the percentiles", () => {
    const f = factsFor("b");
    assert.deepEqual(f.citableNumbers, [0, 1, 2, 3, 4, 5, 6, 7, 8, 12]);
    assert.ok(!f.citableNumbers.includes(f.scores.strengthPercentile));
    assert.ok(!f.citableNumbers.includes(f.scores.endurancePercentile));
  });

  it("say only yes or no about an injury: the athlete's note and other free text never reach the facts or the request", async () => {
    const e = factsFor("e");
    assert.equal(e.athlete.injury, true);
    assert.deepEqual(Object.keys(e.athlete).sort(), [
      "background", "currentLiftSessions", "currentRunSessions", "goal", "injury", "mainConstraint", "programming", "secondaryGoal", "timeline", "trainingYears",
    ]);
    const note = SAMPLE_ATHLETES.e.spec.answers!.injuryNote!;
    const { system, user } = buildAiTextInput(e);
    for (const word of ["knee", "stairs", "walks", note]) assert.ok(!`${system}\n${user}`.includes(word), word);
    assert.doesNotMatch(system, /injuryNote|holdingBack/);

    // The real path: a stored snapshot with both free-text answers, through prepareBlueprint and the request.
    const answers = { ...validAnswers(), mainConstraint: "injury", ...FREE_TEXT } as Partial<AssessmentAnswers>;
    const snapshot = frozenSnapshot(rawBenchmark(), answers);
    assert.ok(snapshot.answers.injuryNote && snapshot.answers.holdingBack, "fixture: the snapshot holds both");
    const client = createClient("https://stub-project.supabase.co", "stub-service-role", { auth: { persistSession: false, autoRefreshToken: false } });
    const b = fakeBackend({ modelText: MODEL_TEXT_INJURY });
    try {
      const prepared = await prepareBlueprint(snapshot, createSupabaseScoreRepository(client));
      assert.ok(prepared.ok);
      assert.equal(prepared.prepared.facts.athlete.injury, true);
      const written = await writeAiText(prepared.prepared, { apiKey: "stub-openai", settings: aiTextModelSettings(undefined) });
      assert.ok(written.ok, JSON.stringify(written));
      const sent = JSON.stringify(b.state.openaiBody);
      const kept = JSON.stringify(prepared.prepared);
      for (const word of FREE_WORDS) {
        assert.ok(!sent.includes(word), `request: ${word}`);
        assert.ok(!kept.includes(word), `stored report: ${word}`);
      }
    } finally {
      b.restore();
    }
  });
});

// ---- The prompt -------------------------------------------------------------------

describe("the prompt", () => {
  it("is version bp-v2.2, asks for three fields only, and prints the validator's own limits and banned list", () => {
    assert.equal(AI_TEXT_PROMPT_VERSION, "bp-v2.2");
    assert.deepEqual(AI_TEXT_JSON_SCHEMA.required, ["summaryLead", "summary", "why"]);
    assert.equal(AI_TEXT_JSON_SCHEMA.additionalProperties, false);
    assert.ok(AI_TEXT_SYSTEM_PROMPT.includes(`Never use these words or phrases: ${BANNED_PHRASES.join(", ")}.`));
    assert.ok(AI_TEXT_SYSTEM_PROMPT.includes(`at most ${AI_TEXT_WORDS.summaryLead.max} words`));
    assert.ok(AI_TEXT_SYSTEM_PROMPT.includes(`at most ${AI_TEXT_WORDS.summary.max} words`));
    assert.ok(AI_TEXT_SYSTEM_PROMPT.includes(`${AI_TEXT_WORDS.why.min} to ${AI_TEXT_WORDS.why.max} words`));
    assert.match(AI_TEXT_SYSTEM_PROMPT, /do not name a body part or guess/);
    assert.match(AI_TEXT_SYSTEM_PROMPT, /two to five sentences, 25 to 90 words/);
  });

  it("has the voice section and both style examples, marked as references not to copy", () => {
    assert.match(AI_TEXT_SYSTEM_PROMPT, /Write like an elite coach who has studied this athlete's numbers: specific, calm, confident\./);
    assert.match(AI_TEXT_SYSTEM_PROMPT, /Every sentence should say something only someone who saw their data could say\./);
    assert.match(AI_TEXT_SYSTEM_PROMPT, /unless the change itself is the point, for example six lift days down to three/);
    assert.match(AI_TEXT_SYSTEM_PROMPT, /Do not copy them/);
    assert.match(AI_TEXT_SYSTEM_PROMPT, /Mention a kind of run only if it is in FACTS\.plan\.runKinds\./);
    for (const e of AI_TEXT_STYLE_EXAMPLES) {
      for (const t of [e.text.summaryLead, e.text.summary, e.text.why]) assert.ok(AI_TEXT_SYSTEM_PROMPT.includes(t), t);
    }
  });

  it("sends the facts as JSON after the FACTS: label", () => {
    const f = factsFor("a");
    assert.deepEqual(JSON.parse(buildAiTextInput(f).user.replace(/^FACTS:\n/, "")), f);
  });
});

// ---- The validator ----------------------------------------------------------------

describe("the validator", () => {
  const b = factsFor("b"); // strength leads, no injury
  const a = factsFor("a"); // balanced
  const e = factsFor("e"); // injury
  const GOOD = {
    summaryLead: "A strong lifter who runs well.",
    summary: "This plan builds your squat first and keeps your running steady at a level you can recover from.",
    why: "Your main goal is strength, so your squat comes first in each of your 2 lifting sessions. Your 2 runs stay easy and a little shorter than now, which leaves room to recover from heavier lifting across the 8 weeks.",
  };

  it("accepts a good text and every sample's template text", () => {
    assert.deepEqual(validateAiText(GOOD, b), { ok: true, text: GOOD });
    assert.ok(validateAiText(MODEL_TEXT, b).ok);
    assert.ok(validateAiText(MODEL_TEXT_INJURY, e).ok);
    for (const id of SAMPLE_IDS) assert.deepEqual(validateAiText(sampleResult(id).aiText, factsFor(id)).ok, true, id);
  });

  it("accepts both style examples in the prompt, for facts matching their situations", () => {
    // Example 1: bench priority, strength far ahead, was lifting six days without a set plan,
    // three lifts and three runs, running a little less than now, running is the biggest lever.
    const one = variant(
      factsFor("a"),
      { runKinds: ["easy run", "tempo run", "long run"] },
      {
        scores: { leadingSide: "strength", trailingSide: "endurance", strengthPercentile: 95, endurancePercentile: 60 },
        athlete: { ...factsFor("a").athlete, currentLiftSessions: 6, programming: "Training without a consistent plan" },
        insights: {
          goalVsScore: { planFollows: "goal", biggestScoreLever: "running" },
          sessionChange: { lifting: { now: 6, plan: 3, change: "fewer" }, running: { now: 3, plan: 3, change: "same" } },
          structure: "no_consistent_plan",
          gap: "far",
          experience: "several years of training",
        },
      },
    );
    const [ex1, ex2] = AI_TEXT_STYLE_EXAMPLES;
    assert.deepEqual(validateAiText(ex1.text, one), { ok: true, text: ex1.text });
    // Example 2: sample e is that athlete: lower-side endurance focus, beginner, run/walk, injury, three days.
    assert.deepEqual(validateAiText(ex2.text, factsFor("e")), { ok: true, text: ex2.text });
  });

  it("trims what it keeps", () => {
    const r = validateAiText({ ...GOOD, summary: `  ${GOOD.summary}  ` }, b);
    assert.ok(r.ok && r.text.summary === GOOD.summary);
  });

  const why = (extra: string) => `${GOOD.why} ${extra}`;
  const cases: Array<[string, unknown, AiTextErrorCode, AiTextFacts?]> = [
    ["not an object", null, "shape"],
    ["an array", [GOOD], "shape"],
    ["an extra field", { ...GOOD, headline: "x" }, "shape"],
    ["a missing field", { summaryLead: GOOD.summaryLead, summary: GOOD.summary }, "shape"],
    ["a non-string field", { ...GOOD, why: 5 }, "shape"],
    ["an empty field", { ...GOOD, summary: "   " }, "shape"],
    ["markdown", { ...GOOD, summaryLead: "A **strong** lifter." }, "formatting"],
    ["a list", { ...GOOD, summary: "- This plan builds your squat first and keeps your running steady." }, "formatting"],
    ["a line break", { ...GOOD, why: GOOD.why.replace(". Your", ".\nYour") }, "formatting"],
    ["an emoji", { ...GOOD, summaryLead: "A strong lifter who runs well 💪." }, "formatting"],
    ["quotation marks", { ...GOOD, summary: 'This plan builds your "squat" first and keeps your running steady.' }, "formatting"],
    ["a question", { ...GOOD, summaryLead: "Ready to get stronger?" }, "question_or_exclamation"],
    ["an exclamation", { ...GOOD, summary: "This plan builds your squat first and keeps your running steady!" }, "question_or_exclamation"],
    ["a lead of 9 words", { ...GOOD, summaryLead: "A strong and steady lifter who also runs well." }, "length_lead"],
    ["a summary of 26 words", { ...GOOD, summary: "This plan builds your squat first and keeps your running steady at a level you can recover from, week after week and month after month ahead." }, "length_summary"],
    ["a why of 24 words", { ...GOOD, why: "Your main goal is strength, so your squat comes first. Your runs stay easy, which leaves room to recover from heavier lifting." }, "length_why"],
    ["a why of 91 words", { ...GOOD, why: why("You will follow the plan week by week and keep the sessions in the same order, and you can recover well between them, and you finish ready to test it all, with every lifting day and every easy run done at the effort the plan asks for, never any harder at all.") }, "length_why"],
    ["a lead without a full stop", { ...GOOD, summaryLead: "A strong lifter who runs well" }, "sentences"],
    ["a two-sentence summary", { ...GOOD, summary: "This plan builds your squat first. It keeps your running steady." }, "sentences"],
    ["a one-sentence why", { ...GOOD, why: "Your main goal is strength, so your squat comes first in each of your 2 lifting sessions while your 2 runs stay easy and a little shorter than now across the 8 weeks of the plan." }, "sentences"],
    ["a six-sentence why", { ...GOOD, why: "Strength comes first. Your squat leads. Runs stay easy. Recovery matters for the heavier lifting in every week of the plan. You test in week 8. Then you see what you have built." }, "sentences"],
    ["the old name", { ...GOOD, summary: "This plan builds your squat first and raises your HQ Score steadily." }, "banned_phrase"],
    ["the other old name", { ...GOOD, summary: "This plan builds your squat first and raises your Hybrid Quotient steadily." }, "banned_phrase"],
    ["a template id", { ...GOOD, why: why("It follows strength_focus.") }, "internal_terms"],
    ["an internal index", { ...GOOD, why: why("Your endurance index decides it.") }, "internal_terms"],
    ["a reference to the facts", { ...GOOD, why: why("The FACTS say so.") }, "internal_terms"],
    ["a diagnosis", { ...GOOD, why: why("We cannot diagnose anything.") }, "medical_claim"],
    ["a named condition", { ...GOOD, why: why("Mind any tendinitis.") }, "medical_claim"],
    ["healing", { ...GOOD, why: why("Easy runs help you heal.") }, "medical_claim"],
    ["treatment", { ...GOOD, why: why("It is not a treatment.") }, "medical_claim"],
    ["injury prevention", { ...GOOD, why: why("It prevents injury.") }, "medical_claim"],
    ["injury-proofing", { ...GOOD, why: why("It keeps you injury-proof.") }, "medical_claim"],
    ["risk reduction", { ...GOOD, why: why("It will reduce the risk of injury.") }, "medical_claim"],
    ["an injury nobody reported", { ...GOOD, why: why("It respects your injury.") }, "invented_injury"],
    ["an injury without a referral", { ...MODEL_TEXT, why: "The week follows your goal and the time you have, and it works around your injury or limitation. Go gently and keep every session easy enough that you finish it feeling fresh." }, "missing_referral", e],
    ["an injury referral without when", { ...MODEL_TEXT, why: "The week follows your goal and the time you have, and it works around your injury or limitation. A doctor or physiotherapist can tell you more about it before you start the plan." }, "missing_referral", e],
    ["a distance", { ...GOOD, why: why("Run 24 km.") }, "units_or_paces"],
    ["a citable number as a distance", { ...GOOD, why: why("Run 8 km.") }, "units_or_paces"],
    ["a weight", { ...GOOD, summary: "This plan builds your squat to 140 kg and keeps your running steady." }, "units_or_paces"],
    ["a pace", { ...GOOD, why: why("Run at 5:30.") }, "units_or_paces"],
    ["a percentage", { ...GOOD, why: why("Lift 8% more.") }, "units_or_paces"],
    ["a percentile", { ...GOOD, why: why("You sit at the 90th percentile.") }, "units_or_paces"],
    ["minutes", { ...GOOD, why: why("Run 3 minutes.") }, "units_or_paces"],
    ["an invented count", { ...GOOD, why: why("Add 9 sessions.") }, "invented_number"],
    ["an invented count in words", { ...GOOD, why: why("Add nine sessions.") }, "invented_number"],
    ["a score", { ...GOOD, why: why("Your score is 67.") }, "invented_number"],
    ["the leading side called behind", { ...GOOD, why: why("Your lifting has the most room to grow.") }, "score_mismatch"],
    ["the leading side called weaker", { ...GOOD, why: why("Your lifting is weaker than you think.") }, "score_mismatch"],
    ["most room in the leading side", { ...GOOD, why: why("The most room to grow is in your lifting.") }, "score_mismatch"],
    ["the trailing side called ahead", { ...GOOD, summaryLead: "Your running is ahead of your lifting." }, "score_mismatch"],
    ["a side called weak", { ...GOOD, why: why("Running is your weak side.") }, "score_mismatch"],
    ["a lead when balanced", { ...GOOD, summaryLead: "Your lifting leads your running.", summary: "This plan builds your bench press first and keeps your running steady." }, "score_mismatch", a],
    ["a trailing side when balanced", { ...GOOD, summaryLead: "Your running trails your lifting.", summary: "This plan builds your bench press first and keeps your running steady." }, "score_mismatch", a],
  ];
  for (const [label, value, code, facts] of cases) {
    it(`refuses ${label}: ${code}`, () => {
      assert.deepEqual(validateAiText(value, facts ?? b), { ok: false, error: code });
    });
  }

  it("refuses every banned phrase, and its longer forms", () => {
    for (const phrase of BANNED_PHRASES) {
      assert.deepEqual(validateAiText({ ...GOOD, why: why(`It is not about ${phrase}.`) }, b), { ok: false, error: "banned_phrase" }, phrase);
    }
    for (const form of ["unlocks", "guaranteed", "transformation", "journeys", "Game changer"]) {
      assert.deepEqual(validateAiText({ ...GOOD, why: why(`It is not a ${form}.`) }, b), { ok: false, error: "banned_phrase" }, form);
    }
  });

  it("refuses with fixed, content-free codes only", () => {
    for (const code of AI_TEXT_ERROR_CODES) assert.match(code, /^[a-z_]+$/);
    assert.deepEqual(new Set(cases.map(([, , code]) => code)), new Set(AI_TEXT_ERROR_CODES), "every code has a case above");
  });
});

// ---- The template -----------------------------------------------------------------

describe("the template text", () => {
  it("is what the preview shows for samples a and e", () => {
    assert.deepEqual(sampleResult("a").aiText, {
      summaryLead: "Your lifting and running are evenly matched.",
      summary: "This plan builds your bench press first and keeps your running steady at a level you can recover from.",
      why: "Your main goal is strength, so lifting gets the most work, starting with your bench press. Your running starts below what you do now, which leaves room to recover from the heavier lifting. One thing worth knowing: building both sides together is what would raise your Hybrid Score most, so a later block could lean that way.",
    });
    assert.deepEqual(sampleResult("e").aiText, {
      summaryLead: "Your lifting is clearly ahead of your running.",
      summary: "This plan builds your running with run/walk sessions first and keeps your lifting steady alongside it.",
      why: "Your running trails your lifting, so the plan gives it the most work. You told us about an injury or limitation, so work around anything that aggravates it, and if it hurts, stop and see a doctor or physiotherapist. You were training without a consistent plan, so planned steps from week to week are the main change. Your runs start as run/walk sessions and lengthen a little at a time.",
    });
  });

  it("explains a big change in sessions, and does not restate an unchanged schedule", () => {
    const b = factsFor("b"); // lifting 4 a week now, 2 in the plan
    assert.match(writeTemplateText(b).why!, /You lift 4 times a week now; the plan uses 2 focused sessions/);
    assert.doesNotMatch(writeTemplateText(factsFor("d")).why!, /\d (?:lifting sessions|runs|rest days)/);
  });

  it("passes the validator for every combination of facts it can be given, and is deterministic", () => {
    let checked = 0;
    for (const id of ["a", "e", "f"] as const) {
      const base = factsFor(id);
      for (const [leadingSide, trailingSide] of [["strength", "endurance"], ["endurance", "strength"], ["balanced", null]] as const) {
        for (const chosenBecause of ["goal", "lower_side", "close_profile", "only_option", "no_scenario"] as const) {
          for (const builds of ["lifting", "running", "both"] as const) {
            for (const runningAtStart of ["less_than_now", "about_the_same", "more_than_now", "new_to_running", "no_running", "set_by_time"] as const) {
              for (const injury of [false, true]) {
                for (const limitedBy of [[], ["time"], ["recovery"], ["experience"]] as AiTextFacts["plan"]["limitedBy"][]) {
                  for (const priorityLift of [null, "deadlift"]) {
                    for (const [runWalk, extra] of [[false, 0], [true, 1], [false, 2]] as const) {
                      const gap = leadingSide === "balanced" ? "balanced" : (["slightly", "clearly", "far"] as const)[extra];
                      const insights: AiTextFacts["insights"] = {
                        ...base.insights,
                        gap,
                        structure: extra === 1 ? "no_consistent_plan" : "has_a_plan",
                        goalVsScore: extra === 2 ? { planFollows: chosenBecause, biggestScoreLever: (["running", "lifting", "both"] as const)[injury ? 0 : 2] } : null,
                        sessionChange: {
                          lifting: { now: 6, plan: 3, change: "fewer" },
                          running: extra === 0 ? { now: 1, plan: 4, change: "more" } : { now: 5, plan: 2, change: "fewer" },
                        },
                      };
                      const f = variant(
                        base,
                        { chosenBecause, builds, runningAtStart, limitedBy, priorityLift, runWalk },
                        { scores: { ...base.scores, leadingSide, trailingSide }, athlete: { ...base.athlete, injury }, insights },
                      );
                      const text = writeTemplateText(f);
                      const r = validateAiText(text, f);
                      assert.ok(r.ok, `${JSON.stringify(r)} ${JSON.stringify(text)}`);
                      assert.deepEqual(writeTemplateText(f), text);
                      checked += 1;
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    assert.ok(checked > 30_000);
  });

  it("handles any schedule: every day, combined sessions, no rest day", () => {
    const base = factsFor("a");
    for (const plan of [
      { daysAvailable: 7, sessionsPerWeek: 7, liftSessions: 4, runSessions: 3, restDays: 0 },
      { daysAvailable: 2, sessionsPerWeek: 2, liftSessions: 2, runSessions: 2, combinedSessions: 2, restDays: 5 },
      { daysAvailable: 1, sessionsPerWeek: 1, liftSessions: 1, runSessions: 0, restDays: 6, runningAtStart: "no_running" as const },
    ]) {
      const f = variant(base, plan);
      const r = validateAiText(writeTemplateText(f), f);
      assert.ok(r.ok, JSON.stringify([r, writeTemplateText(f)]));
    }
  });
});

// ---- End to end, every sample ------------------------------------------------------

describe("a v2 report is built and stored for every sample athlete", () => {
  const client = createClient("https://stub-project.supabase.co", "stub-service-role", { auth: { persistSession: false, autoRefreshToken: false } });
  beforeEach(() => { for (const level of ["log", "warn", "error"] as const) mock.method(console, level, () => {}); });
  afterEach(() => mock.restoreAll());

  async function generate(id: SampleId, openai: "ok" | "bad_report") {
    const { input } = buildAthlete(SAMPLE_ATHLETES[id].spec);
    const snapshot = JSON.parse(JSON.stringify(input.snapshot));
    const owner = { browserTokenHash: hashBrowserToken(id.repeat(43)), livemode: false };
    const reports = new FakeReports();
    const order = reports.add({ browserTokenHash: owner.browserTokenHash, snapshot });
    const claim = await reports.claim(owner, order.id, 360);
    assert.ok(claim.outcome === "claimed");
    const b = fakeBackend({ openai, modelText: id === "e" ? MODEL_TEXT_INJURY : MODEL_TEXT });
    try {
      await runGeneration(claim, {
        reports, datasets: createSupabaseScoreRepository(client), reserveAttempt: () => reserveReviewAttempt(client, 100),
        openaiApiKey: "stub-openai", settings: aiTextModelSettings(undefined), sleep: async () => {},
      }, Date.now());
    } finally {
      b.restore();
    }
    const report = order.report?.stored?.report;
    assert.ok(isBlueprintV2Result(report), id);
    return { report, calls: b.state.openaiCalls, order };
  }

  for (const id of SAMPLE_IDS) {
    it(`${id}: the engine's plan and scores, the model's text, nothing typed by the athlete`, async () => {
      const { report, calls, order } = await generate(id, "ok");
      const sample = sampleResult(id);
      assert.equal(calls, 1);
      assert.deepEqual(report.plan, sample.plan, "every number is the engine's");
      assert.deepEqual([report.computed, report.diagnosis, report.scenarios], [sample.computed, sample.diagnosis, sample.scenarios]);
      assert.deepEqual(report.recoveryAnswers, sample.recoveryAnswers);
      assert.deepEqual(report.aiText, id === "e" ? MODEL_TEXT_INJURY : MODEL_TEXT);
      assert.deepEqual([report.meta.aiTextSource, report.meta.promptVersion, order.report?.attempts], ["model", AI_TEXT_PROMPT_VERSION, 1]);
      const json = JSON.stringify(report);
      assert.ok(!json.includes("injuryNote") && !json.includes("holdingBack"));
      if (id === "e") assert.ok(!json.includes(SAMPLE_ATHLETES.e.spec.answers!.injuryNote!));
      assert.ok(Buffer.byteLength(json) < MAX_REPORT_BYTES, `${Buffer.byteLength(json)} bytes`);
      assert.ok(renderToStaticMarkup(createElement(BlueprintReport, { result: report })).includes(report.aiText.summaryLead!));
    });

    it(`${id}: when the model gives nothing usable, the stored text is exactly the preview's template text`, async () => {
      const { report, calls } = await generate(id, "bad_report");
      assert.equal(calls, 2);
      assert.deepEqual([report.meta.aiTextSource, report.aiText], ["template", sampleResult(id).aiText]);
      const html = renderToStaticMarkup(createElement(BlueprintReport, { result: report }));
      assert.ok(html.includes(report.aiText.summaryLead!) && html.includes(report.aiText.why!.slice(0, 40)));
    });
  }

  it("a plan the engine cannot build stops before anything is sent", async () => {
    const b = fakeBackend();
    try {
      const r = await prepareBlueprint(frozenSnapshot(), createSupabaseScoreRepository(client), () => { throw new Error("bug"); });
      assert.deepEqual(r, { ok: false, code: "plan_failed" });
      assert.equal(b.state.openaiCalls, 0);
    } finally {
      b.restore();
    }
  });
});
