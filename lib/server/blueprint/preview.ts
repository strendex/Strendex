// POST /api/blueprint/preview: week 1 of the athlete's own plan, for the paywall.
//
// Takes the same { benchmark, answers } as checkout, validated the same way
// (buildSnapshot), and builds the plan with the same engine as a paid report
// (prepareBlueprint). No AI call and no database write: the only reads are the
// frozen scoring dataset and the rate limit.
//
// Only week 1 leaves the server, already rendered to the report's WeekView in
// each of the four unit combinations, so the units switch works without a
// second request. Weeks 2–8, the at-a-glance table and every other part of the
// plan stay here.

import { NextResponse } from "next/server";

import { defaultUnits, hasRunUnits, hasWeightUnits, weekView, type WeekView } from "@/lib/blueprint/reportView";
import type { PlanInput, ReportUnits, TrainingPlan } from "@/lib/blueprint/types";
import { getClientIp } from "@/lib/clientIp";
import { hasOnlyAllowedKeys, isPlainObject } from "@/lib/scoring/core";
import { logError, logWarn } from "@/lib/server/logging";
import { buildSnapshot } from "@/lib/server/payments/questionnaire";
import { readSameSiteJson } from "@/lib/server/payments/requestGuard";
import type { RateLimitDecision } from "@/lib/server/rateLimit";
import type { ScoreRepository } from "@/lib/server/scoreRepository";

import { prepareBlueprint } from "./generateReport";

const ROUTE = "/api/blueprint/preview";
/** The same limit as checkout: the same body. */
const MAX_BODY_BYTES = 16 * 1024;

export const PREVIEW_UNITS: readonly ReportUnits[] = [
  { weight: "kg", run: "km" },
  { weight: "kg", run: "mi" },
  { weight: "lb", run: "km" },
  { weight: "lb", run: "mi" },
];

export const unitsKey = (u: ReportUnits) => `${u.weight}-${u.run}`;

export type WeekOnePreview = {
  /** Week 1 in each unit combination, keyed "kg-km", "kg-mi", "lb-km", "lb-mi". */
  views: Record<string, WeekView>;
  showWeight: boolean;
  showRun: boolean;
  /** The plan's own units: the athlete's weight unit and run unit. */
  defaults: ReportUnits;
};

export type PreviewDeps = {
  siteOrigin: string;
  datasets: Pick<ScoreRepository, "loadDatasetVersion">;
  enforceRateLimit: (ip: string) => Promise<RateLimitDecision>;
  /** The plan engine; replaced only in tests. */
  buildPlan?: (input: PlanInput) => TrainingPlan;
};

function reply(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** Week 1 only. Exported for tests. */
export function weekOnePreview(plan: TrainingPlan): WeekOnePreview {
  const views: Record<string, WeekView> = {};
  for (const u of PREVIEW_UNITS) views[unitsKey(u)] = weekView(plan, 0, u);
  return { views, showWeight: hasWeightUnits(plan), showRun: hasRunUnits(plan), defaults: defaultUnits(plan) };
}

export async function handlePreview(req: Request, deps: PreviewDeps) {
  const body = await readSameSiteJson(req, deps.siteOrigin, MAX_BODY_BYTES);
  if (!body.ok) return reply({ state: "invalid" }, body.status);
  const parsed = body.value;
  if (!isPlainObject(parsed) || !hasOnlyAllowedKeys(parsed, ["benchmark", "answers"])) {
    return reply({ state: "invalid" }, 400);
  }
  const built = buildSnapshot(parsed.benchmark, parsed.answers);
  if (!built.ok) return reply({ state: "invalid" }, built.code === "RECALCULATE" ? 409 : 400);

  try {
    const limit = await deps.enforceRateLimit(getClientIp(req));
    if (!limit.ok) {
      logWarn("rate limited", { route: ROUTE, event: "rate_limited", bucket: limit.bucket });
      return reply({ state: "rate_limited" }, 429);
    }
    const prepared = await prepareBlueprint(built.snapshot, deps.datasets, deps.buildPlan);
    if (!prepared.ok) {
      logWarn("preview refused", { route: ROUTE, event: prepared.code });
      return reply({ state: "unavailable" }, 409);
    }
    return reply({ state: "ok", week: weekOnePreview(prepared.prepared.plan) }, 200);
  } catch {
    logError("preview failed", { route: ROUTE, event: "build_failed" });
    return reply({ state: "unavailable" }, 503);
  }
}
