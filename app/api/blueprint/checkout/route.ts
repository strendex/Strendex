// POST /api/blueprint/checkout. Off unless BLUEPRINT_CHECKOUT_ENABLED=true, the
// Stripe key matches this deployment's mode, and the webhook and generation are
// configured. See lib/server/payments/checkout.ts.
//
// GET says whether the paywall may offer payment. It reads configuration only:
// no database, no Stripe, no reason and no setting in the answer.

import { NextResponse } from "next/server";

import { canSellBlueprint } from "@/lib/server/blueprint/generateReport";
import { handleCheckout } from "@/lib/server/payments/checkout";
import { loadCheckoutConfig, loadGenerationConfig, loadWebhookConfig } from "@/lib/server/payments/config";
import { createSupabaseOrderRepository } from "@/lib/server/payments/orderRepository";
import { createStripeSessionCreator } from "@/lib/server/payments/stripeClient";
import { logError, logInfo } from "@/lib/server/logging";
import { enforceRateLimit } from "@/lib/server/rateLimit";
import { createSupabaseScoreRepository } from "@/lib/server/scoreRepository";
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

/**
 * Checkout needs the webhook too, or a payment could be taken and not recorded,
 * and generation, or a Blueprint could be sold that nothing can write.
 */
function loadPayableConfig() {
  const checkout = loadCheckoutConfig(process.env);
  if (!checkout.ok) return checkout;
  const webhook = loadWebhookConfig(process.env);
  if (!webhook.ok) return webhook;
  const generation = loadGenerationConfig(process.env);
  return generation.ok ? checkout : generation;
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
      canSell: (snapshot) => canSellBlueprint(snapshot, createSupabaseScoreRepository(supabase)),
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
