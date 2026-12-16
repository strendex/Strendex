// POST /api/blueprint/claim: opens a saved Blueprint link in this browser.
// See lib/server/blueprint/savedLink.ts.

import { NextResponse } from "next/server";

import { createSupabaseReportRepository } from "@/lib/server/blueprint/reportRepository";
import { handleLinkClaim, loadLinkSecret } from "@/lib/server/blueprint/savedLink";
import { logError } from "@/lib/server/logging";
import { loadDeliveryConfig } from "@/lib/server/payments/config";
import { enforceRateLimit } from "@/lib/server/rateLimit";
import { ServerConfigError, getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/blueprint/claim";

function unavailable() {
  return NextResponse.json({ state: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const config = loadDeliveryConfig(process.env);
  if (!config.ok) {
    logError("saved link unavailable", { route: ROUTE, event: "config", reason: config.reason });
    return unavailable();
  }
  try {
    const supabase = getSupabaseAdmin();
    return await handleLinkClaim(req, {
      config: config.value,
      linkSecret: loadLinkSecret(process.env),
      reports: createSupabaseReportRepository(supabase),
      enforceRateLimit: (ip) =>
        enforceRateLimit(supabase, {
          scope: "claim",
          ip,
          perMinute: 5,
          perDay: 30,
          minuteMessage: "Please wait a minute and try again.",
          dayMessage: "Daily limit reached. Try again tomorrow.",
        }),
    });
  } catch (error: unknown) {
    if (error instanceof ServerConfigError) return unavailable();
    throw error;
  }
}
