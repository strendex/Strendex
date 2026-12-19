// Persistence for Performance Blueprint orders. Supabase is hidden behind this
// interface so the checkout and webhook logic can be tested without a database.
//
// Orders and their snapshots are created only by blueprint_open_checkout, which
// scopes everything to the buying browser. Application code may then attach a
// Checkout Session once. Payment, refund, dispute and eligibility changes go
// only through blueprint_apply_stripe_fact: see
// migrations/20261107_01_blueprint_orders_stripe_events.sql.

import type { SupabaseClient } from "@supabase/supabase-js";

export type PaymentStatus = "awaiting_payment" | "paid" | "expired" | "needs_review";

export type EntitlementState = "eligible" | "suspended" | "revoked";

export type Order = {
  id: string;
  paymentStatus: PaymentStatus;
  livemode: boolean;
  amountCents: number;
  currency: string;
  checkoutUrl: string | null;
  sessionExpiresAt: string | null;
  supersededAt: string | null;
  createdAt: string;
};

export type OpenCheckoutInput = {
  browserTokenHash: string;
  idempotencyKey: string;
  requestFingerprint: string;
  snapshot: unknown;
  snapshotVersion: number;
  livemode: boolean;
  amountCents: number;
  currency: string;
  allowRepeat: boolean;
};

export type OpenCheckoutResult =
  | { outcome: "created" | "replayed" | "existing_open"; order: Order }
  | { outcome: "key_conflict" | "already_purchased" };

export type ReconcileCandidate = { id: string; sessionId: string };

export type CleanupResult = { expired_unattached: number; snapshots_deleted: number };

export type AttachedSession = {
  sessionId: string;
  checkoutUrl: string;
  sessionExpiresAt: string;
};

export type FactKind = "checkout_paid" | "checkout_expired" | "checkout_review" | "payment_reversal";

/** One fact read from the Stripe API, never from a webhook payload. */
export type StripeFact = {
  eventId: string;
  eventType: string;
  livemode: boolean;
  orderId: string;
  stripeObjectId: string;
  kind: FactKind;
  sessionId: string | null;
  paymentIntentId: string | null;
  amountCents: number | null;
  currency: string | null;
  amountRefundedCents: number | null;
  disputed: boolean | null;
  reviewReason: string | null;
};

export type ApplyOutcome =
  | "applied"
  | "duplicate"
  | "ignored"
  | "review_required"
  | "unknown_order";

export type ApplyResult = {
  outcome: ApplyOutcome;
  payment_status?: PaymentStatus;
  entitlement?: EntitlementState | null;
};

export interface OrderRepository {
  /** Finds or creates this browser's order and snapshot, atomically. */
  openCheckout(input: OpenCheckoutInput): Promise<OpenCheckoutResult>;
  /**
   * Attaches a session once, and never to a superseded order. Otherwise returns
   * the order as stored, which the caller must check before showing any URL.
   */
  attachSession(orderId: string, session: AttachedSession): Promise<Order>;
  /** Sets aside this browser's order if its checkout URL was never stored. */
  supersedeUnshownOrder(orderId: string, browserTokenHash: string): Promise<boolean>;
  applyStripeFact(fact: StripeFact): Promise<ApplyResult>;
  /** Open orders whose session has certainly expired at Stripe, oldest first. */
  listReconcileCandidates(createdBefore: string, limit: number): Promise<ReconcileCandidate[]>;
  cleanupAbandoned(limit: number): Promise<CleanupResult>;
}

const ORDER_COLUMNS =
  "id,payment_status,livemode,amount_cents,currency,checkout_url,session_expires_at,superseded_at,created_at";

type OrderRow = {
  id: string;
  payment_status: PaymentStatus;
  livemode: boolean;
  amount_cents: number;
  currency: string;
  checkout_url: string | null;
  session_expires_at: string | null;
  superseded_at: string | null;
  created_at: string;
};

function toOrder(row: OrderRow): Order {
  return {
    id: row.id,
    paymentStatus: row.payment_status,
    livemode: row.livemode,
    amountCents: row.amount_cents,
    currency: row.currency,
    checkoutUrl: row.checkout_url,
    sessionExpiresAt: row.session_expires_at,
    supersededAt: row.superseded_at,
    createdAt: row.created_at,
  };
}

export function createSupabaseOrderRepository(supabase: SupabaseClient): OrderRepository {
  const orders = () => supabase.from("blueprint_orders");

  return {
    async openCheckout(input) {
      const { data, error } = await supabase.rpc("blueprint_open_checkout", {
        p_browser_token_hash: input.browserTokenHash,
        p_idempotency_key: input.idempotencyKey,
        p_request_fingerprint: input.requestFingerprint,
        p_snapshot: input.snapshot,
        p_snapshot_version: input.snapshotVersion,
        p_livemode: input.livemode,
        p_amount_cents: input.amountCents,
        p_currency: input.currency,
        p_allow_repeat: input.allowRepeat,
      });
      if (error) throw error;
      const result = data as { outcome: OpenCheckoutResult["outcome"]; order?: OrderRow };
      if (result.outcome === "key_conflict" || result.outcome === "already_purchased") {
        return { outcome: result.outcome };
      }
      if (!result.order) throw new Error("blueprint_open_checkout returned no order");
      return { outcome: result.outcome, order: toOrder(result.order) };
    },

    async attachSession(orderId, session) {
      const updated = await orders()
        .update({
          stripe_session_id: session.sessionId,
          checkout_url: session.checkoutUrl,
          session_expires_at: session.sessionExpiresAt,
          updated_at: new Date().toISOString(),
        })
        .eq("id", orderId)
        .is("stripe_session_id", null)
        .is("superseded_at", null)
        .select(ORDER_COLUMNS)
        .maybeSingle();
      if (updated.error) throw updated.error;
      if (updated.data) return toOrder(updated.data as OrderRow);

      const existing = await orders().select(ORDER_COLUMNS).eq("id", orderId).single();
      if (existing.error) throw existing.error;
      return toOrder(existing.data as OrderRow);
    },

    async supersedeUnshownOrder(orderId, browserTokenHash) {
      const { data, error } = await supabase.rpc("blueprint_supersede_unshown_order", {
        p_order_id: orderId,
        p_browser_token_hash: browserTokenHash,
      });
      if (error) throw error;
      return data === true;
    },

    async listReconcileCandidates(createdBefore, limit) {
      const { data, error } = await orders()
        .select("id,stripe_session_id")
        .eq("payment_status", "awaiting_payment")
        .not("stripe_session_id", "is", null)
        .lt("created_at", createdBefore)
        .order("created_at", { ascending: true })
        .limit(limit);
      if (error) throw error;
      return (data as { id: string; stripe_session_id: string }[]).map((row) => ({
        id: row.id,
        sessionId: row.stripe_session_id,
      }));
    },

    async cleanupAbandoned(limit) {
      const { data, error } = await supabase.rpc("blueprint_cleanup_abandoned", { p_limit: limit });
      if (error) throw error;
      return data as CleanupResult;
    },

    async applyStripeFact(fact) {
      const { data, error } = await supabase.rpc("blueprint_apply_stripe_fact", {
        p_event_id: fact.eventId,
        p_event_type: fact.eventType,
        p_livemode: fact.livemode,
        p_order_id: fact.orderId,
        p_stripe_object_id: fact.stripeObjectId,
        p_kind: fact.kind,
        p_session_id: fact.sessionId,
        p_payment_intent_id: fact.paymentIntentId,
        p_amount_cents: fact.amountCents,
        p_currency: fact.currency,
        p_amount_refunded_cents: fact.amountRefundedCents,
        p_disputed: fact.disputed,
        p_review_reason: fact.reviewReason,
      });
      if (error) throw error;
      return data as ApplyResult;
    },
  };
}
