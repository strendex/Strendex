// POST /api/blueprint/preview: a look inside the athlete's own plan, for the
// paywall.
//
// Takes the same { benchmark, answers } as checkout, validated the same way
// (buildSnapshot), and builds the plan with the same engine as a paid report
// (prepareBlueprint). No AI call and no database write: the only reads are the
// frozen scoring dataset and the rate limit.
//
// Only what the card shows leaves the server: the first session's first three
// rows, in the athlete's entered units, and how many sessions the plan has.

import { NextResponse } from "next/server";

import type { LookInside } from "@/lib/athleteReview/previewClient";
import { DAY_LONG, LIFT_NAME, textIn } from "@/lib/blueprint/copy";
import { formatWeight } from "@/lib/blueprint/loads";
import { defaultUnits } from "@/lib/blueprint/reportView";
import type { LiftSet, PlanDay, PlanInput, ReportUnits, TrainingPlan } from "@/lib/blueprint/types";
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

const PREVIEW_ROWS = 3;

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

type Row = LookInside["items"][number];

/** "4 × 5–8 · 77.5 kg". A lift the athlete did not enter has no weight, as in the report. */
function liftRow(s: LiftSet, units: ReportUnits): Row {
  const load = s.weight !== null ? formatWeight(s.weight[units.weight], units.weight) : "2–3 reps in reserve";
  return { name: LIFT_NAME[s.lift], spec: `${s.sets} × ${s.reps} · ${load}` };
}

/**
 * A run's rows as the report words them, except that a steady run's separate
 * distance and pace become its first row: "Easy run · about 7.5 km · 5:45–6:10 /km".
 */
function runRows(d: PlanDay, units: ReportUnits): Row[] {
  // A combined day (one-day plans) shows its lifts only.
  if (!d.run || d.lift) return [];
  const rows = d.items.map((i) => ({ name: i.name, spec: textIn(i.spec, units) }));
  const pace = rows.find((r) => r.name === "Pace");
  const distance = rows.find((r) => r.name === "Distance");
  if (!pace || !distance) return rows;
  return [{ name: d.title, spec: `${distance.spec} · ${pace.spec}` }, ...rows.filter((r) => r !== pace && r !== distance)];
}

/** The first session's first rows and the session count. Exported for tests. */
export function lookInside(plan: TrainingPlan): LookInside | null {
  const units = defaultUnits(plan);
  const first = plan.weeks[0].days.find((d) => d.kind !== "rest");
  if (!first) return null;
  const rows = [...(first.lift?.sets ?? []).map((s) => liftRow(s, units)), ...runRows(first, units)];
  return {
    day: DAY_LONG[first.day],
    kind: first.lift ? "lift" : "run",
    items: rows.slice(0, PREVIEW_ROWS),
    totalSessions: plan.weeks.reduce((n, w) => n + w.days.filter((d) => d.kind !== "rest").length, 0),
  };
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
    const session = lookInside(prepared.prepared.plan);
    if (!session) return reply({ state: "unavailable" }, 409);
    return reply({ state: "ok", session }, 200);
  } catch {
    logError("preview failed", { route: ROUTE, event: "build_failed" });
    return reply({ state: "unavailable" }, 503);
  }
}
