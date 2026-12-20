// GET /api/cron/blueprint-cleanup, called daily by Vercel Cron (vercel.json).
// See lib/server/payments/cleanup.ts.

import { NextResponse } from "next/server";

import { handleCleanup } from "@/lib/server/payments/cleanup";
import { resolvePaymentEnvironment } from "@/lib/server/payments/config";
import { createSupabaseOrderRepository } from "@/lib/server/payments/orderRepository";
import { createStripeReader } from "@/lib/server/payments/stripeClient";
import { logError } from "@/lib/server/logging";
import { loadEmailLinkSecret } from "@/lib/server/email/config";
import { createSupabaseEmailRepository } from "@/lib/server/email/repository";
import { deliveryDeps } from "@/lib/server/email/runtime";
import { runEmailMaintenance } from "@/lib/server/email/service";
import { createSupabaseRateLimitStore } from "@/lib/server/rateLimit";
import { ServerConfigError, getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/cron/blueprint-cleanup";

function unavailable() {
  return NextResponse.json({ error: "Cleanup unavailable." }, { status: 503 });
}

export async function GET(req: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || cronSecret.length < 32) {
    logError("cleanup unavailable", { route: ROUTE, event: "config", reason: "cron_secret_missing" });
    return unavailable();
  }
  const environment = resolvePaymentEnvironment(process.env);
  if (!environment.ok) {
    logError("cleanup unavailable", { route: ROUTE, event: "config", reason: environment.reason });
    return unavailable();
  }

  try {
    const supabase = getSupabaseAdmin();
    return await handleCleanup(req, {
      cronSecret,
      environment: environment.value,
      orders: createSupabaseOrderRepository(supabase),
      stripe: createStripeReader(environment.value.secretKey),
      rateLimits: createSupabaseRateLimitStore(supabase),
      // Only once EMAIL_LINK_SECRET is set, which the setup steps say to do
      // after the email migrations are applied. Retries need sending switched on.
      emailMaintenance: loadEmailLinkSecret(process.env)
        ? () => {
            const delivery = deliveryDeps(process.env);
            return runEmailMaintenance({
              repo: createSupabaseEmailRepository(supabase),
              delivery: delivery.ok ? delivery.value : null,
            });
          }
        : undefined,
    });
  } catch (error: unknown) {
    if (error instanceof ServerConfigError) {
      logError("cleanup unavailable", { route: ROUTE, event: "config_error" });
      return unavailable();
    }
    throw error;
  }
}
