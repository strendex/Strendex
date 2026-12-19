// Persistence for Blueprint reports. Every call is one database function, which
// checks ownership, payment and entitlement itself: see
// migrations/20261125_01_blueprint_reports.sql and, for saved links,
// migrations/20261211_01_blueprint_order_links.sql. There is no table access here.

import type { SupabaseClient } from "@supabase/supabase-js";

export const REPORT_STATES = [
  "not_found", "confirming", "not_paid", "review", "revoked", "ready",
  "generating", "retry", "cooldown", "exhausted", "complete",
] as const;

export type ReportState = (typeof REPORT_STATES)[number];

export type ReportStatus = {
  state: ReportState;
  orderId: string | null;
  retryAfterSeconds: number | null;
  /** Only with state "complete". */
  report: unknown;
  schemaVersion: number | null;
};

export type ClaimResult =
  | { outcome: "claimed"; orderId: string; claimToken: string; attempt: number; snapshot: unknown; snapshotVersion: unknown }
  | { outcome: "refused"; status: ReportStatus };

/**
 * One browser's view of one order. `orderId` null means its newest paid order.
 * The browser that bought the order owns it, and so does any browser a saved
 * link added to that order (and to no other).
 */
export type Owner = { browserTokenHash: string; livemode: boolean };

export type AddBrowserOutcome = "added" | "already" | "not_found" | "full";

export type FinishedReport = {
  orderId: string;
  claimToken: string;
  report: unknown;
  schemaVersion: number;
  model: string;
  promptVersion: string;
  datasetVersionId: string;
  scoreVersion: string;
  inputTokens: number;
  outputTokens: number;
};

export type FailedAttempt = {
  orderId: string;
  claimToken: string;
  code: string;
  counted: boolean;
  retryAfterSeconds: number;
  inputTokens: number;
  outputTokens: number;
};

export interface ReportRepository {
  view(owner: Owner, orderId: string | null): Promise<ReportStatus>;
  claim(owner: Owner, orderId: string, leaseSeconds: number): Promise<ClaimResult>;
  complete(finished: FinishedReport): Promise<"stored" | "already_stored" | "lost_claim">;
  fail(failed: FailedAttempt): Promise<"recorded" | "lost_claim">;
  /** Lets one more browser open one paid order. Call only after checking the link's key. */
  addBrowser(orderId: string, browserTokenHash: string, livemode: boolean): Promise<AddBrowserOutcome>;
}

function toStatus(data: unknown): ReportStatus {
  const row = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
  if (!REPORT_STATES.includes(row.state as ReportState)) throw new Error("unexpected report state");
  return {
    state: row.state as ReportState,
    orderId: typeof row.order_id === "string" ? row.order_id : null,
    retryAfterSeconds: typeof row.retry_after_seconds === "number" ? row.retry_after_seconds : null,
    report: row.state === "complete" ? row.report : null,
    schemaVersion: typeof row.schema_version === "number" ? row.schema_version : null,
  };
}

export function createSupabaseReportRepository(supabase: SupabaseClient): ReportRepository {
  async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await supabase.rpc(name, args);
    if (error) throw error;
    return data;
  }

  return {
    async view(owner, orderId) {
      return toStatus(
        await call("blueprint_report_view", {
          p_browser_token_hash: owner.browserTokenHash,
          p_order_id: orderId,
          p_livemode: owner.livemode,
        }),
      );
    },

    async claim(owner, orderId, leaseSeconds) {
      const row = (await call("blueprint_claim_report", {
        p_order_id: orderId,
        p_browser_token_hash: owner.browserTokenHash,
        p_livemode: owner.livemode,
        p_lease_seconds: leaseSeconds,
      })) as Record<string, unknown>;
      if (row?.outcome === "refused") return { outcome: "refused", status: toStatus(row) };
      if (row?.outcome !== "claimed" || typeof row.claim_token !== "string" || typeof row.order_id !== "string") {
        throw new Error("unexpected claim outcome");
      }
      return {
        outcome: "claimed",
        orderId: row.order_id,
        claimToken: row.claim_token,
        attempt: Number(row.attempt),
        snapshot: row.snapshot,
        snapshotVersion: row.snapshot_version,
      };
    },

    async complete(f) {
      const result = await call("blueprint_complete_report", {
        p_order_id: f.orderId,
        p_claim_token: f.claimToken,
        p_report: f.report,
        p_schema_version: f.schemaVersion,
        p_model: f.model,
        p_prompt_version: f.promptVersion,
        p_dataset_version_id: f.datasetVersionId,
        p_score_version: f.scoreVersion,
        p_input_tokens: f.inputTokens,
        p_output_tokens: f.outputTokens,
      });
      if (result !== "stored" && result !== "already_stored" && result !== "lost_claim") {
        throw new Error("unexpected complete outcome");
      }
      return result;
    },

    async fail(f) {
      const result = await call("blueprint_fail_report", {
        p_order_id: f.orderId,
        p_claim_token: f.claimToken,
        p_code: f.code,
        p_counted: f.counted,
        p_retry_after_seconds: f.retryAfterSeconds,
        p_input_tokens: f.inputTokens,
        p_output_tokens: f.outputTokens,
      });
      if (result !== "recorded" && result !== "lost_claim") throw new Error("unexpected fail outcome");
      return result;
    },

    async addBrowser(orderId, browserTokenHash, livemode) {
      const result = await call("blueprint_add_order_browser", {
        p_order_id: orderId,
        p_browser_token_hash: browserTokenHash,
        p_livemode: livemode,
      });
      if (result !== "added" && result !== "already" && result !== "not_found" && result !== "full") {
        throw new Error("unexpected add browser outcome");
      }
      return result;
    },
  };
}
