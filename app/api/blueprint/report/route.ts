// GET and POST /api/blueprint/report. See lib/server/blueprint/delivery.ts.
//
// Reading needs no switch and no Stripe or OpenAI key, so a customer can always
// open a finished report. Starting an attempt also needs generation configured.

import { after, NextResponse } from "next/server";

import { aiTextModelSettings } from "@/lib/athleteReview/modelSettings";
import { handleReportGet, handleReportPost } from "@/lib/server/blueprint/delivery";
import { createSupabaseReportRepository } from "@/lib/server/blueprint/reportRepository";
import { loadLinkSecret } from "@/lib/server/blueprint/savedLink";
import { logError, logInfo } from "@/lib/server/logging";
import { loadDeliveryConfig, loadGenerationConfig } from "@/lib/server/payments/config";
import { enforceRateLimit } from "@/lib/server/rateLimit";
import { reserveReviewAttempt } from "@/lib/server/reviewCap";
import { createSupabaseScoreRepository } from "@/lib/server/scoreRepository";
import { ServerConfigError, getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// FUNCTION_LIMIT_SECONDS in delivery.ts: it must be a literal here. It covers
// the work in after() too.
export const maxDuration = 300;

const ROUTE = "/api/blueprint/report";

function unavailable() {
  return NextResponse.json({ state: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
}

function deliveryOrNull() {
  const config = loadDeliveryConfig(process.env);
  if (!config.ok) {
    logError("report delivery unavailable", { route: ROUTE, event: "config", reason: config.reason });
    return null;
  }
  return config.value;
}

export async function GET(req: Request) {
  const config = deliveryOrNull();
  if (!config) return unavailable();
  try {
    return await handleReportGet(req, {
      config,
      reports: createSupabaseReportRepository(getSupabaseAdmin()),
      linkSecret: loadLinkSecret(process.env),
    });
  } catch (error: unknown) {
    if (error instanceof ServerConfigError) return unavailable();
    throw error;
  }
}

export async function POST(req: Request) {
  const config = deliveryOrNull();
  if (!config) return unavailable();

  const generation = loadGenerationConfig(process.env);
  if (!generation.ok) {
    logInfo("report generation unavailable", { route: ROUTE, event: "config", reason: generation.reason });
  }

  try {
    const supabase = getSupabaseAdmin();
    const reports = createSupabaseReportRepository(supabase);
    return await handleReportPost(req, {
      config,
      reports,
      generation: generation.ok
        ? {
            reports,
            datasets: createSupabaseScoreRepository(supabase),
            reserveAttempt: () => reserveReviewAttempt(supabase, generation.value.dailyCap),
            openaiApiKey: generation.value.openaiApiKey,
            settings: aiTextModelSettings(process.env.OPENAI_REVIEW_MODEL),
          }
        : null,
      enforceRateLimit: (ip) =>
        enforceRateLimit(supabase, {
          scope: "report",
          ip,
          perMinute: 5,
          perDay: 30,
          minuteMessage: "Please wait a minute and try again.",
          dayMessage: "Daily limit reached. Try again tomorrow.",
        }),
      schedule: (work) => after(work),
    });
  } catch (error: unknown) {
    if (error instanceof ServerConfigError) return unavailable();
    throw error;
  }
}
