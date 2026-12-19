// Blueprint v2 text (prompt bp-v2.4): the code-written lead, the storyline,
// what the model is sent, the prompt, the validator's refusals, the template
// fallback, and a v2 report built and stored for every sample athlete with a
// mocked model. No network, no paid call.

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
  AI_TEXT_DONT_EXAMPLE,
  AI_TEXT_JSON_SCHEMA,
  AI_TEXT_PROMPT_VERSION,
  AI_TEXT_STYLE_EXAMPLES,
  AI_TEXT_SYSTEM_PROMPT,
  buildAiTextInput,
} from "../lib/blueprint/aiText/prompt";
import { writeTemplateText } from "../lib/blueprint/aiText/template";
import {
  AI_TEXT_ERROR_CODES,
  AI_TEXT_WORDS,
  BANNED_PHRASES,
  agreesWithScores,
  sharesRun,
  validateAiText,
  type AiTextErrorCode,
} from "../lib/blueprint/aiText/validate";
import { BASE_ANSWERS, SAMPLE_ATHLETES, SAMPLE_IDS, buildAthlete, sampleResult, type SampleId } from "../lib/blueprint/devSample";
import { isBlueprintV2Result } from "../lib/blueprint/reportTypes";
import { MAX_REPORT_BYTES, runGeneration } from "../lib/server/blueprint/delivery";
import { prepareBlueprint, writeAiText } from "../lib/server/blueprint/generateReport";
import { hashBrowserToken } from "../lib/server/payments/browserSession";
import { reserveReviewAttempt } from "../lib/server/reviewCap";
import { createSupabaseScoreRepository } from "../lib/server/scoreRepository";
import { readStoredSnapshot } from "../lib/server/payments/questionnaire";
import { FakeReports, MODEL_TEXT, fakeBackend, frozenSnapshot, rawBenchmark, validAnswers } from "./helpers/blueprint";

function factsFor(id: SampleId): AiTextFacts {
  const { input } = buildAthlete(SAMPLE_ATHLETES[id].spec);
  return aiTextFacts(sampleResult(id).plan, input.diagnosis, input.snapshot.answers);
}

type Base = Omit<AiTextFacts, "storyline" | "citableNumbers">;

/** A copy of `f` with changes, its storyline and citable numbers recomputed. */
function variant(f: AiTextFacts, plan: Partial<AiTextFacts["plan"]> = {}, rest: Partial<Omit<Base, "plan">> = {}): AiTextFacts {
  const { storyline: _s, citableNumbers: _c, ...base } = f;
  void _s;
  void _c;
  return finishFacts({ ...base, ...rest, plan: { ...base.plan, ...plan } });
}

/** Exactly this storyline, with its numbers citable. */
function withStory(f: AiTextFacts, storyline: StoryItem[], rest: Partial<Omit<Base, "plan">> = {}, plan: Partial<AiTextFacts["plan"]> = {}): AiTextFacts {
  const v = variant(f, plan, rest);
  const next = { ...v, storyline };
  const nums = new Set<number>();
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
  it("is the goal, the focus, which side leads, the storyline and the citable numbers: nothing else", () => {
    for (const id of SAMPLE_IDS) {
      const f = factsFor(id);
      const sent = JSON.parse(buildAiTextInput(f).user.replace(/^FACTS:\n/, ""));
      assert.deepEqual(Object.keys(sent).sort(), ["citableNumbers", "focus", "goal", "scores", "storyline"], id);
      assert.deepEqual(Object.keys(sent.scores).sort(), ["gap", "leadingSide", "trailingSide"], id);
      assert.deepEqual(sent.storyline, f.storyline, id);
      const json = JSON.stringify(sent);
      for (const gone of ["experience", "programming", "mainConstraint", "background", "trainingYears", "timeline", "phases", "runKinds", "Percentile", "years", "Weeks 1"]) {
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

  it("lists as citable exactly the numbers it sends", () => {
    assert.deepEqual(factsFor("b").citableNumbers, [2, 4]);
    assert.deepEqual(factsFor("e").citableNumbers, [0, 1, 2, 3]);
    assert.deepEqual(factsFor("c").citableNumbers, [2, 4, 5, 6]);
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
    const b = fakeBackend({ modelText: MODEL_TEXT });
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
  it("is version bp-v2.5 and asks for the summary and why only", () => {
    assert.equal(AI_TEXT_PROMPT_VERSION, "bp-v2.5");
    assert.deepEqual(AI_TEXT_JSON_SCHEMA.required, ["summary", "why"]);
    assert.equal(AI_TEXT_JSON_SCHEMA.additionalProperties, false);
    assert.ok(AI_TEXT_SYSTEM_PROMPT.includes(`Never use these words or phrases: ${BANNED_PHRASES.join(", ")}.`));
    assert.ok(AI_TEXT_SYSTEM_PROMPT.includes(`one sentence, ${AI_TEXT_WORDS.summary.min} to ${AI_TEXT_WORDS.summary.max} words`));
    assert.ok(AI_TEXT_SYSTEM_PROMPT.includes(`two or three sentences, ${AI_TEXT_WORDS.why.min} to ${AI_TEXT_WORDS.why.max} words`));
    assert.match(AI_TEXT_SYSTEM_PROMPT, /One sentence for each storyline insight/);
    assert.match(AI_TEXT_SYSTEM_PROMPT, /No sentence may restate the summary/);
    assert.match(AI_TEXT_SYSTEM_PROMPT, /Do not mention injury, pain or any limitation\. Strendex shows its own note about that\./);
    assert.doesNotMatch(AI_TEXT_SYSTEM_PROMPT, /summaryLead/);
  });

  it("shows the four style examples and the one not to follow", () => {
    assert.equal(AI_TEXT_STYLE_EXAMPLES.length, 4);
    for (const e of AI_TEXT_STYLE_EXAMPLES) {
      for (const t of [e.text.summary, e.text.why]) assert.ok(AI_TEXT_SYSTEM_PROMPT.includes(t), t);
    }
    assert.ok(AI_TEXT_SYSTEM_PROMPT.includes(`Do not write like this: ${AI_TEXT_DONT_EXAMPLE}`));
    assert.match(AI_TEXT_SYSTEM_PROMPT, /Example A\. .*\n.*\n.*\n\nExample B\./);
  });

  it("asks for varied score-lever wording, with three alternatives, and explains goal_matches_lead", () => {
    assert.match(AI_TEXT_SYSTEM_PROMPT, /For score_lever, vary the wording/);
    for (const alt of [
      "running is what would lift your Hybrid Score most, so a later block could lean that way",
      "if you want your score to jump later, running is the lever",
      "running has the most room, which is worth a future block",
    ]) assert.ok(AI_TEXT_SYSTEM_PROMPT.includes(`"${alt}"`), alt);
    assert.match(AI_TEXT_SYSTEM_PROMPT, /goal_matches_lead: .*your running is both your strength and your goal, so this block sharpens it further/);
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

  it("accepts all four style examples, for facts matching their situations", () => {
    const [A, B, C, D] = AI_TEXT_STYLE_EXAMPLES;
    // A: bench priority, strength far ahead, lifting 6 → 3, running is the lever.
    const factsA = withStory(
      factsFor("a"),
      [
        { kind: "session_change", lifting: { now: 6, plan: 3 }, running: null },
        { kind: "score_lever", planFollows: "goal", lever: "running" },
      ],
      {
        scores: { leadingSide: "strength", trailingSide: "endurance", strengthPercentile: 97, endurancePercentile: 60 },
        insights: { ...factsFor("a").insights, gap: "far", goalVsScore: { planFollows: "goal", biggestScoreLever: "running" } },
      },
    );
    // B: endurance far ahead, runs 5 → 4 at about the same volume, two lifts.
    const factsB = withStory(factsFor("c"), [{ kind: "session_change", lifting: null, running: { now: 5, plan: 4 } }]);
    // C: balanced, raise the score, four days, lifting 3 → 2, running is the lever.
    const factsC = withStory(
      factsFor("a"),
      [
        { kind: "session_change", lifting: { now: 3, plan: 2 }, running: null },
        { kind: "score_lever", planFollows: "close_profile", lever: "running" },
      ],
      { insights: { ...factsFor("a").insights, goalVsScore: { planFollows: "close_profile", biggestScoreLever: "running" } } },
      { daysAvailable: 4, liftSessions: 2, runSessions: 2, chosenBecause: "close_profile", builds: "both", holdsSteady: "nothing", priorityLift: null },
    );
    // D: sample e is that athlete.
    for (const [example, facts] of [[A, factsA], [B, factsB], [C, factsC], [D, e]] as const) {
      assert.deepEqual(validateAiText(example.text, facts), { ok: true, text: example.text }, example.situation);
    }
  });

  it("refuses the example of what not to write", () => {
    const why = `${AI_TEXT_DONT_EXAMPLE} Running is what would raise your Hybrid Score most, so a later block could lean that way.`;
    assert.deepEqual(validateAiText({ ...GOOD, why }, b), { ok: false, error: "banned_phrase" });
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
    ["a number no longer sent", { ...GOOD, why: why("Train for 8 weeks.") }, "invented_number"],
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

  it("refuses with fixed, content-free codes only, and every code has a case above", () => {
    for (const code of AI_TEXT_ERROR_CODES) assert.match(code, /^[a-z_]+$/);
    assert.deepEqual(new Set(cases.map(([, , code]) => code)), new Set(AI_TEXT_ERROR_CODES));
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
    const b = fakeBackend({ openai, modelText: MODEL_TEXT });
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
      assert.equal(report.aiText.summaryLead, sample.aiText.summaryLead);
      assert.deepEqual(textOf(report.aiText), MODEL_TEXT);
      assert.deepEqual([report.meta.aiTextSource, report.meta.promptVersion, order.report?.attempts], ["model", AI_TEXT_PROMPT_VERSION, 1]);
      const json = JSON.stringify(report);
      assert.ok(!json.includes("injuryNote") && !json.includes("holdingBack"));
      assert.equal(report.plan.flags.injury, id === "e", "only e chose the injury answer");
      assert.ok(Buffer.byteLength(json) < MAX_REPORT_BYTES, `${Buffer.byteLength(json)} bytes`);
      const html = renderToStaticMarkup(createElement(BlueprintReport, { result: report }));
      assert.ok(html.includes(report.aiText.summaryLead!) && html.includes(report.aiText.summary!));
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
