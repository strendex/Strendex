// Dev-only: runs the REAL model on the v2 opening passage (AI_TEXT_PROMPT_VERSION)
// for fictional athletes and prints what it wrote, refused replies included,
// for a person to review. Not imported by the app. Each call is a paid OpenAI
// request.
//
//   node --import tsx scripts/aiTextEval.ts                all athletes, once each
//   node --import tsx scripts/aiTextEval.ts e c b k        only these
//   node --import tsx scripts/aiTextEval.ts --runs 3 e c   each one three times
//   node --import tsx scripts/aiTextEval.ts --no-deadline  no time limit: how long it really takes
//
// It reads BLUEPRINT_OPENAI_API_KEY (and OPENAI_REVIEW_MODEL, if set) from
// .env.local in the current directory, and never prints the key. Athletes are
// scored against the simulated test dataset in lib/blueprint/devSample.ts, then
// go through the real diagnosis, plan engine, facts, prompt, request and
// validator, with the delivery route's rule: one call, ending within
// MODEL_DEADLINE_MS, then the template.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { aiTextModelSettings } from "../lib/athleteReview/modelSettings";
import { aiTextFacts } from "../lib/blueprint/aiText/facts";
import { AI_TEXT_PROMPT_VERSION, OPENING_STYLE_EXAMPLES, buildAiTextInput } from "../lib/blueprint/aiText/prompt";
import { writeTemplateText } from "../lib/blueprint/aiText/template";
import { validateAiText } from "../lib/blueprint/aiText/validate";
import { APPROVED_OPENINGS, SAMPLE_ATHLETES, SAMPLE_IDS, buildAthlete, type AthleteSpec } from "../lib/blueprint/devSample";
import { buildTrainingPlan } from "../lib/blueprint/trainingPlan";
import { MODEL_DEADLINE_MS } from "../lib/server/blueprint/delivery";
import { writeAiText, type PreparedBlueprint } from "../lib/server/blueprint/generateReport";

const INPUT_USD_PER_TOKEN = 10 / 1_000_000;
const OUTPUT_USD_PER_TOKEN = 50 / 1_000_000;

const EXTRA: Record<string, { title: string; spec: AthleteSpec }> = {
  k: {
    title: "Beginner, no injury, under a year of training, 3 days, general fitness",
    spec: {
      unit: "kg", bodyweight: 72, bench: 50, squat: 70, deadlift: 90,
      run: { distance: "5k", time: "31:00" },
      answers: {
        primaryGoal: "athleticism", trainingYears: "u1", background: "general", consistency: "mostly", programming: "no_plan",
        daysAvailable: 3, strengthSessions: 1, enduranceSessions: 1, weeklyRunVolume: "u10", mainConstraint: "unsure",
      },
    },
  },
  g: {
    title: "Endurance goal, half-marathon target, 50+ km, 5 days",
    spec: {
      unit: "kg", bodyweight: 68, bench: 70, squat: 100, deadlift: 130,
      run: { distance: "half", time: "1:42:00" },
      answers: {
        primaryGoal: "endurance", targetEvent: "half", weeklyRunVolume: "50p", daysAvailable: 5,
        strengthSessions: 2, enduranceSessions: 4, background: "running",
      },
    },
  },
  h: {
    title: "Balanced, raise my Hybrid Score, lb, 4 days",
    spec: {
      unit: "lb", bodyweight: 180, bench: 185, squat: 245, deadlift: 315,
      run: { distance: "5k", time: "26:00" },
      answers: {
        primaryGoal: "raise_score", daysAvailable: 4, weeklyRunVolume: "10_20",
        strengthSessions: 3, enduranceSessions: 2, background: "general",
      },
    },
  },
  i: {
    title: "Fat loss goal, 3 days, recovery limited",
    spec: {
      unit: "kg", bodyweight: 95, bench: 80, squat: 110, deadlift: 140,
      run: { distance: "5k", time: "30:00" },
      answers: {
        primaryGoal: "fat_loss", daysAvailable: 3, weeklyRunVolume: "10_20", strengthSessions: 2, enduranceSessions: 1,
        sessionDuration: "46_60", sleepHours: "5_6", stress: "high", recovery: "below_avg", mainConstraint: "recovery",
      },
    },
  },
  j: {
    title: "Strength goal, deadlift priority, 7 days, very consistent, structured program",
    spec: {
      unit: "kg", bodyweight: 90, bench: 120, squat: 170, deadlift: 220,
      run: { distance: "10k", time: "50:00" },
      answers: {
        primaryGoal: "strength", priorityLift: "deadlift", daysAvailable: 7, consistency: "very", programming: "structured",
        trainingYears: "6_9", strengthSessions: 4, enduranceSessions: 3, weeklyRunVolume: "21_35",
      },
    },
  },
};

/** KEY=value lines; quotes stripped. Values are never printed. */
function readEnvFile(path: string): Record<string, string> {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return {};
  }
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

function prepare(spec: AthleteSpec): PreparedBlueprint {
  const { input, computed } = buildAthlete(spec);
  const plan = buildTrainingPlan(input);
  const facts = aiTextFacts(plan, input.diagnosis, input.snapshot.answers);
  const a = input.snapshot.answers;
  return {
    plan, facts, prompt: buildAiTextInput(facts), computed,
    diagnosis: input.diagnosis, scenarios: input.scenarios,
    recoveryAnswers: { sleepHours: a.sleepHours, sleepQuality: a.sleepQuality, stress: a.stress, recovery: a.recovery },
    datasetVersionId: input.snapshot.benchmark.datasetVersionId, scoreVersion: input.snapshot.benchmark.scoreVersion,
  };
}

/** The raw text of the last OpenAI reply, captured so a refused reply can be read too. */
let lastReply: string | null = null;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const res = await realFetch(input, init);
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("https://api.openai.com/")) {
    try {
      const body = (await res.clone().json()) as { output?: { content?: { type?: string; text?: string }[] }[] };
      lastReply = body.output?.flatMap((o) => o.content ?? []).find((c) => c.type === "output_text")?.text ?? null;
    } catch {
      lastReply = null;
    }
  }
  return res;
}) as typeof fetch;

const usd = (n: number) => `$${n.toFixed(4)}`;

// Copying and stock lines: a person still reads every passage; these only point
// at what to look for. Words are compared lower-case, punctuation dropped.
const SHARED_RUN = 6;
const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);
function longestSharedRun(a: string[], b: string[]): string {
  let best = "";
  for (let i = 0; i < a.length; i += 1) {
    for (let j = 0; j < b.length; j += 1) {
      let k = 0;
      while (i + k < a.length && j + k < b.length && a[i + k] === b[j + k]) k += 1;
      if (k > best.split(" ").filter(Boolean).length) best = a.slice(i, i + k).join(" ");
    }
  }
  return best;
}
function runsOf(ws: string[], n: number): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i + n <= ws.length; i += 1) out.add(ws.slice(i, i + n).join(" "));
  return out;
}
const REFERENCES: Array<[string, string[]]> = [
  ...OPENING_STYLE_EXAMPLES.map((e): [string, string[]] => [`prompt example ${e.type}`, words(e.paragraphs.join(" "))]),
  ...Object.entries(APPROVED_OPENINGS).map(([id, ps]): [string, string[]] => [`approved ${id}`, words((ps ?? []).join(" "))]),
];

async function main() {
  if (process.env.VERCEL || process.env.NODE_ENV === "production") {
    console.error("aiTextEval is a dev-only script.");
    process.exit(1);
  }
  const env = readEnvFile(resolve(process.cwd(), ".env.local"));
  const apiKey = env.BLUEPRINT_OPENAI_API_KEY?.trim();
  if (!apiKey) {
    console.error("BLUEPRINT_OPENAI_API_KEY is not set in .env.local. Nothing was sent.");
    process.exit(1);
  }
  const settings = aiTextModelSettings(env.OPENAI_REVIEW_MODEL);
  console.log(`Prompt ${AI_TEXT_PROMPT_VERSION} · model ${settings.model} · effort ${settings.reasoning?.effort ?? "none"} · max_output_tokens ${settings.maxOutputTokens}\n`);

  const args = process.argv.slice(2);
  const runsAt = args.indexOf("--runs");
  const runs = runsAt >= 0 ? Math.max(1, Number(args[runsAt + 1]) || 1) : 1;
  const deadline = !args.includes("--no-deadline");
  const only = args.filter((a, i) => !a.startsWith("--") && !(runsAt >= 0 && i === runsAt + 1));
  const athletes = [
    ...SAMPLE_IDS.map((id) => ({ id: id as string, ...SAMPLE_ATHLETES[id] })),
    ...Object.entries(EXTRA).map(([id, a]) => ({ id, ...a })),
  ].filter((a) => only.length === 0 || only.includes(a.id));
  if (athletes.length === 0) {
    console.error(`No athlete matches ${only.join(" ")}.`);
    process.exit(1);
  }
  const limitMs = Math.min(settings.timeoutMs, MODEL_DEADLINE_MS);
  console.log(`${runs} run(s) each · ${deadline ? `time limit ${limitMs / 1000} s (as delivery)` : "no time limit"}\n`);

  let totalIn = 0;
  let totalOut = 0;
  const seconds: number[] = [];
  const outcomes: string[] = [];
  const passages: Array<{ athlete: string; run: number; text: string }> = [];

  for (const athlete of athletes) {
    const prepared = prepare(athlete.spec);
    const f = prepared.facts;
    console.log(`=== ${athlete.id}: ${athlete.title}`);
    console.log(`focus: ${f.plan.focus} (chosen because ${f.plan.chosenBecause}) · priority lift: ${f.plan.priorityLift ?? "none"} · injury answer: ${prepared.plan.flags.injury === true ? "yes" : "no"}`);
    console.log(`scores: ${f.scores.leadingSide} leads (gap ${f.insights.gap})`);
    console.log(`now: ${f.athlete.currentLiftSessions} lift / ${f.athlete.currentRunSessions} run · plan: ${f.plan.liftSessions} lift / ${f.plan.runSessions} run / ${f.plan.restDays} rest`);
    console.log(`insights sent: ${f.allInsights.length ? f.allInsights.map((s) => JSON.stringify(s)).join(" then ") : "(none: goal and focus only)"}`);

    for (let run = 1; run <= runs; run += 1) {
      lastReply = null;
      const started = Date.now();
      const r = await writeAiText(prepared, { apiKey, settings, signal: deadline ? AbortSignal.timeout(limitMs) : undefined });
      const secs = (Date.now() - started) / 1000;
      seconds.push(secs);
      totalIn += r.usage.inputTokens;
      totalOut += r.usage.outputTokens;
      const cost = r.usage.inputTokens * INPUT_USD_PER_TOKEN + r.usage.outputTokens * OUTPUT_USD_PER_TOKEN;
      const result = r.ok ? "VALID: the model's passage is shown" : `REFUSED ${r.code}${r.reason ? `/${r.reason}` : ""}: the template is shown`;
      outcomes.push(r.ok ? "model" : `${r.code}${r.reason ? `/${r.reason}` : ""}`);
      console.log(`\n--- run ${run}: ${result} · ${secs.toFixed(1)} s · in ${r.usage.inputTokens} / out ${r.usage.outputTokens} tokens · ${usd(cost)}`);
      if (r.ok) {
        console.log(`summaryLead (code): ${r.aiText.summaryLead}`);
        const ps = r.aiText.opening ?? [];
        console.log(`opening (${ps.join(" ").split(/\s+/).length} words, ${ps.length} paragraphs):`);
        for (const p of ps) console.log(`\n${p}`);
        passages.push({ athlete: athlete.id, run, text: ps.join(" ") });
      } else {
        console.log(`raw reply: ${lastReply ?? "(none: no reply text arrived)"}`);
        const t = writeTemplateText(f);
        const check = validateAiText({ summary: t.summary, why: t.why }, f);
        console.log(`template (validator ${check.ok ? "pass" : `FAIL ${check.error}`}): ${t.summaryLead} ${t.summary} ${t.why}`);
      }
    }
    console.log("");
  }

  console.log("COPYING: longest word run each valid passage shares with a prompt example or an approved passage");
  for (const p of passages) {
    const ws = words(p.text);
    const [ref, run] = REFERENCES.map(([name, rw]): [string, string] => [name, longestSharedRun(ws, rw)]).sort((a, b) => b[1].split(" ").length - a[1].split(" ").length)[0];
    console.log(`  ${p.athlete} run ${p.run}: ${run.split(" ").filter(Boolean).length} words with ${ref}: "${run}"`);
  }
  console.log(`REPEATS: ${SHARED_RUN}-word runs found in passages for two or more different athletes`);
  const where = new Map<string, Set<string>>();
  for (const p of passages) for (const r of runsOf(words(p.text), SHARED_RUN)) where.set(r, (where.get(r) ?? new Set()).add(p.athlete));
  const repeats = [...where.entries()].filter(([, who]) => who.size > 1);
  if (repeats.length === 0) console.log("  none");
  for (const [r, who] of repeats) console.log(`  "${r}" in ${[...who].join(", ")}`);
  console.log("");

  const sorted = [...seconds].sort((a, b) => a - b);
  const median = sorted[Math.floor((sorted.length - 1) / 2)];
  const used = outcomes.filter((o) => o !== "model").length;
  const reasons = [...new Set(outcomes.filter((o) => o !== "model"))].map((o) => `${o} ×${outcomes.filter((x) => x === o).length}`);
  console.log(`CALLS: ${outcomes.length} · model ${outcomes.length - used} · template ${used} (${((used / outcomes.length) * 100).toFixed(0)}%)${reasons.length ? ` · ${reasons.join(", ")}` : ""}`);
  console.log(`TIME: median ${median.toFixed(1)} s · min ${sorted[0].toFixed(1)} s · max ${sorted[sorted.length - 1].toFixed(1)} s (model call only)`);
  console.log(`COST: in ${totalIn} / out ${totalOut} tokens · ${usd(totalIn * INPUT_USD_PER_TOKEN + totalOut * OUTPUT_USD_PER_TOKEN)} in all · ${usd((totalIn * INPUT_USD_PER_TOKEN + totalOut * OUTPUT_USD_PER_TOKEN) / outcomes.length)} per plan`);
}

main().catch((error: unknown) => {
  // Never the key, never a provider body: a class of failure only.
  console.error(`aiTextEval failed: ${error instanceof Error ? error.name : "unknown error"}`);
  process.exit(1);
});
