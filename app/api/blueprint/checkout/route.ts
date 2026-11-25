// POST /api/blueprint/checkout. Off unless BLUEPRINT_CHECKOUT_ENABLED=true, the
// Stripe key matches this deployment's mode and the webhook is configured. See
// lib/server/payments/checkout.ts.
//
// GET says whether the paywall may offer payment. It reads configuration only:
// no database, no Stripe, no reason and no setting in the answer.

import { NextResponse } from "next/server";

import { handleCheckout } from "@/lib/server/payments/checkout";
import { loadCheckoutConfig, loadWebhookConfig } from "@/lib/server/payments/config";
import { createSupabaseOrderRepository } from "@/lib/server/payments/orderRepository";
import { createStripeSessionCreator } from "@/lib/server/payments/stripeClient";
import { logError, logInfo } from "@/lib/server/logging";
import { enforceRateLimit } from "@/lib/server/rateLimit";
import { ServerConfigError, getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/blueprint/checkout";

function unavailable() {
  return NextResponse.json(
    { error: { code: "CHECKOUT_UNAVAILABLE", message: "Checkout is not available." } },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}

/** Checkout needs the webhook too: without it a payment could be taken and not recorded. */
function loadPayableConfig() {
  const checkout = loadCheckoutConfig(process.env);
  if (!checkout.ok) return checkout;
  const webhook = loadWebhookConfig(process.env);
  return webhook.ok ? checkout : webhook;
}

export function GET() {
  return NextResponse.json({ available: loadPayableConfig().ok }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const config = loadPayableConfig();
  if (!config.ok) {
    logInfo("checkout unavailable", { route: ROUTE, event: "config", reason: config.reason });
    return unavailable();
  }

  try {
    const supabase = getSupabaseAdmin();

    return await handleCheckout(req, {
      config: config.value,
      orders: createSupabaseOrderRepository(supabase),
      createSession: createStripeSessionCreator(config.value.secretKey),
      enforceRateLimit: (ip) =>
        enforceRateLimit(supabase, {
          scope: "checkout",
          ip,
          perMinute: 5,
          perDay: 20,
          minuteMessage: "Too many checkout attempts. Please wait a minute.",
          dayMessage: "Daily checkout limit reached. Try again tomorrow.",
        }),
    });
  } catch (error: unknown) {
    if (error instanceof ServerConfigError) {
      logError("checkout unavailable", { route: ROUTE, event: "config_error" });
      return unavailable();
    }
    throw error;
  }
}
