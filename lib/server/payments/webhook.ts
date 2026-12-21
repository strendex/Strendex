// POST /api/stripe/webhook: how payments, refunds and disputes reach an order.
//
// A signed snapshot event is only a notification. Before anything is recorded,
// the current Checkout Session or PaymentIntent is read back from Stripe, and
// only that is believed: snapshots can be stale or arrive out of order. The
// database function then ignores event ids it has seen, and eligibility only
// ever tightens.
//
// Status codes matter to Stripe: any non-2xx is retried. A Stripe or database
// failure, or a missing order this environment created, returns 5xx so the
// event is delivered again. Events that belong to someone else return 200.

import { NextResponse } from "next/server";
import Stripe from "stripe";

import { logError, logInfo, logWarn } from "@/lib/server/logging";

import type { WebhookConfig } from "./config";
import type { OrderRepository, StripeFact } from "./orderRepository";
import { BLUEPRINT_AMOUNT_CENTS, BLUEPRINT_CURRENCY, BLUEPRINT_PRODUCT } from "./product";

const ROUTE = "/api/stripe/webhook";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CHECKOUT_EVENT_TYPES = ["checkout.session.completed", "checkout.session.expired"] as const;

const REVERSAL_EVENT_TYPES = [
  "charge.refunded",
  "refund.created",
  "refund.updated",
  "refund.failed",
  "charge.dispute.created",
  "charge.dispute.updated",
  "charge.dispute.closed",
  "charge.dispute.funds_withdrawn",
  "charge.dispute.funds_reinstated",
] as const;

/** Subscribe the Stripe event destination to exactly these, as snapshot events. */
export const HANDLED_EVENT_TYPES = [...CHECKOUT_EVENT_TYPES, ...REVERSAL_EVENT_TYPES] as const;

export type StripeReader = {
  /** With line_items expanded. */
  retrieveSession(id: string): Promise<Stripe.Checkout.Session>;
  /** With latest_charge expanded. */
  retrievePaymentIntent(id: string): Promise<Stripe.PaymentIntent>;
};

export type WebhookDeps = {
  config: WebhookConfig;
  orders: OrderRepository;
  stripe: StripeReader;
  /**
   * Told once a checkout's payment is recorded as paid, with the buyer's email
   * from the Checkout Session read back from Stripe (never the event payload).
   * Sends the Blueprint delivery email after the response. It is called again
   * for a redelivered event; the email itself is claimed once per order in the
   * database. Nothing it does can change this handler's response.
   */
  onPaymentConfirmed?: (orderId: string, buyerEmail: string | null) => void;
};

type Ownership = { kind: "ours"; orderId: string } | { kind: "foreign" } | { kind: "corrupt" };

/** Our metadata, written by this server, says which environment and order it belongs to. */
export function ownershipOf(
  metadata: Stripe.Metadata | null | undefined,
  supabaseRef: string,
): Ownership {
  if (metadata?.product !== BLUEPRINT_PRODUCT || metadata.supabase_ref !== supabaseRef) {
    return { kind: "foreign" };
  }
  const orderId = metadata.order_id;
  return orderId && UUID.test(orderId) ? { kind: "ours", orderId } : { kind: "corrupt" };
}

function idOf(ref: string | { id: string } | null | undefined): string | null {
  if (!ref) return null;
  return typeof ref === "string" ? ref : ref.id;
}

type FactCore = Pick<
  StripeFact,
  "kind" | "sessionId" | "paymentIntentId" | "amountCents" | "currency" | "amountRefundedCents" | "disputed" | "reviewReason"
>;

const EMPTY: Omit<FactCore, "kind"> = {
  sessionId: null,
  paymentIntentId: null,
  amountCents: null,
  currency: null,
  amountRefundedCents: null,
  disputed: null,
  reviewReason: null,
};

/**
 * What the current Checkout Session proves. Null means nothing to record yet.
 * Stricter than `payment_status != unpaid`: this product always costs money and
 * launches without delayed payment methods, so anything but complete-and-paid is
 * an anomaly. A delayed method that Stripe offers anyway ends in review, never
 * in a paid order: `async_payment_succeeded` is not handled.
 *
 * Amounts: the price is tax-inclusive, so with Managed Payments tax comes out of
 * the 500 and the line item's and session's totals stay 500 USD. Adaptive
 * Pricing reports the buyer's local amount only in `presentment_details`. A
 * session whose total is not 500 USD, such as tax added on top, is an anomaly.
 */
export function checkoutFactFrom(session: Stripe.Checkout.Session, orderId: string): FactCore | null {
  if (session.status === "open") return null;
  if (session.status === "expired") {
    return { ...EMPTY, kind: "checkout_expired", sessionId: session.id };
  }

  const paymentIntentId = idOf(session.payment_intent);
  const items = session.line_items;
  const item = items?.data[0];
  const review = (reason: string): FactCore => ({
    ...EMPTY,
    kind: "checkout_review",
    sessionId: session.id,
    paymentIntentId,
    reviewReason: reason,
  });

  if (session.status !== "complete") return review("unexpected_session_status");
  if (session.mode !== "payment") return review("unexpected_mode");
  if (session.payment_status !== "paid") return review("unexpected_payment_status");
  if (session.client_reference_id !== orderId) return review("client_reference_mismatch");
  if (!paymentIntentId) return review("missing_payment_intent");
  if (
    !items ||
    items.has_more ||
    items.data.length !== 1 ||
    item?.quantity !== 1 ||
    item.amount_total !== BLUEPRINT_AMOUNT_CENTS ||
    item.currency !== BLUEPRINT_CURRENCY
  ) {
    return review("line_items_mismatch");
  }

  return {
    ...EMPTY,
    kind: "checkout_paid",
    sessionId: session.id,
    paymentIntentId,
    amountCents: session.amount_total,
    currency: session.currency,
  };
}

/** Refunded amount and dispute state, from the PaymentIntent's charge. */
export function reversalFactFrom(paymentIntent: Stripe.PaymentIntent): FactCore {
  const charge = paymentIntent.latest_charge;
  if (!charge || typeof charge === "string") {
    // Expansion is requested, so this means Stripe returned something unexpected.
    throw new Error("PaymentIntent charge was not expanded");
  }
  return {
    ...EMPTY,
    kind: "payment_reversal",
    paymentIntentId: paymentIntent.id,
    amountCents: charge.amount,
    currency: charge.currency,
    amountRefundedCents: charge.amount_refunded,
    disputed: charge.disputed,
  };
}

const received = () => NextResponse.json({ received: true });
const retryLater = () => NextResponse.json({ error: "Temporary failure." }, { status: 500 });

export async function handleStripeWebhook(req: Request, deps: WebhookDeps) {
  const signature = req.headers.get("stripe-signature");
  if (!signature) {
    logWarn("webhook rejected", { route: ROUTE, event: "signature_missing" });
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }

  // text(), not json(): verification needs the body exactly as sent.
  const rawBody = await req.text();

  let event: Stripe.Event;
  try {
    event = Stripe.webhooks.constructEvent(rawBody, signature, deps.config.webhookSecret);
  } catch {
    logWarn("webhook rejected", { route: ROUTE, event: "signature_invalid" });
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }

  // A test event here, or a live one on staging, means a misconfigured endpoint.
  if (event.livemode !== deps.config.livemode) {
    logError("webhook rejected", { route: ROUTE, event: "livemode_mismatch", reason: event.type });
    return NextResponse.json({ error: "Wrong Stripe mode." }, { status: 400 });
  }

  const isCheckout = (CHECKOUT_EVENT_TYPES as readonly string[]).includes(event.type);
  const isReversal = (REVERSAL_EVENT_TYPES as readonly string[]).includes(event.type);
  if (!isCheckout && !isReversal) {
    logInfo("webhook ignored", { route: ROUTE, event: "unhandled_type", reason: event.type });
    return received();
  }

  const snapshot = event.data.object as { id: string; metadata?: Stripe.Metadata | null; payment_intent?: string | { id: string } | null };
  const ignored = (why: string) => {
    logInfo("webhook ignored", { route: ROUTE, event: why, reason: event.type });
    return received();
  };

  let orderId: string;
  let fact: FactCore | null;
  let buyerEmail: string | null = null;
  try {
    if (isCheckout) {
      // Only to skip other environments' sessions; nothing is granted from it.
      if (ownershipOf(snapshot.metadata, deps.config.supabaseRef).kind === "foreign") {
        return ignored("foreign_session");
      }
      const session = await deps.stripe.retrieveSession(snapshot.id);
      if (session.id !== snapshot.id || session.livemode !== deps.config.livemode) {
        logError("webhook failed", { route: ROUTE, event: "retrieved_object_mismatch", reason: event.type });
        return retryLater();
      }
      const owner = ownershipOf(session.metadata, deps.config.supabaseRef);
      if (owner.kind === "foreign") return ignored("foreign_session");
      if (owner.kind === "corrupt") {
        logError("webhook ignored", { route: ROUTE, event: "corrupt_metadata", reason: event.type });
        return received();
      }
      orderId = owner.orderId;
      fact = checkoutFactFrom(session, orderId);
      buyerEmail = session.customer_details?.email ?? null;
    } else {
      const paymentIntentId = idOf(snapshot.payment_intent);
      if (!paymentIntentId) return ignored("no_payment_intent");
      const paymentIntent = await deps.stripe.retrievePaymentIntent(paymentIntentId);
      if (paymentIntent.id !== paymentIntentId || paymentIntent.livemode !== deps.config.livemode) {
        logError("webhook failed", { route: ROUTE, event: "retrieved_object_mismatch", reason: event.type });
        return retryLater();
      }
      const owner = ownershipOf(paymentIntent.metadata, deps.config.supabaseRef);
      if (owner.kind === "foreign") return ignored("foreign_payment");
      if (owner.kind === "corrupt") {
        logError("webhook ignored", { route: ROUTE, event: "corrupt_metadata", reason: event.type });
        return received();
      }
      orderId = owner.orderId;
      fact = reversalFactFrom(paymentIntent);
    }
  } catch {
    // Never treat a failed read as processed: Stripe will deliver again.
    logError("webhook failed", { route: ROUTE, event: "stripe_read_failed", reason: event.type });
    return retryLater();
  }

  if (!fact) return ignored("session_still_open");

  try {
    const result = await deps.orders.applyStripeFact({
      ...fact,
      eventId: event.id,
      eventType: event.type,
      livemode: event.livemode,
      orderId,
      stripeObjectId: snapshot.id,
    });
    const fields = { route: ROUTE, event: "stripe_event", reason: event.type, code: result.outcome };

    if (result.outcome === "unknown_order") {
      // This environment created it, so it must exist. Keep Stripe retrying.
      logError("expected order missing", fields);
      return retryLater();
    }
    if (result.outcome === "review_required") {
      logError("order needs review", fields);
    } else if (result.outcome === "applied" && result.entitlement === "revoked") {
      logWarn("eligibility revoked", fields);
    } else {
      logInfo("webhook processed", fields);
    }
    if (fact.kind === "checkout_paid" && result.payment_status === "paid" && deps.onPaymentConfirmed) {
      try {
        deps.onPaymentConfirmed(orderId, buyerEmail);
      } catch {
        logError("delivery email not scheduled", { route: ROUTE, event: "delivery_hook_failed", reason: event.type });
      }
    }
    return received();
  } catch {
    logError("webhook failed", { route: ROUTE, event: "apply_failed", reason: event.type });
    return retryLater();
  }
}
