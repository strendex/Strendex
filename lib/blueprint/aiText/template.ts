// The summary and why, written in code from the same storyline the model is
// sent, and the code-written lead. Used when the model gives no usable text
// (both calls refused by the validator, a timeout, a refusal, the daily cap) and
// for every later claim on an order, so a customer always gets their Blueprint.
// Pure and deterministic: the same facts always give the same text, and it
// passes validateAiText like model text must.

import type { BlueprintAiText } from "../reportTypes";
import type { AiTextFacts, StoryItem } from "./facts";
import { summaryLeadFor } from "./lead";
import { AI_TEXT_SENTENCES, AI_TEXT_WORDS } from "./validate";

const sideWord = (side: "strength" | "endurance") => (side === "strength" ? "lifting" : "running");
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const words = (t: string) => t.split(/\s+/).filter(Boolean).length;

function summary(f: AiTextFacts): string {
  const p = f.plan;
  if (p.runningAtStart === "no_running") return "This plan builds your lifting and keeps the rest of your week for recovery.";
  if (p.builds === "lifting") {
    return `This plan builds your ${p.priorityLift ?? "lifts"} first and keeps your running steady at a level you can recover from.`;
  }
  if (p.builds === "running") {
    return p.runWalk
      ? "This plan builds your running with run/walk sessions first and keeps your lifting steady alongside it."
      : "This plan puts your running first and keeps your lifting steady alongside it.";
  }
  return "This plan builds your lifting and your running together, in small steps each week.";
}

/** Why the plan has this focus: the goal, or which side trails. */
function focusSentence(f: AiTextFacts): string {
  const p = f.plan;
  const { leadingSide, trailingSide } = f.scores;
  switch (p.chosenBecause) {
    case "goal":
      if (p.builds === "lifting") {
        return `Your main goal is strength, so lifting gets the most work${p.priorityLift ? `, starting with your ${p.priorityLift}` : ""}.`;
      }
      if (p.builds === "running") return "Your main goal is endurance, so running gets the most work.";
      return "Your goal shapes the plan, so lifting and running build together.";
    case "lower_side":
      if (leadingSide !== "balanced" && trailingSide !== null) {
        return `Your ${sideWord(trailingSide)} trails your ${sideWord(leadingSide)}, so the plan gives it the most work.`;
      }
      break;
    case "close_profile":
      return f.insights.gap === "balanced"
        ? "Your lifting and running are close, so both build together."
        : "The gap between your lifting and running is small enough to build both together.";
  }
  if (p.builds === "both") return "Lifting and running both move forward in this block.";
  return `${cap(p.builds)} comes first in this block.`;
}

/** What holding the other side steady does: used when the storyline is short. */
function holdSentence(f: AiTextFacts): string {
  if (f.plan.holdsSteady === "running") return "Your running holds steady, so the heavier lifting has time to recover.";
  if (f.plan.holdsSteady === "lifting") return "Lifting stays light and steady so it supports your running instead of competing with it.";
  return "Both sides grow in small steps, so neither one crowds out the other.";
}

const INJURY =
  "You told us about an injury or limitation, so work around anything that aggravates it, and if it hurts, stop and see a doctor or physiotherapist.";

function storySentence(item: StoryItem, f: AiTextFacts): string {
  switch (item.kind) {
    case "safety": {
      if (item.injury) return item.runWalk ? `Runs start as run/walk. ${INJURY}` : INJURY;
      if (item.runWalk && item.recoveryLimited) {
        return "Runs start as run/walk and hard efforts stay few, because your answers point to limited recovery.";
      }
      if (item.runWalk) return "Runs start as run/walk, which builds the habit safely; pace can come later.";
      return "Your answers point to limited recovery, so hard efforts stay few and rest days sit between them.";
    }
    case "session_change": {
      const { lifting, running } = item;
      if (lifting && running) {
        return `Lifting moves from ${lifting.now} sessions a week to ${lifting.plan} and running from ${running.now} to ${running.plan}, so the week leans toward your focus.`;
      }
      if (lifting) {
        return lifting.plan < lifting.now
          ? `You lift ${lifting.now} times a week now; ${lifting.plan} focused sessions give each one more weight.`
          : `Lifting grows from ${lifting.now} sessions a week to ${lifting.plan}, added gently.`;
      }
      if (running) {
        return running.plan < running.now
          ? `You run ${running.now} times a week now; ${running.plan} runs, each with its own job, leave room to recover.`
          : `Running grows from ${running.now} times a week to ${running.plan}, added gently.`;
      }
      return holdSentence(f);
    }
    case "score_lever":
      return `${cap(item.lever === "both" ? "building both sides together" : item.lever)} is what would raise your Hybrid Score most, so a later block could lean that way.`;
    case "running_volume":
      return item.vsNow === "less_than_now"
        ? "Your weekly running starts below what you do now, which frees up recovery."
        : "Your weekly running builds a little above what you do now, one small step at a time.";
    case "structure":
      return "You were training without a consistent plan, so planned steps from week to week are the main change.";
    case "goal_matches_lead":
      return `Your ${item.side} is both your strength and your goal, so this block sharpens it further.`;
  }
}

function why(f: AiTextFacts): string {
  const [, maxSentences] = AI_TEXT_SENTENCES.why;
  const story = f.storyline.map((item) => storySentence(item, f));
  // A run/walk start with an injury is two sentences: the injury one must stay.
  const parts = [focusSentence(f), ...story.flatMap((s) => s.split(/(?<=\.)\s+/))];
  if (parts.length < 3) parts.push(holdSentence(f));
  // Too long: drop the last sentence that is neither the focus nor the injury one.
  while (parts.length > 2 && (parts.length > maxSentences || words(parts.join(" ")) > AI_TEXT_WORDS.why.max)) {
    const i = parts.map((p, k) => (p === INJURY || k === 0 ? -1 : k)).filter((k) => k >= 0).pop();
    if (i === undefined) break;
    parts.splice(i, 1);
  }
  if (words(parts.join(" ")) < AI_TEXT_WORDS.why.min && parts.length < maxSentences) {
    parts.push("The last week is lighter, and ends with a test of what you have built.");
  }
  return parts.join(" ");
}

export function writeTemplateText(f: AiTextFacts): BlueprintAiText {
  return { summaryLead: summaryLeadFor(f.scores, f.athlete.newTo), summary: summary(f), why: why(f) };
}
