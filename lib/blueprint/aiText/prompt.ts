// The request for a v2 report's two short texts (prompt version bp-v2.4).
// Pure module, no I/O.
//
// The model writes `summary` and `why`, and nothing else: the summary's bold
// lead is written in code (lead.ts), and every number in the report comes from
// the plan engine. Its input is modelFacts (facts.ts): the goal, the focus,
// which side leads and a storyline of at most two insights.

import { modelFacts, type AiTextFacts } from "./facts";
import { AI_TEXT_WORDS, BANNED_PHRASES } from "./validate";

export const AI_TEXT_PROMPT_VERSION = "bp-v2.4";

const W = AI_TEXT_WORDS;

/**
 * Style references, shown to the model with the situation each was written
 * for. Not to be copied: they show the voice. Each passes validateAiText for
 * facts matching its situation (tests/blueprintAiText.test.ts).
 */
export const AI_TEXT_STYLE_EXAMPLES = [
  {
    situation: "Strength focus, bench priority, strength far ahead. Storyline: lifting from six sessions to three; running is the biggest score lever.",
    text: {
      summary: "Bench comes first three times a week, and your running holds where it is.",
      why: "You were lifting six days without a set plan; three focused days with planned steps should move your bench further than more volume. Running drops a little so you can recover. Running is what would raise your Hybrid Score most, so a later block could lean that way.",
    },
  },
  {
    situation: "Endurance focus, endurance far ahead. Storyline: runs from five a week to four, at about the same volume.",
    text: {
      summary: "Your running keeps building through four sharper sessions, while two short lifts hold your strength.",
      why: "You run about as much as before, but in four sessions instead of five, each with its own job. Fewer, more specific runs leave room to recover between the hard days. Lifting stays light and steady so it supports your running instead of competing with it.",
    },
  },
  {
    situation: "Balanced, goal is to raise the Hybrid Score. Storyline: lifting from three sessions to two; running is the biggest score lever.",
    text: {
      summary: "Lifting and running build together across four days, aimed straight at your Hybrid Score.",
      why: "You're close to even, so the quickest way up is to build both instead of chasing one. Lifting moves from three days to two to make room, so each session counts more. If you want a bigger jump later, running has the most room.",
    },
  },
  {
    situation: "Endurance focus because running is the lower side, beginner. Storyline: safety (injury reported, run/walk start).",
    text: {
      summary: "Your running starts from run/walk and builds week by week, while one lift a week keeps your strength.",
      why: "Running is the side with the most room, so it gets most of the work. Run/walk builds the habit safely; pace can come later. You told us about an injury, so work around anything that aggravates it, and if something hurts, stop and see a doctor or physiotherapist.",
    },
  },
] as const;

/** What not to write: it restates the athlete's answers and says nothing a coach would say. */
export const AI_TEXT_DONT_EXAMPLE =
  "You already follow a structured program after several years of training, so this block provides clear progression to address your programming constraint.";

const EXAMPLES = AI_TEXT_STYLE_EXAMPLES.map(
  (e, i) => `Example ${String.fromCharCode(65 + i)}. ${e.situation}
summary: ${e.text.summary}
why: ${e.text.why}`,
).join("\n\n");

export const AI_TEXT_SYSTEM_PROMPT = `You write two short pieces of text for one athlete's Strendex Performance Blueprint, an eight-week plan for people who both lift and run.

Strendex has already built the whole plan and shows it on the page: every session, weight, distance, pace and score. You do not plan, calculate or change anything. You explain it, like an elite coach who has studied this athlete's numbers: specific, calm, confident.

You receive FACTS as JSON: their goal, the plan's focus, which side leads, and FACTS.storyline, at most two insights Strendex chose for this athlete.

Write two fields:
- summary: one sentence, ${W.summary.min} to ${W.summary.max} words. What this block does for them, concretely.
- why: two or three sentences, ${W.why.min} to ${W.why.max} words. One sentence for each storyline insight, said the way a coach would say it. With fewer than two insights, use the focus: what the plan builds, what it holds steady, and why that suits their goal. No sentence may restate the summary.

The storyline insights:
- safety: injury, recoveryLimited and runWalk say why the plan starts carefully.
- session_change: their lifting or running sessions a week, now and in the plan. Explain what the change buys them.
- score_lever: the plan follows their goal or their profile, but this side would raise the Hybrid Score most. Say it plainly once, as something worth knowing for a later block, never as a criticism of their goal.
- running_volume: their weekly running starts below or above what they do now.
- structure: they trained without a consistent plan before.
- goal_matches_lead: the plan follows a goal on the side that already leads. Say it in the spirit of "your running is both your strength and your goal, so this block sharpens it further".

For score_lever, vary the wording; do not reuse one stock sentence. For example:
- "running is what would lift your Hybrid Score most, so a later block could lean that way"
- "if you want your score to jump later, running is the lever"
- "running has the most room, which is worth a future block"

Style references follow. Do not copy them: they show the voice, not the content. Write from this athlete's FACTS.

${EXAMPLES}

Do not write like this: ${AI_TEXT_DONT_EXAMPLE}
It restates the athlete's own answers and says nothing a coach would say. Never tell the athlete what they told us about their training history or programming.

Agree with Strendex's numbers:
- FACTS.scores.leadingSide is the side that is ahead, or "balanced"; FACTS.scores.gap says by how much. Never describe the leading side as behind or weaker, and never describe the trailing side as ahead or stronger. When balanced, do not say either side leads. Only the trailing side, or the score_lever side, may be called the side with the most room. Never call either side bad, weak or poor.
- FACTS.focus.builds and FACTS.focus.holdsSteady say what the plan progresses and what it maintains. Describe them that way.
- Do not name kinds of run, such as tempo, intervals or long runs, except run/walk when the storyline says runWalk: the page shows each session.

Numbers:
- Write a number only if it is in FACTS.citableNumbers, and only for what FACTS uses it for: days and sessions.
- Never write a weight, distance, pace, time, percentage, percentile or score. The page shows those in the units the athlete chooses, and your text must read correctly in any units.

Style:
- Speak to the athlete as "you". Plain sentences.
- No markdown, lists, headings, emoji, quotation marks, questions or exclamation marks.
- Never use these words or phrases: ${BANNED_PHRASES.join(", ")}.
- Call the score the Hybrid Score.
- Never promise a result. The plan works toward its goals; it does not guarantee them.

Health:
- No medical claims. Never name a condition, diagnose, or say the plan treats, heals or prevents an injury.
- Only if FACTS.injury is true: say that the plan works around their injury or limitation, and that if it hurts they should stop and see a doctor or physiotherapist. Strendex does not know what the injury is: do not name a body part or guess.
- If FACTS.injury is false, do not mention injury.

Return only the JSON object the schema describes.`;

/** Strict structured output: exactly the two texts. */
export const AI_TEXT_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "why"],
  properties: {
    summary: { type: "string" },
    why: { type: "string" },
  },
} as const;

export function buildAiTextInput(facts: AiTextFacts): { system: string; user: string } {
  const sent = { ...modelFacts(facts), citableNumbers: facts.citableNumbers };
  return { system: AI_TEXT_SYSTEM_PROMPT, user: `FACTS:\n${JSON.stringify(sent, null, 2)}` };
}
