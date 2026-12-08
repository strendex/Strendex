// The three short texts, written in code from the facts block. Used when the
// model gives no usable text (both calls refused by the validator, a timeout, a
// refusal, the daily cap) and for every later claim on an order, so a customer
// always gets their Blueprint. Pure and deterministic: the same facts always
// give the same text, and it passes validateAiText like model text must.

import type { BlueprintAiText } from "../reportTypes";
import type { AiTextFacts } from "./facts";
import { AI_TEXT_WORDS } from "./validate";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const sideWord = (side: "strength" | "endurance") => (side === "strength" ? "lifting" : "running");

function lead(f: AiTextFacts): string {
  const { leadingSide, trailingSide } = f.scores;
  const gap = f.insights.gap;
  if (leadingSide === "balanced" || trailingSide === null || gap === "balanced") return "Your lifting and running are evenly matched.";
  return `Your ${sideWord(leadingSide)} is ${gap} ahead of your ${sideWord(trailingSide)}.`;
}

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

function goalSentence(f: AiTextFacts): string {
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
        : "Neither side is far enough behind to need all the work, so both build together.";
  }
  if (p.builds === "both") return "The plan builds your lifting and running together.";
  return `The plan builds your ${p.builds} first.`;
}

function constraintSentence(f: AiTextFacts): string | null {
  const by = f.plan.limitedBy;
  if (f.athlete.injury) {
    return "You told us about an injury or limitation, so work around anything that aggravates it, and if it hurts, stop and see a doctor or physiotherapist.";
  }
  if (by.includes("time")) return "Each session is sized to the time you said you have.";
  if (by.includes("recovery")) return "The week keeps hard efforts few because your answers point to limited recovery.";
  if (by.includes("experience")) return "The sessions start simple, so you can learn the routine before the work grows.";
  return null;
}

/** A session count that moves by this much is worth explaining. */
const BIG_SESSION_CHANGE = 2;

/**
 * What changes from how they train now. The page already shows the week, so
 * the schedule is only restated when the change is the point.
 */
function changeSentence(f: AiTextFacts): string | null {
  const p = f.plan;
  const { lifting, running } = f.insights.sessionChange;
  if (p.combinedSessions > 0 && p.combinedSessions === p.sessionsPerWeek) {
    return p.daysAvailable === 1
      ? "With one training day a week, each session combines lifting and running."
      : `Your week holds ${plural(p.combinedSessions, "session", "sessions")} that combine lifting and running.`;
  }
  if (f.insights.structure === "no_consistent_plan") {
    return "You were training without a consistent plan, so planned steps from week to week are the main change.";
  }
  if (Math.abs(lifting.plan - lifting.now) >= BIG_SESSION_CHANGE && lifting.plan > 0) {
    return lifting.change === "fewer"
      ? `You lift ${plural(lifting.now, "time", "times")} a week now; the plan uses ${lifting.plan} focused sessions, so each one has a clear job.`
      : `You lift ${plural(lifting.now, "time", "times")} a week now; the plan builds to ${lifting.plan} sessions, each with a clear job.`;
  }
  if (Math.abs(running.plan - running.now) >= BIG_SESSION_CHANGE && running.plan > 0) {
    return running.change === "fewer"
      ? `You run ${plural(running.now, "time", "times")} a week now; the plan keeps ${running.plan} runs, which leaves room to recover.`
      : `You run ${plural(running.now, "time", "times")} a week now; the plan has ${running.plan} runs, added a little at a time.`;
  }
  return null;
}

const LEVER_WORDS = { running: "running", lifting: "lifting", both: "building both sides together" } as const;

function scoreLeverSentence(f: AiTextFacts): string | null {
  const g = f.insights.goalVsScore;
  if (!g) return null;
  return `One thing worth knowing: ${LEVER_WORDS[g.biggestScoreLever]} is what would raise your Hybrid Score most, so a later block could lean that way.`;
}

function runningSentence(f: AiTextFacts): string | null {
  const p = f.plan;
  if (p.runningAtStart === "no_running") return null;
  if (p.runWalk) return "Your runs start as run/walk sessions and lengthen a little at a time.";
  switch (p.runningAtStart) {
    case "new_to_running":
      return "Running starts gently, because you are not running regularly now.";
    case "less_than_now":
      return p.builds === "lifting"
        ? "Your running starts below what you do now, which leaves room to recover from the heavier lifting."
        : "Your running starts below what you do now and builds gradually.";
    case "about_the_same":
      return "Your running starts close to what you do now and grows a little at a time.";
    case "more_than_now":
      return "Your running builds gradually from a little above what you do now.";
    case "set_by_time":
      return "Your runs are set by time and effort and grow a little at a time.";
  }
}

const words = (t: string) => t.split(/\s+/).filter(Boolean).length;

function why(f: AiTextFacts): string {
  // In reading order, each with its importance: the least important go first
  // if the paragraph runs long.
  const parts = [
    { text: goalSentence(f), rank: 1 },
    { text: constraintSentence(f), rank: 2 },
    { text: changeSentence(f), rank: 4 },
    { text: runningSentence(f), rank: 5 },
    { text: scoreLeverSentence(f), rank: 3 },
  ].filter((p): p is { text: string; rank: number } => p.text !== null);
  while (parts.length > 2 && words(parts.map((p) => p.text).join(" ")) > AI_TEXT_WORDS.why.max) {
    const least = parts.reduce((a, b) => (b.rank > a.rank ? b : a));
    parts.splice(parts.indexOf(least), 1);
  }
  const sentences = parts.map((p) => p.text);
  if (words(sentences.join(" ")) < AI_TEXT_WORDS.why.min && sentences.length < 5) {
    sentences.push(`Week ${f.plan.weeks} is lighter, and ends with a test of what you have built.`);
  }
  return sentences.join(" ");
}

export function writeTemplateText(f: AiTextFacts): BlueprintAiText {
  return { summaryLead: lead(f), summary: summary(f), why: why(f) };
}
