// POST /api/blueprint/checkout: freezes the questionnaire, then opens one Stripe
// Checkout Session for it.
//
// The browser sends an idempotency key, its benchmark and its answers. The
// product, amount and currency come from this server. Everything is scoped to the
// browser's cookie token, so no identifier another browser has seen can reach
// this order. Being sent here never grants anything: an order becomes paid only
// after a signature-verified webhook and a fresh read from Stripe.

import { NextResponse } from "next/server";
import type Stripe from "stripe";

import { RECALCULATE_MESSAGE } from "@/lib/athleteReview/benchmarkValidation";
import { saleProblem } from "@/lib/athleteReview/saleCheck";
import { getClientIp } from "@/lib/clientIp";
import { logError, logWarn } from "@/lib/server/logging";
import type { RateLimitDecision } from "@/lib/server/rateLimit";
import {
  ScoringError,
  hasOnlyAllowedKeys,
  isPlainObject,
  parseIdempotencyKey,
} from "@/lib/scoring/core";

import {
  browserCookieHeader,
  hashBrowserToken,
  newBrowserToken,
  questionnaireFingerprint,
  readBrowserToken,
} from "./browserSession";
import type { CheckoutConfig } from "./config";
import type { Order, OrderRepository } from "./orderRepository";
import {
  BLUEPRINT_AMOUNT_CENTS,
  BLUEPRINT_CURRENCY,
  BLUEPRINT_PRODUCT,
  BLUEPRINT_PRODUCT_NAME,
  BLUEPRINT_TAX_BEHAVIOR,
  BLUEPRINT_TAX_CODE,
} from "./product";
import { buildSnapshot, snapshotSchemaVersion, type BlueprintSnapshot } from "./questionnaire";
import { readSameSiteJson } from "./requestGuard";

const ROUTE = "/api/blueprint/checkout";
const MAX_BODY_BYTES = 16 * 1024;

// Stripe accepts expiry from 30 minutes to 24 hours after session creation. The
// migration relies on this: an open order older than 65 minutes cannot be paid.
export const SESSION_LIFETIME_SECONDS = 60 * 60;
// A session must be created while the fixed expiry below is still over 30 minutes away.
const MAX_ORDER_AGE_FOR_NEW_SESSION_MS = 25 * 60 * 1000;
// Do not send a customer to a session that is about to close.
const MIN_SESSION_TIME_LEFT_MS = 2 * 60 * 1000;
// Mirrors the 65 minutes in blueprint_open_checkout.
const PAYABLE_WINDOW_MS = 65 * 60 * 1000;

export type CreatedSession = { id: string; url: string | null; expires_at: number };

export type CreateSession = (
  params: Stripe.Checkout.SessionCreateParams,
  options: { idempotencyKey: string },
) => Promise<CreatedSession>;

export type CheckoutDeps = {
  config: CheckoutConfig;
  orders: OrderRepository;
  createSession: CreateSession;
  enforceRateLimit: (ip: string) => Promise<RateLimitDecision>;
  /**
   * Whether a report can be generated from this questionnaire: its dataset and
   * score version exist and score. Throws on a failure of ours.
   */
  canSell: (snapshot: BlueprintSnapshot) => Promise<boolean>;
  now?: () => number;
};

function errorResponse(code: string, message: string, status: number, headers: Record<string, string> = {}) {
  return NextResponse.json(
    { error: { code, message } },
    { status, headers: { "Cache-Control": "no-store", ...headers } },
  );
}

/**
 * Derived only from the order, so a retry sends identical parameters. Stripe
 * rejects a reused idempotency key if any parameter differs, including expiry.
 * Nothing from the questionnaire goes to Stripe.
 */
export function buildSessionParams(
  order: Pick<Order, "id" | "amountCents" | "currency" | "createdAt">,
  target: Pick<CheckoutConfig, "siteOrigin" | "supabaseRef">,
): Stripe.Checkout.SessionCreateParams {
  const { siteOrigin, supabaseRef } = target;
  const createdSeconds = Math.floor(Date.parse(order.createdAt) / 1000);
  // supabase_ref lets the webhook skip other environments' sessions and treat a
  // missing order of its own as an error. It is copied onto the PaymentIntent
  // and, by Stripe, onto its Charge, which is how refunds and disputes are matched.
  const metadata = { order_id: order.id, product: BLUEPRINT_PRODUCT, supabase_ref: supabaseRef };

  return {
    mode: "payment",
    // Stripe Managed Payments: Stripe (as Link) is the merchant of record and
    // handles tax. Under it Stripe chooses the payment methods and Adaptive
    // Pricing is always on, so this sends no payment method or adaptive_pricing
    // parameters. Cards, Apple Pay, Google Pay and Link are always offered; local
    // methods depend on the account's Managed Payments configuration, set by
    // Stripe Support. Adaptive Pricing still reports the session in USD.
    managed_payments: { enabled: true },
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: order.currency,
          unit_amount: order.amountCents,
          tax_behavior: BLUEPRINT_TAX_BEHAVIOR,
          product_data: { name: BLUEPRINT_PRODUCT_NAME, tax_code: BLUEPRINT_TAX_CODE },
        },
      },
    ],
    client_reference_id: order.id,
    metadata,
    payment_intent_data: { metadata },
    expires_at: createdSeconds + SESSION_LIFETIME_SECONDS,
    // The order id only says which order to show. It grants nothing: the report
    // API checks the browser's cookie, the payment and the entitlement every
    // time, so a copied URL opens nothing in another browser.
    success_url: `${siteOrigin}/athlete-review?order=${order.id}`,
    cancel_url: `${siteOrigin}/athlete-review?checkout=cancelled`,
  };
}

export function stripeIdempotencyKey(orderId: string) {
  return `blueprint-checkout:${orderId}`;
}

export async function handleCheckout(req: Request, deps: CheckoutDeps) {
  const now = deps.now ?? Date.now;

  const body = await readSameSiteJson(req, deps.config.siteOrigin, MAX_BODY_BYTES);
  if (!body.ok) return errorResponse(body.code, body.message, body.status);
  const parsed = body.value;
  if (
    !isPlainObject(parsed) ||
    !hasOnlyAllowedKeys(parsed, ["idempotency_key", "benchmark", "answers", "new_purchase"]) ||
    (parsed.new_purchase !== undefined && typeof parsed.new_purchase !== "boolean")
  ) {
    return errorResponse("UNKNOWN_FIELD", "Request contains unexpected fields.", 400);
  }

  let idempotencyKey: string;
  try {
    idempotencyKey = parseIdempotencyKey(parsed.idempotency_key);
  } catch (error: unknown) {
    if (error instanceof ScoringError) return errorResponse(error.code, error.message, 400);
    throw error;
  }

  const built = buildSnapshot(parsed.benchmark, parsed.answers);
  if (!built.ok) {
    return errorResponse(built.code, built.message, built.code === "RECALCULATE" ? 409 : 400);
  }
  // Who may buy, and targets that make sense. Not part of buildSnapshot, which
  // also reads back orders sold before these rules.
  const notForSale = saleProblem(built.snapshot.answers, built.snapshot.benchmark);
  if (notForSale) return errorResponse("INVALID_ANSWERS", notForSale, 400);

  // From here on every response carries the cookie, so a retry after any
  // failure comes from the same browser identity.
  const token = readBrowserToken(req, deps.config.siteOrigin) ?? newBrowserToken();
  const cookie = browserCookieHeader(token, deps.config.siteOrigin);
  const withCookie = (res: NextResponse) => {
    res.headers.append("Set-Cookie", cookie);
    return res;
  };
  const browserTokenHash = hashBrowserToken(token);

  try {
    const limit = await deps.enforceRateLimit(getClientIp(req));
    if (!limit.ok) {
      logWarn("rate limited", { route: ROUTE, event: "rate_limited", bucket: limit.bucket });
      return withCookie(errorResponse("RATE_LIMITED", limit.reason, 429));
    }

    // Never sell what cannot be generated. Before any order exists.
    if (!(await deps.canSell(built.snapshot))) {
      logWarn("checkout refused", { route: ROUTE, event: "not_sellable" });
      return withCookie(errorResponse("RECALCULATE", RECALCULATE_MESSAGE, 409));
    }

    const open = () =>
      deps.orders.openCheckout({
        browserTokenHash,
        idempotencyKey,
        requestFingerprint: questionnaireFingerprint(token, built.canonical),
        snapshot: built.snapshot,
        snapshotVersion: snapshotSchemaVersion(built.snapshot),
        livemode: deps.config.livemode,
        amountCents: BLUEPRINT_AMOUNT_CENTS,
        currency: BLUEPRINT_CURRENCY,
        allowRepeat: parsed.new_purchase === true,
      });

    let result = await open();
    for (let attempt = 0; ; attempt += 1) {
      if (result.outcome === "key_conflict") {
        return withCookie(
          errorResponse("IDEMPOTENCY_CONFLICT", "This request key was already used for different answers.", 409),
        );
      }
      if (result.outcome === "already_purchased") {
        return withCookie(
          errorResponse(
            "ALREADY_PURCHASED",
            "You have already bought a Blueprint for these answers. Confirm to buy another.",
            409,
          ),
        );
      }

      if (!("order" in result)) throw new Error("unexpected checkout outcome");
      const order = result.order;
      if (
        order.paymentStatus !== "awaiting_payment" ||
        order.supersededAt !== null ||
        order.livemode !== deps.config.livemode ||
        order.amountCents !== BLUEPRINT_AMOUNT_CENTS ||
        order.currency !== BLUEPRINT_CURRENCY
      ) {
        return withCookie(
          errorResponse("ORDER_NOT_OPEN", "This checkout is no longer open. Please start again.", 409),
        );
      }

      const age = now() - Date.parse(order.createdAt);

      if (order.checkoutUrl) {
        const left = Date.parse(order.sessionExpiresAt ?? "") - now();
        if (left > MIN_SESSION_TIME_LEFT_MS) return withCookie(checkoutResponse(order.checkoutUrl));
        // Payable for a moment longer, so no second session yet.
        const retryAfter = Math.max(1, Math.ceil((PAYABLE_WINDOW_MS - age) / 1000));
        return withCookie(
          errorResponse("CHECKOUT_CLOSING", "Your previous checkout is closing. Please try again shortly.", 409, {
            "Retry-After": String(retryAfter),
          }),
        );
      }

      if (age <= MAX_ORDER_AGE_FOR_NEW_SESSION_MS) {
        return withCookie(await startSession(order, browserTokenHash, deps));
      }

      // Never shown to the buyer and too old for a session: set it aside once
      // and open a fresh order for the same questionnaire.
      if (attempt > 0) throw new Error("could not open a fresh order");
      await deps.orders.supersedeUnshownOrder(order.id, browserTokenHash);
      result = await open();
    }
  } catch {
    logError("checkout failed", { route: ROUTE, event: "internal_error" });
    return withCookie(errorResponse("INTERNAL", "Something went wrong. Please try again.", 500));
  }
}

async function startSession(order: Order, browserTokenHash: string, deps: CheckoutDeps) {
  const unavailable = async (event: string) => {
    logError("checkout session failed", { route: ROUTE, event });
    // Stripe replays a saved failure for the same idempotency key, so set this
    // unshown order aside: the next attempt gets a fresh order and key.
    await deps.orders.supersedeUnshownOrder(order.id, browserTokenHash);
    return errorResponse("CHECKOUT_UNAVAILABLE", "Checkout is unavailable right now. Please try again.", 502);
  };

  let session: CreatedSession;
  try {
    session = await deps.createSession(buildSessionParams(order, deps.config), {
      idempotencyKey: stripeIdempotencyKey(order.id),
    });
  } catch {
    return unavailable("stripe_session_failed");
  }
  if (!session.url) return unavailable("stripe_session_without_url");

  const attached = await deps.orders.attachSession(order.id, {
    sessionId: session.id,
    checkoutUrl: session.url,
    sessionExpiresAt: new Date(session.expires_at * 1000).toISOString(),
  });
  // Show only a URL the database holds for an order that is still open. A
  // concurrent request may have set this order aside while Stripe was answering;
  // its session then stays unshown, so it can never be paid.
  if (!attached.checkoutUrl || attached.supersededAt !== null || attached.paymentStatus !== "awaiting_payment") {
    logWarn("checkout session not attached", { route: ROUTE, event: "session_not_attached" });
    return errorResponse("ORDER_NOT_OPEN", "This checkout is no longer open. Please start again.", 409);
  }
  return checkoutResponse(attached.checkoutUrl);
}

function checkoutResponse(checkoutUrl: string) {
  return NextResponse.json({ checkoutUrl }, { headers: { "Cache-Control": "no-store" } });
}
