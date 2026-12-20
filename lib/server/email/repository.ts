// Persistence for email capture. Supabase is hidden behind this interface so
// the handlers can be tested without a database. Every call is one database
// function from migrations/20261221_01 and 20261221_02: the tables themselves
// are not readable by the server role.

import type { SupabaseClient } from "@supabase/supabase-js";

export type MarketingState = "none" | "pending" | "subscribed" | "unsubscribed";

export type SignupInput = {
  email: string;
  publicResultId: string;
  sourcePage: string;
  marketingTicked: boolean;
  wording: string;
  wordingVersion: string;
};

export type SignupResult =
  | { outcome: "recorded"; contactId: string; linkId: string; signupId: string; marketing: MarketingState }
  | { outcome: "unknown_result" };

export type StoredLink = { linkId: string; hybridScore: number; tier: string; calculatedAt: string };

/** The saved result row an emailed link opens. Parsed by the caller, fail closed. */
export type OpenedLinkRow = Record<string, unknown> & { contact_id: string };

export type ClaimOutcome =
  | { outcome: "claimed"; email: string; contactId: string }
  | { outcome: "already_sent" | "in_progress" | "exhausted" | "not_eligible" | "no_email" };

export type PaidOrder = { orderId: string; paidAt: string };

export interface EmailRepository {
  recordResultSignup(input: SignupInput): Promise<SignupResult>;
  resultLinksFor(email: string, limit: number): Promise<{ contactId: string | null; links: StoredLink[] }>;
  openResultLink(linkId: string): Promise<OpenedLinkRow | null>;
  recordMarketingEvent(
    contactId: string,
    action: "confirmed" | "unsubscribed",
    method: "confirm_link" | "preferences_page" | "one_click_header",
  ): Promise<{ outcome: "recorded" | "unchanged" | "unknown_contact"; marketing: MarketingState }>;
  touchContact(contactId: string): Promise<void>;
  claimDelivery(orderId: string, email: string | null, livemode: boolean): Promise<ClaimOutcome>;
  finishDelivery(orderId: string, sent: boolean, messageId: string | null, error: string | null): Promise<void>;
  deliveryRetryCandidates(limit: number): Promise<string[]>;
  paidOrdersFor(email: string, livemode: boolean, limit: number): Promise<{ contactId: string | null; orders: PaidOrder[] }>;
  cleanupStale(beforeIso: string, limit: number): Promise<number>;
}

export class EmailRepositoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailRepositoryError";
  }
}

const MARKETING_STATES: readonly MarketingState[] = ["none", "pending", "subscribed", "unsubscribed"];

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new EmailRepositoryError(`${what}: unexpected response`);
  }
  return value as Record<string, unknown>;
}

function str(row: Record<string, unknown>, key: string, what: string): string {
  const value = row[key];
  if (typeof value !== "string" || value.length === 0) throw new EmailRepositoryError(`${what}: ${key} missing`);
  return value;
}

function marketing(row: Record<string, unknown>, what: string): MarketingState {
  const value = row.marketing;
  if (!MARKETING_STATES.includes(value as MarketingState)) throw new EmailRepositoryError(`${what}: marketing invalid`);
  return value as MarketingState;
}

export function createSupabaseEmailRepository(supabase: SupabaseClient): EmailRepository {
  async function rpc(name: string, args: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await supabase.rpc(name, args);
    if (error) throw new EmailRepositoryError(`${name} failed`);
    return data;
  }

  return {
    async recordResultSignup(input) {
      const row = record(
        await rpc("email_record_result_signup", {
          p_email: input.email,
          p_public_result_id: input.publicResultId,
          p_source_page: input.sourcePage,
          p_marketing_ticked: input.marketingTicked,
          p_wording: input.wording,
          p_wording_version: input.wordingVersion,
        }),
        "signup",
      );
      if (row.outcome === "unknown_result") return { outcome: "unknown_result" };
      if (row.outcome !== "recorded") throw new EmailRepositoryError("signup: unexpected outcome");
      return {
        outcome: "recorded",
        contactId: str(row, "contact_id", "signup"),
        linkId: str(row, "link_id", "signup"),
        signupId: str(row, "signup_id", "signup"),
        marketing: marketing(row, "signup"),
      };
    },

    async resultLinksFor(email, limit) {
      const row = record(await rpc("email_result_links_for", { p_email: email, p_limit: limit }), "links");
      const contactId = typeof row.contact_id === "string" ? row.contact_id : null;
      const links = Array.isArray(row.links) ? row.links : [];
      return {
        contactId,
        links: links.map((raw) => {
          const link = record(raw, "links");
          const score = Number(link.hybrid_score);
          if (!Number.isFinite(score)) throw new EmailRepositoryError("links: score invalid");
          return {
            linkId: str(link, "link_id", "links"),
            hybridScore: score,
            tier: str(link, "tier", "links"),
            calculatedAt: str(link, "calculated_at", "links"),
          };
        }),
      };
    },

    async openResultLink(linkId) {
      const data = await rpc("email_open_result_link", { p_link_id: linkId });
      if (data === null) return null;
      const row = record(data, "open");
      str(row, "contact_id", "open");
      return row as OpenedLinkRow;
    },

    async recordMarketingEvent(contactId, action, method) {
      const row = record(
        await rpc("email_record_marketing_event", { p_contact_id: contactId, p_action: action, p_method: method }),
        "marketing",
      );
      const outcome = row.outcome;
      if (outcome !== "recorded" && outcome !== "unchanged" && outcome !== "unknown_contact") {
        throw new EmailRepositoryError("marketing: unexpected outcome");
      }
      return { outcome, marketing: marketing(row, "marketing") };
    },

    async touchContact(contactId) {
      await rpc("email_touch_contact", { p_contact_id: contactId });
    },

    async claimDelivery(orderId, email, livemode) {
      const row = record(
        await rpc("blueprint_claim_delivery_email", { p_order_id: orderId, p_email: email, p_livemode: livemode }),
        "claim",
      );
      switch (row.outcome) {
        case "claimed":
          return { outcome: "claimed", email: str(row, "email", "claim"), contactId: str(row, "contact_id", "claim") };
        case "already_sent":
        case "in_progress":
        case "exhausted":
        case "not_eligible":
        case "no_email":
          return { outcome: row.outcome };
        default:
          throw new EmailRepositoryError("claim: unexpected outcome");
      }
    },

    async finishDelivery(orderId, sent, messageId, error) {
      await rpc("blueprint_finish_delivery_email", {
        p_order_id: orderId,
        p_sent: sent,
        p_message_id: messageId,
        p_error: error,
      });
    },

    async deliveryRetryCandidates(limit) {
      const data = await rpc("blueprint_delivery_retry_candidates", { p_limit: limit });
      if (!Array.isArray(data)) throw new EmailRepositoryError("retry: unexpected response");
      return data.filter((id): id is string => typeof id === "string");
    },

    async paidOrdersFor(email, livemode, limit) {
      const row = record(
        await rpc("blueprint_paid_orders_for_email", { p_email: email, p_livemode: livemode, p_limit: limit }),
        "orders",
      );
      const orders = Array.isArray(row.orders) ? row.orders : [];
      return {
        contactId: typeof row.contact_id === "string" ? row.contact_id : null,
        orders: orders.map((raw) => {
          const order = record(raw, "orders");
          return { orderId: str(order, "order_id", "orders"), paidAt: str(order, "paid_at", "orders") };
        }),
      };
    },

    async cleanupStale(beforeIso, limit) {
      const data = await rpc("email_cleanup_stale", { p_before: beforeIso, p_limit: limit });
      const count = Number(data);
      if (!Number.isInteger(count)) throw new EmailRepositoryError("cleanup: unexpected response");
      return count;
    },
  };
}
