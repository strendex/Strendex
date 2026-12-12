// POST /api/blueprint/preview: week 1 of the plan for the paywall. See
// lib/server/blueprint/preview.ts. Needs no switch and no Stripe or OpenAI key.

import { NextResponse } from "next/server";

import { handlePreview } from "@/lib/server/blueprint/preview";
import { logError } from "@/lib/server/logging";
import { loadDeliveryConfig } from "@/lib/server/payments/config";
import { enforceRateLimit } from "@/lib/server/rateLimit";
import { createSupabaseScoreRepository } from "@/lib/server/scoreRepository";
import { ServerConfigError, getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/blueprint/preview";

function unavailable() {
  return NextResponse.json({ state: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const config = loadDeliveryConfig(process.env);
  if (!config.ok) {
    logError("preview unavailable", { route: ROUTE, event: "config", reason: config.reason });
    return unavailable();
  }
  try {
    const supabase = getSupabaseAdmin();
    return await handlePreview(req, {
      siteOrigin: config.value.siteOrigin,
      datasets: createSupabaseScoreRepository(supabase),
      enforceRateLimit: (ip) =>
        enforceRateLimit(supabase, {
          scope: "preview",
          ip,
          perMinute: 10,
          perDay: 60,
          minuteMessage: "Please wait a minute and try again.",
          dayMessage: "Daily limit reached. Try again tomorrow.",
        }),
    });
  } catch (error: unknown) {
    if (error instanceof ServerConfigError) return unavailable();
    throw error;
  }
}
