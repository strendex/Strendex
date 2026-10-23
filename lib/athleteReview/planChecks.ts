// Text checks on the model's training plan. Pure module — no I/O.
//
// The plan's structured fields (type, intensity) are the model's own labels,
// so they are cross-checked against what each session actually describes:
// running hidden in a "hybrid" or "conditioning" session still counts as
// running, and intervals or tempo work still count as hard, whatever the
// declared effort. These are keyword heuristics for consistency — they catch
// mislabelled plans; they are not a safety assessment of the training itself.

/** Sentences and lines, lower-cased: each check reads one clause at a time. */
function clauses(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[.!?;\n]+/)
    .map((c) => c.trim())
    .filter(Boolean);
}

const RUN_WORD = String.raw`(?:run|runs|running|jog|jogs|jogging|strides?|fartlek|treadmill)`;

/** "avoid running", "no jogging", "swap the run for a bike", "instead of running" … */
// The negation must sit within three words of the running word, so "No sprints:
// run 20 min" still counts as running.
const NEGATED_RUN = new RegExp(
  String.raw`\b(?:no|not|never|avoid(?:ing)?|without|skip(?:ping)?|instead of|rather than|don'?t|do not|replace[sd]?|swap(?:ping)?|in place of)(?:\s+[\w'-]+){0,3}?\s+${RUN_WORD}\b`,
  "g",
);

/** Running named only as the thing a session supports: "for running", "supports your running". */
const RUNNING_AS_PURPOSE =
  /\b(?:for|supports?|supporting|helps?|helping|improves?|improving|protects?)\s+(?:your\s+|the\s+)?(?:running|runs?)\b|\brunning (?:economy|base|form|posture)\b/g;

const RUNNING = new RegExp(String.raw`\b${RUN_WORD}\b`);

/** Whether a session's text describes running as part of the session. */
export function describesRunning(text: string): boolean {
  return clauses(text).some((c) => RUNNING.test(c.replace(NEGATED_RUN, " ").replace(RUNNING_AS_PURPOSE, " ")));
}

const NEGATED_HARD =
  /\b(?:no|not|never|avoid(?:ing)?|without|don'?t|do not|nothing)(?:\s+[\w'-]+){0,3}?\s+(?:hard|fast|intervals?|tempo|sprints?|repeats?|time[\s-]trials?)\b/g;

// "repeats" as in hill repeats; the verb "repeat" ("repeat the easy loop") is not hard.
const HARD_MARKER =
  /\b(?:intervals?|repeats|tempo|threshold|fast|hard|sprints?|all[\s-]out|race[\s-]pace|(?:5k|10k|mile) pace|vo2|max(?:imal)? effort|lactate|time[\s-]trials?)\b/;

/** "8 × 400 m", "5 x 3 min", "6 × 60 s": work bouts long enough to be hard running. */
const REPS = /\b\d+\s*[x×]\s*(\d+(?:\.\d+)?)\s*(m|metres|meters|min|mins|minutes|s|sec|secs|seconds)\b/g;

function hasLongRepeats(clause: string): boolean {
  for (const m of clause.matchAll(REPS)) {
    const n = Number(m[1]);
    const unit = m[2];
    if (unit === "m" || unit.startsWith("met")) {
      if (n >= 200) return true;
    } else if (unit.startsWith("min")) {
      if (n >= 1) return true;
    } else if (n >= 45) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a session's text describes hard running — intervals, tempo, fast
 * repeats — regardless of the effort label it was given. Short relaxed strides
 * ("6 × 20 s relaxed strides") are not hard.
 */
export function describesHardRunning(text: string): boolean {
  const all = clauses(text).map((c) => c.replace(NEGATED_RUN, " ").replace(RUNNING_AS_PURPOSE, " "));
  const isHard = (c: string) => {
    const h = c.replace(NEGATED_HARD, " ");
    return HARD_MARKER.test(h) || hasLongRepeats(h);
  };
  // A running clause that is itself hard.
  if (all.some((c) => (RUNNING.test(c) || /\b(?:track|sprints?)\b/.test(c)) && isHard(c))) return true;
  // Hard work written in its own sentence of a running session ("8 × 400 m hard.
  // Run on a track."), unless that sentence is about another activity.
  if (!all.some((c) => RUNNING.test(c))) return false;
  return all.some((c) => !RUNNING.test(c) && !OTHER_ACTIVITY.test(c) && isHard(c));
}

// ---- Retest instructions ----------------------------------------------------
// A maximal run test is hard running. Retest text also covers lifting and
// conditions ("not the day after a hard session", "rate how hard it felt"), so
// it is checked only for explicit maximal-test wording in a phrase about
// running or a race distance. A phrase with a negation in it ("not a time
// trial or a race") is never read as asking for one.

const RUN_OR_DISTANCE = new RegExp(String.raw`\b${RUN_WORD}\b|\b(?:5k|10k|3 ?mi(?:les?)?|miles?|half[\s-]marathon|marathon)\b`);
const MAX_TEST =
  /\b(?:time[\s-]trials?|race|racing|all[\s-]out|flat[\s-]out|as fast as|max(?:imal|imum)? effort|personal best|pb)\b/;
const NEGATION = /\b(?:no|not|never|avoid(?:ing)?|without|don'?t|do not|isn'?t|is not|rather than|instead of)\b/;

/** Whether retest text asks for a maximal run — a time trial, a race, an all-out effort. */
export function describesMaxRunTest(text: string): boolean {
  return phrases(text).some((phrase) => !NEGATION.test(phrase) && RUN_OR_DISTANCE.test(phrase) && MAX_TEST.test(phrase));
}

/** "Short phrases": clauses split further at commas and "but"/"then". */
function phrases(text: string): string[] {
  return clauses(text).flatMap((c) => c.split(/,|\bbut\b|\bthen\b|\band then\b/));
}

// ---- Lift retests ------------------------------------------------------------
// Strendex never learns how the athlete measured the lifts they entered, so a
// retest may not ask for a max, a test to failure, or a repeat of "the way you
// measured it". The prompt's lift checks are a fixed weight repeated from
// week 1. A phrase with a negation in it ("no max attempts") is never read as
// asking for one.

const MAX_LIFT_TEST: readonly RegExp[] = [
  /\b(?:1\s*-?\s*rm|e1rm|one[\s-]rep[\s-]max(?:imum|es)?|rep[\s-]max(?:es)?)\b/,
  /\bmax(?:imal|imum)?\s+(?:attempts?|singles?|lifts?|effort|weights?|loads?|tests?)\b/,
  /\b(?:heavy|top)\s+singles?\b/,
  /\b(?:test|find|hit|retest|work up to|attempt)\s+(?:your\s+|a\s+)?(?:new\s+)?(?:max(?:es|imum)?|prs?|pbs?|personal (?:bests?|records?))\b/,
  /\b(?:to|until)\s+(?:muscular\s+|technical\s+)?failure\b/,
  // The method behind the entered number is unknown.
  /\boriginal\s+(?:measurement\s+|testing\s+)?methods?\b|\bsame\s+(?:measurement|testing)\s+methods?\b/,
  /\b(?:the way|how)\s+you\s+(?:originally\s+|first\s+)?(?:measured|tested)\b/,
];

/** Whether retest text asks for a maximal lift or for an unknown measurement method. */
export function describesMaxLiftTest(text: string): boolean {
  return phrases(text).some((p) => !NEGATION.test(p) && MAX_LIFT_TEST.some((re) => re.test(p)));
}

// ---- Effort words outside the sessions ----------------------------------------
// Phases, the arrangement and the retest may not make a session hard that the
// week labels easy or moderate ("Only those two lift sessions may be hard").
// Narrow on purpose: a modal that permits or requires hardness. Conditions
// ("if a run feels hard"), negations ("should not be hard") and difficulty
// ("may be hard to fit in") are not matched.

const ASSIGNS_HARD =
  /\b(?:may|can|could|should|will|must)\s+(?:also\s+|only\s+|now\s+)?(?:be|go|become)\s+(?:a\s+|your\s+)?(?:hard|harder|all[\s-]out)\b(?!\s+(?:to|for)\b)/;
const COUNTS_AS_HARD = /\b(?:counts?|treat(?:ed)?|labell?ed|marked)\s+as\s+(?:a\s+)?hard\b/;

/** Whether the text makes a session, a retest or a week hard. */
export function assignsHardEffort(text: string): boolean {
  return phrases(text).some((p) => !NEGATION.test(p) && (ASSIGNS_HARD.test(p) || COUNTS_AS_HARD.test(p)));
}

/** How a session felt is a condition, not a prescription: "if the run feels hard". */
const FELT_HARD = /\b(?:feels?|felt|feeling|seems?)\s+(?:too\s+|very\s+|unusually\s+)?(?:hard|harder)\b|\bhow hard\b/g;

/**
 * Whether a clause that is itself about running asks for hard running —
 * intervals, tempo, fast efforts. For text that mixes lifting and running,
 * such as phase guidance, where a hard sentence may be about a lift.
 */
export function describesHardRunningClause(text: string): boolean {
  return clauses(text).some((c) => {
    const h = c.replace(NEGATED_RUN, " ").replace(RUNNING_AS_PURPOSE, " ").replace(FELT_HARD, " ");
    if (!RUNNING.test(h)) return false;
    const work = h.replace(NEGATED_HARD, " ");
    return HARD_MARKER.test(work) || hasLongRepeats(work);
  });
}

/**
 * Whether the text describes hard work anywhere — intervals, tempo, fast or
 * long repeats — outside clauses about another activity. Used for sessions
 * already labelled as runs, where every clause is running.
 */
export function describesHardWork(text: string): boolean {
  return clauses(text).some((c) => {
    if (OTHER_ACTIVITY.test(c)) return false;
    const h = c.replace(NEGATED_HARD, " ");
    return HARD_MARKER.test(h) || hasLongRepeats(h);
  });
}

/** Clauses about something other than running: rowing, cycling, swimming, lifting. */
const OTHER_ACTIVITY =
  /\b(?:row|rows|rowing|rower|erg|bike|ride|cycle|cycling|swim|swimming|ski|skierg|sled|kettlebell|dumbbell|barbell|squat|deadlift|press|bench|lunge|pull[\s-]?ups?|push[\s-]?ups?|carry|plank|burpees?)\b/;

// ---- Score claims ----------------------------------------------------------
// Hybrid Scores, score changes, percentiles and tier distances are Strendex's
// to state; the page already shows them. The model refers to them in words.
// Training numbers — sets, reps, minutes, weeks, run and lift values — are
// left alone.

const NOT_A_SCORE = String.raw`(?!\s*(?:weeks?|wks?|days?|min|mins|minutes|hours?|sessions?|reps?|sets?|seconds?|secs?|s\b|kg|kgs|lb|lbs|km|mi\b|miles?|m\b|%|×|x\b))`;

const SCORE_CLAIMS: readonly RegExp[] = [
  // "Hybrid Score of 70", "your Hybrid Score could reach 67"
  new RegExp(String.raw`\bhybrid score\b[^.;\n]{0,40}?\b\d{1,3}\b${NOT_A_SCORE}`, "i"),
  // "score to 67", "score from 62", "score by 5"
  new RegExp(String.raw`\bscore\s+(?:of|to|from|by|at|near|around)\s+\d{1,3}\b${NOT_A_SCORE}`, "i"),
  // "+5", "+ 12" — a gain with no training unit
  new RegExp(String.raw`(?:^|[^\w.])\+\s?\d{1,2}\b${NOT_A_SCORE}`),
  // "5 points", "37.7 percentile points", "13 pts"
  /\b\d{1,3}(?:\.\d+)?\s*(?:percentile\s+)?(?:points?|pts)\b/i,
  // "80th percentile", "the 42.8 percentile"
  /\b\d{1,3}(?:\.\d+)?(?:st|nd|rd|th)?\s*percentile\b/i,
  // "percentile of 42.8", "percentile around 80"
  new RegExp(String.raw`\bpercentile\b[^.;\n]{0,25}?\b\d{1,3}(?:\.\d+)?\b${NOT_A_SCORE}`, "i"),
];

/** The first score-specific numeric claim in the text, or null. */
export function findScoreClaim(text: string): string | null {
  for (const pattern of SCORE_CLAIMS) {
    const m = text.match(pattern);
    if (m) return m[0].trim();
  }
  return null;
}
