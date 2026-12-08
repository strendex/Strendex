// The three short texts, written in code from the facts block. Used when the
// model gives no usable text (both calls refused by the validator, a timeout, a
// refusal, the daily cap) and for every later claim on an order, so a customer
// always gets their Blueprint. Pure and deterministic: the same facts always
// give the same text, and it passes validateAiText like model text must.

import type { BlueprintAiText } from "../reportTypes";
import type { AiTextFacts } from "./facts";
import { AI_TEXT_WORDS } from "./validate";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function listOf(parts: string[]): string {
  return parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

const sideWord = (side: "strength" | "endurance") => (side === "strength" ? "lifting" : "running");

function lead(f: AiTextFacts): string {
  const { leadingSide, trailingSide } = f.scores;
  if (leadingSide === "balanced" || trailingSide === null) return "Your lifting and running are evenly matched.";
  return `Your ${sideWord(leadingSide)} is ahead of your ${sideWord(trailingSide)}.`;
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
      return "Your lifting and running are close, so both build together.";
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

function scheduleSentence(f: AiTextFacts): string {
  const p = f.plan;
  if (p.combinedSessions > 0 && p.combinedSessions === p.sessionsPerWeek) {
    return p.daysAvailable === 1
      ? "With one training day a week, each session combines lifting and running."
      : `Your week holds ${plural(p.combinedSessions, "session", "sessions")} that combine lifting and running.`;
  }
  const parts: string[] = [];
  if (p.liftSessions > 0) parts.push(plural(p.liftSessions, "lifting session", "lifting sessions"));
  if (p.runSessions > 0) parts.push(plural(p.runSessions, "run", "runs"));
  if (p.restDays > 0) parts.push(plural(p.restDays, "rest day", "rest days"));
  return `Your week holds ${listOf(parts)}.`;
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
  // In order of importance; the last ones go first if the paragraph runs long.
  const sentences = [goalSentence(f), constraintSentence(f), scheduleSentence(f), runningSentence(f)].filter(
    (s): s is string => s !== null,
  );
  while (sentences.length > 2 && words(sentences.join(" ")) > AI_TEXT_WORDS.why.max) sentences.pop();
  if (words(sentences.join(" ")) < AI_TEXT_WORDS.why.min && sentences.length < 4) {
    sentences.push(`Week ${f.plan.weeks} is lighter, and ends with a test of what you have built.`);
  }
  return sentences.join(" ");
}

export function writeTemplateText(f: AiTextFacts): BlueprintAiText {
  return { summaryLead: lead(f), summary: summary(f), why: why(f) };
}
