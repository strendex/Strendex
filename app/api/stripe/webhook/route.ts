// POST /api/stripe/webhook. See lib/server/payments/webhook.ts.

import { NextResponse } from "next/server";

import { loadWebhookConfig } from "@/lib/server/payments/config";
import { createSupabaseOrderRepository } from "@/lib/server/payments/orderRepository";
import { createStripeReader } from "@/lib/server/payments/stripeClient";
import { handleStripeWebhook } from "@/lib/server/payments/webhook";
import { logError } from "@/lib/server/logging";
import { ServerConfigError, getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/stripe/webhook";

// 503 rather than 4xx: Stripe retries, so no event is lost while this is fixed.
function unavailable() {
  return NextResponse.json({ error: "Webhook unavailable." }, { status: 503 });
}

export async function POST(req: Request) {
  const config = loadWebhookConfig(process.env);
  if (!config.ok) {
    logError("webhook unavailable", { route: ROUTE, event: "config", reason: config.reason });
    return unavailable();
  }

  try {
    return await handleStripeWebhook(req, {
      config: config.value,
      orders: createSupabaseOrderRepository(getSupabaseAdmin()),
      stripe: createStripeReader(config.value.secretKey),
    });
  } catch (error: unknown) {
    if (error instanceof ServerConfigError) {
      logError("webhook unavailable", { route: ROUTE, event: "config_error" });
      return unavailable();
    }
    throw error;
  }
}
