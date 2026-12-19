// Blueprint v2 text (prompt bp-v3.1): the code-written lead, the storyline,
// what the model is sent, the prompt, the validators' refusals (the model's
// opening passage, and the template's summary and why), the template fallback,
// and a v2 report built and stored for every sample athlete with a mocked
// model. No network, no paid call.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createClient } from "@supabase/supabase-js";

import BlueprintReport from "../app/athlete-review/components/blueprint-v2/BlueprintReport";
import { aiTextModelSettings } from "../lib/athleteReview/modelSettings";
import type { AssessmentAnswers } from "../lib/athleteReview/types";
import {
  aiTextFacts,
  finishFacts,
  hasSessionChange,
  modelFacts,
  newToSides,
  type AiTextFacts,
  type RunningVsNow,
  type StoryItem,
} from "../lib/blueprint/aiText/facts";
import { BANDS, bandOf, summaryLeadFor, summaryLeadTable } from "../lib/blueprint/aiText/lead";
import {
  AI_TEXT_JSON_SCHEMA,
  AI_TEXT_PROMPT_VERSION,
  AI_TEXT_SYSTEM_PROMPT,
  OPENING_STYLE_EXAMPLES,
  buildAiTextInput,
} from "../lib/blueprint/aiText/prompt";
import { writeTemplateText } from "../lib/blueprint/aiText/template";
import {
  AI_TEXT_ERROR_CODES,
  BANNED_PHRASES,
  OPENING_LIMITS,
  agreesWithScores,
  claimsUnsupportedCause,
  mentionsBody,
  sharesRun,
  validateAiText,
  validateOpening,
  type AiTextErrorCode,
} from "../lib/blueprint/aiText/validate";
import { APPROVED_OPENINGS, BASE_ANSWERS, SAMPLE_ATHLETES, SAMPLE_IDS, buildAthlete, sampleResult, type SampleId } from "../lib/blueprint/devSample";
import { isBlueprintV2Result } from "../lib/blueprint/reportTypes";
import { MAX_REPORT_BYTES, runGeneration } from "../lib/server/blueprint/delivery";
import { prepareBlueprint, writeAiText } from "../lib/server/blueprint/generateReport";
import { hashBrowserToken } from "../lib/server/payments/browserSession";
import { reserveReviewAttempt } from "../lib/server/reviewCap";
import { createSupabaseScoreRepository } from "../lib/server/scoreRepository";
import { readStoredSnapshot } from "../lib/server/payments/questionnaire";
import { FakeReports, MODEL_OPENING, MODEL_REPLY, MODEL_TEXT, fakeBackend, frozenSnapshot, rawBenchmark, validAnswers } from "./helpers/blueprint";

function factsFor(id: SampleId): AiTextFacts {
  const { input } = buildAthlete(SAMPLE_ATHLETES[id].spec);
  return aiTextFacts(sampleResult(id).plan, input.diagnosis, input.snapshot.answers);
}

type Base = Omit<AiTextFacts, "storyline" | "allInsights" | "citableNumbers">;

/** A copy of `f` with changes, its storyline, insights and citable numbers recomputed. */
function variant(f: AiTextFacts, plan: Partial<AiTextFacts["plan"]> = {}, rest: Partial<Omit<Base, "plan">> = {}): AiTextFacts {
  const { storyline: _s, allInsights: _i, citableNumbers: _c, ...base } = f;
  void _s;
  void _i;
  void _c;
  return finishFacts({ ...base, ...rest, plan: { ...base.plan, ...plan } });
}

/** Exactly this storyline (and these insights), with its numbers citable. */
function withStory(f: AiTextFacts, storyline: StoryItem[], rest: Partial<Omit<Base, "plan">> = {}, plan: Partial<AiTextFacts["plan"]> = {}): AiTextFacts {
  const v = variant(f, plan, rest);
  const next = { ...v, storyline, allInsights: storyline };
  const nums = new Set<number>([next.plan.weeks]);
  const walk = (x: unknown) => {
    if (typeof x === "number") nums.add(x);
    else if (x && typeof x === "object") Object.values(x).forEach(walk);
  };
  walk(modelFacts(next));
  return { ...next, citableNumbers: [...nums].sort((a, b) => a - b) };
}

const textOf = (t: { summary: string | null; why: string | null }) => ({ summary: t.summary!, why: t.why! });

const FREE_TEXT = { injuryNote: "Zanzibar knee ache quokka stairs.", holdingBack: "Marmalade schedule pelican commute." };
const FREE_WORDS = ["Zanzibar", "quokka", "Marmalade", "pelican"];

// ---- The lead ---------------------------------------------------------------------

describe("the summary's lead, written in code", () => {
  it("bands each side by percentile: ≥95 elite, ≥80 strong, ≥50 solid, under 50 developing", () => {
    const cases: Array<[number, string]> = [[100, "elite"], [95, "elite"], [94.9, "strong"], [80, "strong"], [79.9, "solid"], [50, "solid"], [49.9, "developing"], [0, "developing"]];
    for (const [p, band] of cases) assert.equal(bandOf(p), band, String(p));
  });

  it("covers every combination, in at most eight words, never unkind, and never contradicting which side leads", () => {
    const table = summaryLeadTable();
    assert.equal(table.length, 30);
    const pct = { elite: 97, strong: 85, solid: 60, developing: 30 } as const;
    for (const row of table) {
      assert.ok(row.lead.split(/\s+/).length <= 8, row.lead);
      assert.match(row.lead, /^(?:A|An) [^.]+\.$/, row.lead);
      assert.doesNotMatch(row.lead, /\b(?:weak|poor|bad|behind|trails?|lags?)\b/i, row.lead);
      const [leadP, otherP] = [pct[row.leadBand], pct[row.otherBand]];
      const scores: AiTextFacts["scores"] =
        row.leading === "endurance"
          ? { leadingSide: "endurance", trailingSide: "strength", strengthPercentile: otherP, endurancePercentile: leadP }
          : row.leading === "strength"
            ? { leadingSide: "strength", trailingSide: "endurance", strengthPercentile: leadP, endurancePercentile: otherP }
            : { leadingSide: "balanced", trailingSide: null, strengthPercentile: leadP, endurancePercentile: otherP };
      assert.ok(agreesWithScores(row.lead, { scores, insights: factsFor("a").insights }), row.lead);
      assert.equal(summaryLeadFor(scores, { lifting: true, running: true }), row.leadBand === "developing" && row.leading !== "balanced" ? null : row.lead);
    }
  });

  it("matches the phrases agreed for it", () => {
    const lead = (leading: "strength" | "endurance" | "balanced", leadBand: string, otherBand: string) =>
      summaryLeadTable().find((r) => r.leading === leading && r.leadBand === leadBand && r.otherBand === otherBand)!.lead;
    assert.equal(lead("strength", "strong", "strong"), "A strong lifter who runs well.");
    assert.equal(lead("endurance", "elite", "strong"), "An elite runner who lifts well.");
    assert.equal(lead("strength", "solid", "developing"), "A solid lifter who is newer to running.");
    assert.equal(lead("balanced", "solid", "solid"), "A well-matched all-rounder.");
    assert.equal(lead("balanced", "elite", "elite"), "An elite all-rounder.");
    assert.equal(lead("strength", "developing", "developing"), "A lifter who is newer to running.");
    assert.equal(lead("endurance", "developing", "developing"), "A runner who is newer to lifting.");
    assert.equal(lead("strength", "solid", "solid"), "A solid lifter and a solid runner.");
    assert.equal(lead("endurance", "solid", "solid"), "A solid runner and a solid lifter.");
    assert.deepEqual([...BANDS], ["elite", "strong", "solid", "developing"]);
  });

  it("says nothing the athlete's answers or percentiles do not show", () => {
    const yes = { lifting: true, running: true };
    const no = { lifting: false, running: false };
    const lead = (s: number, e: number, newTo = no) =>
      summaryLeadFor({
        leadingSide: Math.abs(s - e) <= 8 ? "balanced" : s > e ? "strength" : "endurance",
        trailingSide: null, strengthPercentile: s, endurancePercentile: e,
      }, newTo);
    // "Newer to" is about their training, not their percentile.
    for (const [s, e, line] of [
      [97, 30, "An elite lifter who is newer to running."], [85, 30, "A strong lifter who is newer to running."],
      [60, 30, "A solid lifter who is newer to running."], [45, 30, "A lifter who is newer to running."],
      [30, 97, "An elite runner who is newer to lifting."], [30, 85, "A strong runner who is newer to lifting."],
      [30, 60, "A solid runner who is newer to lifting."], [30, 45, "A runner who is newer to lifting."],
    ] as const) {
      assert.equal(lead(s, e, yes), line);
      assert.equal(lead(s, e, no), null, line);
      assert.equal(lead(s, e, { lifting: s > e, running: e > s }), null, `new to the other side: ${line}`);
    }
    assert.equal(lead(39, 10, yes), null, "both sides low: no plain lead under 40");
    assert.equal(lead(25, 30), "An all-rounder building both sides.");
    assert.equal(lead(24.9, 30), null);
    // The other 21 lines are true from the percentiles alone.
    assert.equal(lead(85, 60), "A strong lifter with solid running.");
    assert.equal(lead(52, 47), "A well-matched all-rounder.");
  });

  it("knows who is new to a side from their answers", () => {
    const who = (o: Partial<AssessmentAnswers>) => newToSides({ ...BASE_ANSWERS, background: "general", ...o });
    assert.deepEqual(who({}), { lifting: false, running: false });
    assert.deepEqual(who({ trainingYears: "u1" }), { lifting: true, running: true });
    assert.deepEqual(who({ trainingYears: "u1", background: "strength" }), { lifting: false, running: true });
    assert.deepEqual(who({ trainingYears: "u1", background: "running" }), { lifting: true, running: false });
    assert.deepEqual(who({ strengthSessions: 0 }), { lifting: true, running: false });
    assert.deepEqual(who({ enduranceSessions: 0, weeklyRunVolume: "none" }), { lifting: false, running: true });
    assert.deepEqual(who({ strengthSessions: 0, consistency: "returning" }), { lifting: false, running: false });
    assert.deepEqual(who({ strengthSessions: 0, background: "returning" }), { lifting: false, running: false });
    assert.doesNotMatch(JSON.stringify(modelFacts(factsFor("e"))), /newTo/, "never sent to the model");
  });

  it("is what every stored report and the preview show", () => {
    for (const id of SAMPLE_IDS) assert.equal(sampleResult(id).aiText.summaryLead, summaryLeadFor(factsFor(id).scores, factsFor(id).athlete.newTo), id);
    assert.equal(sampleResult("a").aiText.summaryLead, "A near-elite all-rounder.");
    assert.equal(sampleResult("e").aiText.summaryLead, "A lifter who is newer to running.");
  });
});

// ---- The storyline ----------------------------------------------------------------

describe("the storyline", () => {
  it("counts any change in a weekly session count", () => {
    assert.equal(hasSessionChange({ now: 6, plan: 3 }), true);
    assert.equal(hasSessionChange({ now: 5, plan: 4 }), true);
    assert.equal(hasSessionChange({ now: 2, plan: 4 }), true);
    assert.equal(hasSessionChange({ now: 3, plan: 3 }), false);
  });

  it("picks at most two insights, in the agreed order, for every sample", () => {
    const kinds = (id: SampleId) => factsFor(id).storyline.map((s) => s.kind);
    assert.deepEqual(kinds("a"), ["score_lever", "running_volume"]);
    assert.deepEqual(kinds("b"), ["session_change", "score_lever"]);
    assert.deepEqual(kinds("c"), ["session_change"]);
    assert.deepEqual(kinds("d"), ["running_volume"]);
    assert.deepEqual(kinds("e"), ["safety", "session_change"]);
    assert.deepEqual(kinds("f"), ["running_volume"]);
    assert.deepEqual(factsFor("e").storyline[0], { kind: "safety", recoveryLimited: false, runWalk: true });
    assert.deepEqual(factsFor("b").storyline[0], { kind: "session_change", lifting: { now: 4, plan: 2 }, running: null });
  });

  it("keeps every insight for the model, in the same order, the template's two first", () => {
    const kinds = (id: SampleId) => factsFor(id).allInsights.map((s) => s.kind);
    assert.deepEqual(kinds("b"), ["session_change", "score_lever", "running_volume"]);
    assert.deepEqual(kinds("e"), ["safety", "session_change", "structure"]);
    for (const id of SAMPLE_IDS) {
      const f = factsFor(id);
      assert.deepEqual(f.allInsights.slice(0, 2), f.storyline, id);
    }
  });

  it("puts safety first, then a big session change, then the score lever, then volume, then structure", () => {
    const base = factsFor("a");
    const all = variant(
      base,
      { runWalk: true, runningAtStart: "more_than_now" },
      {
        insights: {
          ...base.insights,
          structure: "no_consistent_plan",
          sessionChange: { lifting: { now: 6, plan: 3, change: "fewer" }, running: { now: 3, plan: 3, change: "same" } },
        },
      },
    );
    assert.deepEqual(all.storyline.map((s) => s.kind), ["safety", "session_change"]);
    const noSafety = variant(all, { runWalk: false });
    assert.deepEqual(noSafety.storyline.map((s) => s.kind), ["session_change", "score_lever"]);
    const late = variant(noSafety, {}, { insights: { ...noSafety.insights, goalVsScore: null, sessionChange: base.insights.sessionChange } });
    assert.deepEqual(late.storyline.map((s) => s.kind), ["running_volume", "structure"]);
    assert.deepEqual(variant(late, { runningAtStart: "about_the_same" }).storyline.map((s) => s.kind), ["structure"]);
  });

  it("says the goal matches the leading side only when nothing else was picked", () => {
    const c = factsFor("c"); // endurance goal, endurance far ahead
    const quiet = variant(c, {}, { insights: { ...c.insights, sessionChange: { lifting: { now: 2, plan: 2, change: "same" }, running: { now: 4, plan: 4, change: "same" } } } });
    assert.deepEqual(quiet.storyline, [{ kind: "goal_matches_lead", side: "running" }]);
    assert.deepEqual(c.storyline.map((s) => s.kind), ["session_change"], "something else was picked");
    const b = factsFor("b"); // strength goal, strength ahead, but a session change and the score lever
    assert.ok(!b.storyline.some((s) => s.kind === "goal_matches_lead"));
    const notGoal = variant(quiet, { chosenBecause: "lower_side" });
    assert.deepEqual(notGoal.storyline, []);
    const otherSide = variant(quiet, { builds: "lifting" });
    assert.deepEqual(otherSide.storyline, [], "the goal is on the trailing side");
    const t = writeTemplateText(quiet);
    assert.match(t.why!, /Your running is both your strength and your goal, so this block sharpens it further\./);
    assert.ok(validateAiText(textOf(t), quiet).ok);
  });
});

// ---- What the model is sent -------------------------------------------------------

describe("what the model is sent", () => {
  it("is the goal, the focus, which side leads, sessions now, every insight and the citable numbers: nothing else", () => {
    for (const id of SAMPLE_IDS) {
      const f = factsFor(id);
      const sent = JSON.parse(buildAiTextInput(f).user.replace(/^FACTS:\n/, ""));
      assert.deepEqual(Object.keys(sent).sort(), ["citableNumbers", "focus", "goal", "now", "scores", "storyline"], id);
      assert.deepEqual(Object.keys(sent.scores).sort(), ["gap", "leadingSide", "trailingSide"], id);
      assert.deepEqual(sent.now, { liftSessions: f.athlete.currentLiftSessions, runSessions: f.athlete.currentRunSessions }, id);
      assert.deepEqual(sent.storyline, f.allInsights, id);
      const json = JSON.stringify(sent);
      for (const gone of ["experience", "programming", "mainConstraint", "background", "trainingYears", "timeline", "phases", "runKinds", "Percentile", "years", "Weeks 1", "sleep", "stress", "consistency", "sessionDuration", "age"]) {
        assert.ok(!json.includes(gone), `${id}: ${gone}`);
      }
      assert.doesNotMatch(json, /\b(?:kg|lb|lbs|km|mi|miles?)\b|\d:\d\d|hybridScore|"hq"|Index|tier|archetype/i, id);
    }
  });

  it("says time limited the plan only when time is the constraint and it cut the sessions", () => {
    const base = factsFor("a");
    assert.equal("timeLimited" in modelFacts(base).focus, false);
    assert.equal("timeLimited" in modelFacts(variant(base, { limitedBy: ["time"] })).focus, false);
    assert.equal(modelFacts(variant(base, { limitedBy: ["time"], sessionsCapped: true })).focus.timeLimited, true);
  });

  it("lists as citable exactly the numbers it sends, and the plan's eight weeks", () => {
    assert.deepEqual(factsFor("b").citableNumbers, [2, 4, 8]);
    assert.deepEqual(factsFor("e").citableNumbers, [0, 1, 2, 3, 8]);
    for (const id of SAMPLE_IDS) {
      const nums = new Set<number>([8]);
      for (const m of buildAiTextInput(factsFor(id)).user.replace(/"citableNumbers"[\s\S]*$/, "").matchAll(/\d+/g)) nums.add(Number(m[0]));
      assert.deepEqual(factsFor(id).citableNumbers, [...nums].sort((x, y) => x - y), id);
    }
  });

  it("says nothing about an injury, and an older order's free text never reaches the facts or the request", async () => {
    const e = factsFor("e");
    assert.equal(SAMPLE_ATHLETES.e.spec.answers!.mainConstraint, "injury", "fixture: e chose the injury answer");
    const { system, user } = buildAiTextInput(e);
    assert.doesNotMatch(user, /injur|limitation|constraint|pain/i);
    assert.doesNotMatch(system, /injuryNote|holdingBack/);

    // The real path: a stored snapshot with both free-text answers, through prepareBlueprint and the request.
    const answers = { ...validAnswers(), mainConstraint: "injury", ...FREE_TEXT } as Partial<AssessmentAnswers>;
    const sold = { ...frozenSnapshot(rawBenchmark()), answers };
    const snapshot = readStoredSnapshot(1, JSON.parse(JSON.stringify(sold)))!;
    assert.ok(snapshot, "an order sold with both notes is still readable");
    const client = createClient("https://stub-project.supabase.co", "stub-service-role", { auth: { persistSession: false, autoRefreshToken: false } });
    const b = fakeBackend({ modelText: MODEL_REPLY });
    try {
      const prepared = await prepareBlueprint(snapshot, createSupabaseScoreRepository(client));
      assert.ok(prepared.ok);
      assert.doesNotMatch(JSON.stringify(prepared.prepared.facts), /injur/i);
      const written = await writeAiText(prepared.prepared, { apiKey: "stub-openai", settings: aiTextModelSettings(undefined) });
      assert.ok(written.ok, JSON.stringify(written));
      const sent = JSON.stringify(b.state.openaiBody);
      // The same request, word for word, as for someone who chose another limiter.
      const other = await prepareBlueprint({ ...snapshot, answers: { ...snapshot.answers, mainConstraint: "unsure" } }, createSupabaseScoreRepository(client));
      assert.ok(other.ok);
      assert.deepEqual(Object.keys(modelFacts(prepared.prepared.facts)), Object.keys(modelFacts(other.prepared.facts)));
      const kept = JSON.stringify(prepared.prepared);
      for (const word of FREE_WORDS) {
        assert.ok(!sent.includes(word), `request: ${word}`);
        assert.ok(!kept.includes(word), `stored report: ${word}`);
      }
    } finally {
      b.restore();
    }
  });

  it("reads running against now in words", () => {
    const expected: Record<SampleId, RunningVsNow> = {
      a: "less_than_now", b: "less_than_now", c: "about_the_same", d: "less_than_now", e: "new_to_running", f: "less_than_now",
    };
    for (const id of SAMPLE_IDS) assert.equal(factsFor(id).plan.runningAtStart, expected[id], id);
  });
});

// ---- The prompt -------------------------------------------------------------------

describe("the prompt", () => {
  it("is version bp-v3.1 and asks for one passage of three or four paragraphs only", () => {
    assert.equal(AI_TEXT_PROMPT_VERSION, "bp-v3.1");
    assert.deepEqual(AI_TEXT_JSON_SCHEMA.required, ["paragraphs"]);
    assert.deepEqual(Object.keys(AI_TEXT_JSON_SCHEMA.properties), ["paragraphs"]);
    assert.equal(AI_TEXT_JSON_SCHEMA.additionalProperties, false);
    const L = OPENING_LIMITS;
    assert.ok(AI_TEXT_SYSTEM_PROMPT.includes(`Write ${L.paragraphs.min} or ${L.paragraphs.max} short paragraphs, ${L.words.min} to ${L.words.max} words in all, each paragraph ${L.paragraphWords.min} to ${L.paragraphWords.max} words`));
    assert.ok(AI_TEXT_SYSTEM_PROMPT.includes(`Never use these words or phrases: ${BANNED_PHRASES.join(", ")}.`));
    assert.match(AI_TEXT_SYSTEM_PROMPT, /Do not mention injury, pain or any limitation\. Strendex shows its own note about that\./);
    assert.doesNotMatch(AI_TEXT_SYSTEM_PROMPT, /summaryLead/);
  });

  it("asks for the four parts, and for no padding", () => {
    for (const part of ["1. Where they stand", "2. What is holding the other side back", "3. What these eight weeks do about it", "4. What it should feel like and what to watch for"]) {
      assert.ok(AI_TEXT_SYSTEM_PROMPT.includes(part), part);
    }
    assert.match(AI_TEXT_SYSTEM_PROMPT, /a shorter passage is better than padding/);
  });

  it("gives the week's split and the insights as reasons to use, and no others", () => {
    assert.match(AI_TEXT_SYSTEM_PROMPT, /how they train now \(FACTS\.now\) against the plan \(FACTS\.focus\), and the storyline insights, are real reasons, and they are yours to use/);
    assert.match(AI_TEXT_SYSTEM_PROMPT, /say plainly what they mean for this athlete/);
    assert.match(AI_TEXT_SYSTEM_PROMPT, /Those are your only reasons\./);
  });

  it("bans talk of what it does not know, and stock lines", () => {
    assert.match(AI_TEXT_SYSTEM_PROMPT, /Never write about what you do not know, what FACTS leave out, or what cannot be explained, and never say that you are not guessing or inventing anything\./);
    for (const line of ["builds on the side that already leads", "close the gap", "the direction this block is working toward", "feel more manageable", "the prescribed work"]) {
      assert.ok(AI_TEXT_SYSTEM_PROMPT.includes(line), line);
    }
    assert.match(AI_TEXT_SYSTEM_PROMPT, /Write every line fresh from this athlete's FACTS, so that no two athletes read the same\./);
  });

  it("forbids reasons the facts do not give, and any comment on the reader's body", () => {
    assert.match(AI_TEXT_SYSTEM_PROMPT, /sleep, stress, diet, age, body, experience, years of training, background, session length, how consistent they are/);
    assert.match(AI_TEXT_SYSTEM_PROMPT, /Never comment on their body, frame, build, weight, size or physique/);
    assert.match(AI_TEXT_SYSTEM_PROMPT, /choose exercises/);
    assert.match(AI_TEXT_SYSTEM_PROMPT, /Do not name any exercise except FACTS\.focus\.priorityLift/);
  });

  it("shows one example for each kind of athlete, whole, and none of the owner's approved passages", () => {
    assert.deepEqual(OPENING_STYLE_EXAMPLES.map((e) => e.type), ["strength-dominant", "endurance-dominant", "balanced"]);
    for (const e of OPENING_STYLE_EXAMPLES) assert.ok(AI_TEXT_SYSTEM_PROMPT.includes(e.paragraphs.join("\n\n")), e.type);
    assert.match(AI_TEXT_SYSTEM_PROMPT, /Example A \(strength-dominant\)[\s\S]*Example B \(endurance-dominant\)[\s\S]*Example C \(balanced\)/);
    for (const id of ["b", "e"] as const) {
      for (const p of APPROVED_OPENINGS[id]!) assert.ok(!AI_TEXT_SYSTEM_PROMPT.includes(p.slice(0, 60)), `${id} is not shown: the model would copy it`);
    }
  });

  it("each example passes the validator, for facts matching its situation", () => {
    const [A, B, C] = OPENING_STYLE_EXAMPLES;
    const b0 = factsFor("b");
    const factsA = withStory(
      b0,
      [
        { kind: "session_change", lifting: { now: 5, plan: 3 }, running: { now: 1, plan: 2 } },
        { kind: "score_lever", planFollows: "goal", lever: "running" },
      ],
      {
        athlete: { ...b0.athlete, currentLiftSessions: 5, currentRunSessions: 1 },
        scores: { leadingSide: "strength", trailingSide: "endurance", strengthPercentile: 95, endurancePercentile: 50 },
        insights: { ...b0.insights, gap: "far", goalVsScore: { planFollows: "goal", biggestScoreLever: "running" } },
      },
      { daysAvailable: 5, liftSessions: 3, runSessions: 2, priorityLift: "deadlift", builds: "lifting", holdsSteady: "running", chosenBecause: "goal" },
    );
    const c0 = factsFor("c");
    const factsB = withStory(
      c0,
      [{ kind: "session_change", lifting: { now: 0, plan: 1 }, running: { now: 6, plan: 5 } }],
      { athlete: { ...c0.athlete, currentLiftSessions: 0, currentRunSessions: 6 }, insights: { ...c0.insights, gap: "far" } },
      { daysAvailable: 6, liftSessions: 1, runSessions: 5, priorityLift: null, builds: "running", holdsSteady: "lifting", chosenBecause: "goal" },
    );
    const a0 = factsFor("a");
    const factsC = withStory(
      a0,
      [
        { kind: "score_lever", planFollows: "close_profile", lever: "lifting" },
        { kind: "running_volume", vsNow: "more_than_now" },
      ],
      {
        athlete: { ...a0.athlete, goal: "Raise my Hybrid Score", currentLiftSessions: 2, currentRunSessions: 2 },
        insights: { ...a0.insights, goalVsScore: { planFollows: "close_profile", biggestScoreLever: "lifting" } },
      },
      { daysAvailable: 4, liftSessions: 2, runSessions: 2, priorityLift: null, builds: "both", holdsSteady: "nothing", chosenBecause: "close_profile" },
    );
    assert.equal(factsC.scores.leadingSide, "balanced", "fixture: C is a balanced athlete");
    for (const [example, facts] of [[A, factsA], [B, factsB], [C, factsC]] as const) {
      assert.deepEqual(validateOpening({ paragraphs: example.paragraphs }, facts), { ok: true, paragraphs: [...example.paragraphs] }, example.type);
    }
  });
});

// ---- The validator ----------------------------------------------------------------

describe("the validator", () => {
  const b = factsFor("b"); // strength leads, lifting 4 → 2, running is the lever
  const a = factsFor("a"); // balanced, both is the lever
  const e = factsFor("e"); // injury
  const GOOD = {
    summary: "Your squat comes first twice a week, and your running holds where it is.",
    why: "You were lifting four days a week; two focused squat days with planned jumps should move it further than more volume. Running is what would raise your Hybrid Score most, so a later block could lean that way.",
  };

  it("accepts a good text and every sample's template text", () => {
    assert.deepEqual(validateAiText(GOOD, b), { ok: true, text: GOOD });
    assert.ok(validateAiText(MODEL_TEXT, b).ok);
    assert.ok(validateAiText(MODEL_TEXT, e).ok);
    for (const id of SAMPLE_IDS) assert.deepEqual(validateAiText(textOf(sampleResult(id).aiText), factsFor(id)).ok, true, id);
  });

  it("trims what it keeps", () => {
    const r = validateAiText({ ...GOOD, summary: `  ${GOOD.summary}  ` }, b);
    assert.ok(r.ok && r.text.summary === GOOD.summary);
  });

  const why = (extra: string) => `${GOOD.why} ${extra}`;
  const SHORT_WHY = "You were lifting four days a week; two focused squat days should move it further. Running would raise your Hybrid Score most.";
  const cases: Array<[string, unknown, AiTextErrorCode, AiTextFacts?]> = [
    ["not an object", null, "shape"],
    ["an array", [GOOD], "shape"],
    ["a lead from the model", { ...GOOD, summaryLead: "A strong lifter." }, "shape"],
    ["a missing field", { summary: GOOD.summary }, "shape"],
    ["a non-string field", { ...GOOD, why: 5 }, "shape"],
    ["an empty field", { ...GOOD, summary: "   " }, "shape"],
    ["markdown", { ...GOOD, summary: "Your **squat** comes first twice a week, and your running holds steady." }, "formatting"],
    ["a list", { ...GOOD, summary: "- Your squat comes first twice a week, and your running holds steady." }, "formatting"],
    ["a line break", { ...GOOD, why: GOOD.why.replace(". Running", ".\nRunning") }, "formatting"],
    ["an emoji", { ...GOOD, summary: "Your squat comes first twice a week, and your running holds steady 💪." }, "formatting"],
    ["quotation marks", { ...GOOD, summary: 'Your "squat" comes first twice a week, and your running holds steady.' }, "formatting"],
    ["a question", { ...GOOD, summary: "Ready for your squat to come first twice a week this block?" }, "question_or_exclamation"],
    ["an exclamation", { ...GOOD, summary: "Your squat comes first twice a week, and your running holds steady!" }, "question_or_exclamation"],
    ["a summary of 7 words", { ...GOOD, summary: "Your squat comes first, running holds steady." }, "length_summary"],
    ["a summary of 21 words", { ...GOOD, summary: "Your squat comes first twice a week, and your running holds right where it is for the whole of this block." }, "length_summary"],
    ["a why of 24 words", { ...GOOD, why: SHORT_WHY }, "length_why"],
    ["a why of 56 words", { ...GOOD, why: why("Lifting four days a week left little time to recover between the heavy squat days, so the extra sessions cost more than they gave.") }, "length_why"],
    ["a summary without a full stop", { ...GOOD, summary: "Your squat comes first twice a week, and your running holds where it is" }, "sentences"],
    ["a two-sentence summary", { ...GOOD, summary: "Your squat comes first twice a week. Your running holds where it is." }, "sentences"],
    ["a one-sentence why", { ...GOOD, why: "You were lifting four days a week, and two focused squat days with planned jumps should move it further than more volume while running holds steady." }, "sentences"],
    ["a four-sentence why", { ...GOOD, why: "Your squat comes first in every lifting session. You were lifting four days a week before. Two focused days should move it further than more. Running would raise your Hybrid Score most." }, "sentences"],
    ["restated answers", { ...GOOD, why: why("You already follow a plan.") }, "banned_phrase"],
    ["the old name", { ...GOOD, summary: "Your squat comes first twice a week and your HQ Score rises steadily." }, "banned_phrase"],
    ["a template id", { ...GOOD, why: why("It is strength_focus.") }, "internal_terms"],
    ["an internal index", { ...GOOD, why: why("It uses an endurance index.") }, "internal_terms"],
    ["a reference to the facts", { ...GOOD, why: why("The FACTS say so.") }, "internal_terms"],
    ["a diagnosis", { ...GOOD, why: why("We cannot diagnose it.") }, "medical_claim"],
    ["a named condition", { ...GOOD, why: why("Mind any tendinitis.") }, "medical_claim"],
    ["healing", { ...GOOD, why: why("Rest helps you heal.") }, "medical_claim"],
    ["treatment", { ...GOOD, why: why("It is no treatment.") }, "medical_claim"],
    ["injury prevention", { ...GOOD, why: why("It prevents injury.") }, "medical_claim"],
    ["injury-proofing", { ...GOOD, why: why("It is injury-proof.") }, "medical_claim"],
    ["risk reduction", { ...GOOD, why: why("It will reduce the risk of injury.") }, "medical_claim"],
    ["an injury", { ...GOOD, why: why("It respects your injury.") }, "mentions_injury"],
    ["a false claim to work around an injury, even for someone who has one", { ...MODEL_TEXT, why: "The week follows your goal and the time you have, and it works around your injury or limitation. Go gently and keep every session easy enough that you finish it feeling fresh." }, "mentions_injury", e],
    ["the same with a referral", { ...MODEL_TEXT, why: "The week follows your goal and the time you have, and it works around your injury or limitation. A doctor or physiotherapist can tell you more about it before you start the plan." }, "mentions_injury", e],
    ["a distance", { ...GOOD, why: why("Run 24 km.") }, "units_or_paces"],
    ["a citable number as a distance", { ...GOOD, why: why("Run 4 km.") }, "units_or_paces"],
    ["a weight", { ...GOOD, summary: "Your squat comes first twice a week, aimed at 140 kg, with running steady." }, "units_or_paces"],
    ["a pace", { ...GOOD, why: why("Run at 5:30.") }, "units_or_paces"],
    ["a percentage", { ...GOOD, why: why("Lift 4% more.") }, "units_or_paces"],
    ["a percentile", { ...GOOD, why: why("You sit near the 90th percentile.") }, "units_or_paces"],
    ["minutes", { ...GOOD, why: why("Run 2 minutes.") }, "units_or_paces"],
    ["an invented count", { ...GOOD, why: why("Add 9 sessions.") }, "invented_number"],
    ["an invented count in words", { ...GOOD, why: why("Add nine sessions.") }, "invented_number"],
    ["a number not sent", { ...GOOD, why: why("Train for 7 weeks.") }, "invented_number"],
    ["the leading side called behind", { ...GOOD, why: why("Your lifting is behind.") }, "score_mismatch"],
    ["the leading side called weaker", { ...GOOD, why: why("Your lifting is weaker.") }, "score_mismatch"],
    ["most room in the leading side", { ...GOOD, why: why("Lifting has the most room.") }, "score_mismatch"],
    ["the trailing side called ahead", { ...GOOD, summary: "Your running is ahead of your lifting, and your squat comes first twice a week." }, "score_mismatch"],
    ["a side called weak", { ...GOOD, why: why("Running is your weak side.") }, "score_mismatch"],
    ["a lead when balanced", { summary: "Your lifting leads your running, and your bench comes first each week.", why: "You are close to even, so the quickest way up is to build both instead of chasing one. Building both is what would raise your Hybrid Score most, so a later block could lean that way." }, "score_mismatch", a],
    ["most room in a side that is not the lever", { summary: "Lifting and running build together, in small steps each week.", why: "You are close to even, so both build together. Running has the most room, so it could lead a later block once this one is done." }, "score_mismatch", variant(a, {}, { insights: { ...a.insights, goalVsScore: { planFollows: "goal", biggestScoreLever: "lifting" } } })],
    ["a why that repeats the summary", { ...GOOD, why: why("Your running holds where it is.") }, "repeats_summary"],
  ];
  for (const [label, value, code, facts] of cases) {
    it(`refuses ${label}: ${code}`, () => {
      assert.deepEqual(validateAiText(value, facts ?? b), { ok: false, error: code });
    });
  }

  it("refuses every banned phrase, and its longer forms", () => {
    for (const phrase of BANNED_PHRASES) {
      assert.deepEqual(validateAiText({ ...GOOD, why: why(`Not ${phrase}.`) }, b), { ok: false, error: "banned_phrase" }, phrase);
    }
    for (const form of ["unlocks", "guaranteed", "transformation", "journeys", "Game changer", "profiles", "foundations", "Neither side", "held steady"]) {
      assert.deepEqual(validateAiText({ ...GOOD, why: why(`Not a ${form}.`) }, b), { ok: false, error: "banned_phrase" }, form);
    }
  });

  it("finds a shared run of five words, ignoring case and punctuation, and nothing shorter", () => {
    assert.equal(sharesRun("Your running holds where it is.", "and YOUR running, holds where it is"), true);
    assert.equal(sharesRun("Your running holds where it is.", "Your running holds steady here."), false);
  });

  it("refuses with fixed, content-free codes only", () => {
    for (const code of AI_TEXT_ERROR_CODES) assert.match(code, /^[a-z_]+$/);
  });

  // The template's checks; the opening passage has its own (below), and
  // together they use every code.
  it("has a case for every code it can give", () => {
    const opening = new Set<AiTextErrorCode>(["paragraphs", "length_opening", "unsupported_cause", "mentions_body", "rule_narration"]);
    assert.deepEqual(new Set(cases.map(([, , code]) => code)), new Set(AI_TEXT_ERROR_CODES.filter((c) => !opening.has(c))));
  });
});

// ---- The opening passage ----------------------------------------------------------

describe("the opening passage validator", () => {
  const b = factsFor("b"); // strength goal, lifting 4 → 2, running is the lever; no structure insight
  const e = factsFor("e"); // injury, run/walk, trained without a consistent plan
  const EX_B = APPROVED_OPENINGS.b!;
  const EX_E = APPROVED_OPENINGS.e!;
  const GOOD = [...EX_B];
  /** GOOD with the second paragraph's last sentence replaced: lengths stay valid. */
  const LAST_B2 = "Running has been the side that fits around the lifting, and it has never had room to move.";
  const claim = (sentence: string) => ({ paragraphs: GOOD.map((p, i) => (i === 1 ? p.replace(LAST_B2, sentence) : p)) });
  const words = (t: string) => t.split(/\s+/).filter(Boolean).length;

  it("the fixture keeps the passage inside every limit", () => {
    assert.ok(GOOD[1].endsWith(LAST_B2));
    const n = words(GOOD.join(" "));
    assert.ok(n >= OPENING_LIMITS.words.min && n <= OPENING_LIMITS.words.max, String(n));
  });

  it("accepts both approved passages for the athletes they were written for, and the harness passage for every sample", () => {
    assert.deepEqual(validateOpening({ paragraphs: EX_B }, b), { ok: true, paragraphs: [...EX_B] });
    assert.deepEqual(validateOpening({ paragraphs: EX_E }, e), { ok: true, paragraphs: [...EX_E] });
    for (const id of SAMPLE_IDS) assert.ok(validateOpening(MODEL_REPLY, factsFor(id)).ok, id);
  });

  it("trims each paragraph it keeps", () => {
    const r = validateOpening({ paragraphs: GOOD.map((p) => `  ${p} `) }, b);
    assert.ok(r.ok && r.paragraphs[0] === GOOD[0]);
  });

  it("accepts a reason read from the facts: the week's split", () => {
    assert.ok(validateOpening(claim("Running fits around four lifting days, so it has never been the priority."), b).ok);
  });

  it("allows talk of a consistent plan only with the structure insight", () => {
    const text = claim("You have been training without a consistent plan, so running never had a place of its own.");
    assert.deepEqual(validateOpening(text, b), { ok: false, error: "unsupported_cause" });
    const withStructure = withStory(b, [...b.allInsights, { kind: "structure", now: "no_consistent_plan" }]);
    assert.ok(validateOpening(text, withStructure).ok);
  });

  it("allows the goal's own body words for that goal only", () => {
    const text = { paragraphs: GOOD.map((p, i) => (i === 0 ? p.replace("With strength as your goal", "With losing body fat as your goal") : p)) };
    const fatLoss = variant(b, {}, { athlete: { ...b.athlete, goal: "Lose body fat while preserving performance" } });
    assert.ok(validateOpening(text, fatLoss).ok);
    assert.deepEqual(validateOpening(text, b), { ok: false, error: "mentions_body" });
    assert.equal(mentionsBody("Building muscle while your running holds is the goal.", "Build muscle while maintaining endurance"), false);
    assert.equal(mentionsBody("Your muscles will grow while your running holds.", "Build muscle while maintaining endurance"), true, "a comment, not the goal");
    assert.equal(mentionsBody("Losing body fat while your running holds is the goal.", "Improve strength"), true);
    assert.equal(mentionsBody("Your frame suits it.", "Lose body fat while preserving performance"), true, "only the goal's words");
  });

  it("does not mistake ordinary training words for the body", () => {
    for (const t of [
      "The plan builds your running week by week.",
      "A later block could lean that way.",
      "Running starts a little lighter than now.",
      "The heavy work should move well.",
      "You will figure out the rhythm in the first weeks.",
      "Each week asks a little more than the last.",
    ]) assert.equal(mentionsBody(t, b.athlete.goal), false, t);
  });

  const BODY = [
    "Your frame carries a lot of muscle, which makes every run harder work than it should be.",
    "You are built for heavy work rather than distance, and that shows in every session you do.",
    "A bigger body takes longer to recover from running than it does from lifting each week.",
    "Your build suits the bar more than the road, and the plan accepts that for this block.",
    "Your weight makes running feel harder than it needs to be in the early weeks of the block.",
    "You are naturally strong, so the lifting comes easily while the running does not.",
    "Some people are simply gifted at lifting, and you are clearly one of them.",
    "Your physique says lifter, and the running has never had to catch up before now.",
    "Dropping weight would make your running feel easier as the weeks go on.",
    "Your legs carry more muscle than a runner's, so the runs feel heavy for now.",
    "Genetics put you on the strength side, and the plan works with that instead of against it.",
    "You're heavier than most runners, so the running asks more of you than it seems.",
    "Being tall and muscular means the running will always feel like hard work.",
  ];
  for (const sentence of BODY) {
    it(`refuses a comment on the reader's body: ${sentence.slice(0, 48)}…`, () => {
      assert.deepEqual(validateOpening(claim(sentence), b), { ok: false, error: "mentions_body" });
    });
  }

  const CAUSES = [
    "Your running has stalled because you skip runs when the lifting gets in the way.",
    "Short sleep has been holding your running back between the hard sessions.",
    "After years of lifting, the heavy work comes far more easily than the running does.",
    "Your running has been inconsistent, so it never had the chance to build.",
    "Short sessions have left your running no room to get past the easy days.",
    "Writing your own program has meant that running always came last in the week.",
    "As a beginner, you will find the running feels hard for a while yet.",
    "Stress outside training has made the running harder to keep going.",
    "Your diet has not been set up for the running you want to do.",
    "At your age, recovery between hard runs takes a little longer than it used to.",
    "Your limited recovery means the running has had to stay easy until now.",
    "A busy week has squeezed your running into whatever is left over.",
    "With your experience, the lifting has always come first and the running second.",
  ];
  for (const sentence of CAUSES) {
    it(`refuses a reason the facts never gave: ${sentence.slice(0, 48)}…`, () => {
      assert.deepEqual(validateOpening(claim(sentence), b), { ok: false, error: "unsupported_cause" });
    });
  }

  it("allows time and recovery talk only when the facts say so", () => {
    const busy = "A busy week has squeezed your running into whatever is left over.";
    assert.equal(claimsUnsupportedCause(busy, b), true);
    assert.equal(claimsUnsupportedCause(busy, variant(b, { limitedBy: ["time"], sessionsCapped: true })), false);
    const recovery = "Your limited recovery means the running has had to stay easy until now.";
    assert.equal(claimsUnsupportedCause(recovery, b), true);
    assert.equal(claimsUnsupportedCause(recovery, withStory(b, [{ kind: "safety", recoveryLimited: true, runWalk: false }])), false);
  });

  it("lets through exactly the harmless phrases a real run used, and nothing near them", () => {
    // Found in real replies (bp-v3.0, 2026-12-19) and refused then.
    assert.ok(validateOpening(claim("Expect the walking to be part of the work, not something to skip."), b).ok);
    assert.ok(validateOpening(claim("Treat the walking as part of the work, and let the weeks add up."), b).ok);
    assert.ok(validateOpening(claim("Running keeps its place while your lifting stays consistent from week to week."), b).ok);
    assert.ok(validateOpening(claim("That split is consistent with the way your lifting leads your running."), b).ok);
    // Still refused: the same words used any other way.
    for (const [sentence, code] of [
      ["You skip runs when the lifting gets in the way, so running has stalled.", "unsupported_cause"],
      ["Expect to want to skip the walking at first, and keep it in anyway.", "unsupported_cause"],
      ["Your running has never been consistent, so it never had a chance to build.", "unsupported_cause"],
      ["Consistent training has been missing, and the plan gives it a place.", "unsupported_cause"],
      ["Treat each run as part of the work, and let the weeks add up.", "medical_claim"],
      ["This is no treatment, only a plan to follow from week to week.", "medical_claim"],
      ["Treat your knee gently and let the weeks add up as they should.", "medical_claim"],
    ] as const) {
      assert.deepEqual(validateOpening(claim(sentence), b), { ok: false, error: code }, sentence);
    }
  });

  const NARRATION = [
    "There is no need to invent a reason for it, so the plan simply follows your goal.",
    "That split alone does not explain the gap between your lifting and your running.",
    "The session counts do not fully explain why your running trails your lifting.",
    "That split gives lifting more sessions, but it does not establish why running trails.",
    "Your week doesn't explain the gap, so this block simply follows your goal.",
  ];
  for (const sentence of NARRATION) {
    it(`refuses the model talking about its rules: ${sentence.slice(0, 48)}…`, () => {
      assert.deepEqual(validateOpening(claim(sentence), b), { ok: false, error: "rule_narration" });
    });
  }

  const many = (n: number, text: string) => Array.from({ length: n }, () => text);
  const P30 = "The plan gives your week a clear shape, with each session doing one job, so the work adds up from one week to the next without any guesswork at all.";
  const cases: Array<[string, unknown, AiTextErrorCode, AiTextFacts?]> = [
    ["not an object", null, "shape"],
    ["the old two fields", MODEL_TEXT, "shape"],
    ["a string instead of paragraphs", { paragraphs: GOOD.join(" ") }, "shape"],
    ["an extra field", { paragraphs: GOOD, summary: "x" }, "shape"],
    ["an empty paragraph", { paragraphs: [...GOOD.slice(0, 3), "  "] }, "shape"],
    ["two paragraphs", { paragraphs: GOOD.slice(0, 2) }, "paragraphs"],
    ["five paragraphs", { paragraphs: [...GOOD, P30] }, "paragraphs"],
    ["a paragraph under twenty words", { paragraphs: [...GOOD.slice(0, 3), "That is deliberate, and it is how the block is meant to feel."] }, "length_opening"],
    ["a paragraph over ninety words", { paragraphs: [...GOOD.slice(0, 3), `${P30} ${P30} ${P30} ${P30}`] }, "length_opening"],
    ["under a hundred and fifty words in all", { paragraphs: many(3, P30) }, "length_opening"],
    ["over two hundred and forty words in all", { paragraphs: [...GOOD.slice(0, 3), `${P30} ${P30} ${P30}`] }, "length_opening"],
    ["a line break", { paragraphs: GOOD.map((p, i) => (i === 0 ? p.replace(". With", ".\nWith") : p)) }, "formatting"],
    ["markdown", claim("Running has been the **side** that fits around the lifting, and it has never had room."), "formatting"],
    ["quotation marks", claim('Running has been the "side" that fits around the lifting, and it has never had room.'), "formatting"],
    ["a question", claim("Why has running been the side that fits around the lifting all this time?"), "question_or_exclamation"],
    ["a paragraph without a full stop", { paragraphs: GOOD.map((p, i) => (i === 3 ? p.replace(/\.$/, "") : p)) }, "sentences"],
    ["a banned phrase", claim("Running has been the side that fits around the lifting, and this block will unlock it."), "banned_phrase"],
    ["an internal term", claim("Running has been the side that fits around the lifting, as strength_focus shows."), "internal_terms"],
    ["a medical claim", claim("Running has been the side that fits around the lifting, and easy runs help you heal."), "medical_claim"],
    ["an injury", claim("Running has been the side that fits around the lifting, and the plan respects your injury."), "mentions_injury"],
    ["a distance", claim("Running has been the side that fits around the lifting, at about 5 km a week."), "units_or_paces"],
    ["an invented count", claim("Running has been the side that fits around the lifting for nine sessions now."), "invented_number"],
    ["the leading side called behind", claim("Your lifting is behind your running, which is why the lifting gets most of the work."), "score_mismatch"],
    ["the reader's body", claim(BODY[0]), "mentions_body"],
    ["a cause never given", claim(CAUSES[0]), "unsupported_cause"],
    ["talk about its own rules", claim(NARRATION[0]), "rule_narration"],
  ];
  for (const [label, value, code, facts] of cases) {
    it(`refuses ${label}: ${code}`, () => {
      assert.deepEqual(validateOpening(value, facts ?? b), { ok: false, error: code });
    });
  }

  it("together with the template's cases, every code is used", () => {
    const opening = new Set(cases.map(([, , code]) => code));
    for (const code of ["paragraphs", "length_opening", "unsupported_cause", "mentions_body", "rule_narration"] as const) assert.ok(opening.has(code), code);
  });
});

// ---- The template -----------------------------------------------------------------

describe("the template text", () => {
  it("is what the preview shows for samples a and e", () => {
    assert.deepEqual(sampleResult("a").aiText, {
      summaryLead: "A near-elite all-rounder.",
      summary: "This plan builds your bench press first and keeps your running steady at a level you can recover from.",
      why: "Your main goal is strength, so lifting gets the most work, starting with your bench press. Building both sides together is what would raise your Hybrid Score most, so a later block could lean that way. Your weekly running starts below what you do now, which frees up recovery.",
    });
    assert.deepEqual(sampleResult("e").aiText, {
      summaryLead: "A lifter who is newer to running.",
      summary: "This plan builds your running with run/walk sessions first and keeps your lifting steady alongside it.",
      why: "Your running trails your lifting, so the plan gives it the most work. Runs start as run/walk, so your running builds gently; pace can come later. Running grows from 0 times a week to 2, added gently.",
    });
  });

  it("gives one sentence to each storyline insight after the focus", () => {
    assert.match(sampleResult("b").aiText.why!, /You lift 4 times a week now; 2 focused sessions/);
    assert.match(sampleResult("b").aiText.why!, /Running is what would raise your Hybrid Score most/);
    assert.match(sampleResult("c").aiText.why!, /You run 5 times a week now; 4 runs, each with its own job, leave room to recover\./);
  });

  it("passes the validator for every combination of facts it can be given, and is deterministic", () => {
    let checked = 0;
    for (const id of ["a", "e", "f"] as const) {
      const base = factsFor(id);
      for (const [leadingSide, trailingSide] of [["strength", "endurance"], ["endurance", "strength"], ["balanced", null]] as const) {
        for (const chosenBecause of ["goal", "lower_side", "close_profile", "only_option", "no_scenario"] as const) {
          for (const builds of ["lifting", "running", "both"] as const) {
            for (const runningAtStart of ["less_than_now", "about_the_same", "more_than_now", "new_to_running", "no_running", "set_by_time"] as const) {
              for (const scoreLever of ["running", "both"] as const) {
                for (const limitedBy of [[], ["recovery"], ["time"]] as AiTextFacts["plan"]["limitedBy"][]) {
                  for (const priorityLift of [null, "deadlift"]) {
                    for (const [runWalk, extra] of [[false, 0], [true, 1], [false, 2]] as const) {
                      const gap = leadingSide === "balanced" ? "balanced" : (["slightly", "clearly", "far"] as const)[extra];
                      const holdsSteady = builds === "lifting" ? "running" : builds === "running" ? "lifting" : "nothing";
                      const insights: AiTextFacts["insights"] = {
                        ...base.insights,
                        gap,
                        structure: extra === 1 ? "no_consistent_plan" : "has_a_plan",
                        goalVsScore: extra === 2 ? { planFollows: chosenBecause, biggestScoreLever: scoreLever } : null,
                        sessionChange: {
                          lifting: extra === 1 ? { now: 6, plan: 3, change: "fewer" } : { now: 3, plan: 3, change: "same" },
                          running: extra === 0 ? { now: 1, plan: 4, change: "more" } : extra === 2 ? { now: 5, plan: 2, change: "fewer" } : { now: 2, plan: 2, change: "same" },
                        },
                      };
                      const f = variant(
                        base,
                        { chosenBecause, builds, holdsSteady, runningAtStart, limitedBy, priorityLift, runWalk },
                        { scores: { ...base.scores, leadingSide, trailingSide }, insights },
                      );
                      const text = writeTemplateText(f);
                      const r = validateAiText(textOf(text), f);
                      assert.ok(r.ok, `${JSON.stringify(r)} ${JSON.stringify(text)} ${JSON.stringify(f.storyline)}`);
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
    assert.equal(checked, 29_160);
  });

  it("handles a week of combined sessions and a week with no running", () => {
    const base = factsFor("a");
    for (const plan of [
      { daysAvailable: 2, sessionsPerWeek: 2, liftSessions: 2, runSessions: 2, combinedSessions: 2, restDays: 5 },
      { daysAvailable: 1, sessionsPerWeek: 1, liftSessions: 1, runSessions: 0, restDays: 6, runningAtStart: "no_running" as const },
    ]) {
      const f = variant(base, plan);
      const r = validateAiText(textOf(writeTemplateText(f)), f);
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
    const b = fakeBackend({ openai, modelText: MODEL_REPLY });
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
    it(`${id}: the engine's plan and scores, the code's lead, the model's text, nothing typed by the athlete`, async () => {
      const { report, calls, order } = await generate(id, "ok");
      const sample = sampleResult(id);
      assert.equal(calls, 1);
      assert.deepEqual(report.plan, sample.plan, "every number is the engine's");
      assert.deepEqual([report.computed, report.diagnosis, report.scenarios], [sample.computed, sample.diagnosis, sample.scenarios]);
      assert.deepEqual(report.recoveryAnswers, sample.recoveryAnswers);
      assert.deepEqual(report.aiText, { summaryLead: sample.aiText.summaryLead, summary: null, why: null, opening: MODEL_OPENING });
      assert.deepEqual([report.meta.aiTextSource, report.meta.promptVersion, order.report?.attempts], ["model", AI_TEXT_PROMPT_VERSION, 1]);
      const json = JSON.stringify(report);
      assert.ok(!json.includes("injuryNote") && !json.includes("holdingBack"));
      assert.equal(report.plan.flags.injury, id === "e", "only e chose the injury answer");
      assert.ok(Buffer.byteLength(json) < MAX_REPORT_BYTES, `${Buffer.byteLength(json)} bytes`);
      const html = renderToStaticMarkup(createElement(BlueprintReport, { result: report }));
      assert.ok(html.includes(report.aiText.summaryLead!), "the lead");
      for (const p of MODEL_OPENING) assert.ok(html.includes(p), p.slice(0, 40));
      // The template's why is not shown under its section when the model wrote the passage.
      assert.ok(!html.includes(sample.aiText.why!.slice(0, 40)));
    });

    it(`${id}: when the model gives nothing usable, the stored text is exactly the preview's template text`, async () => {
      const { report, calls } = await generate(id, "bad_report");
      assert.equal(calls, 1, "one call per order: a refused passage means the template");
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
