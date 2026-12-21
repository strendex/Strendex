// GET /api/cron/blueprint-cleanup: the daily reconciliation and cleanup job.
//
//   1. Ask Stripe about every open order whose session has certainly expired,
//      and record the answer exactly as the webhook would. This also recovers a
//      payment whose webhook never arrived.
//   2. Delete the questionnaire snapshots of abandoned orders. The database
//      decides what is abandoned and refuses anything else.
//   3. Delete rate-limit counts (IP address, bucket, count) not used for
//      RATE_LIMIT_RETENTION_DAYS. It runs even if the steps above had failures.
//   4. Email upkeep (lib/server/email/service.ts runEmailMaintenance): retry
//      failed Blueprint delivery emails and delete email records past their
//      retention. Also runs even if the steps above had failures.
//
// Vercel Cron is best effort and can run a job twice or skip it, so every step
// is idempotent: synthetic event ids make reconciliation replay-safe, and the
// database function locks with SKIP LOCKED.

import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { logError, logInfo } from "@/lib/server/logging";
import type { MaintenanceResult } from "@/lib/server/email/service";
import { RATE_LIMIT_RETENTION_DAYS, type RateLimitStore } from "@/lib/server/rateLimit";

import type { PaymentEnvironment } from "./config";
import type { OrderRepository } from "./orderRepository";
import { SESSION_LIFETIME_SECONDS } from "./checkout";
import { checkoutFactFrom, ownershipOf, type StripeReader } from "./webhook";

const ROUTE = "/api/cron/blueprint-cleanup";
// Sessions expire one hour after their order; wait a further hour for Stripe.
const RECONCILE_AFTER_MS = (SESSION_LIFETIME_SECONDS + 60 * 60) * 1000;
const RECONCILE_LIMIT = 100;
const CLEANUP_LIMIT = 500;

export type CleanupDeps = {
  cronSecret: string;
  environment: PaymentEnvironment;
  orders: OrderRepository;
  stripe: StripeReader;
  rateLimits: RateLimitStore;
  /** Absent before the email migrations are applied. */
  emailMaintenance?: () => Promise<MaintenanceResult>;
  now?: () => number;
};

const DAY_MS = 24 * 60 * 60 * 1000;

function authorised(header: string | null, secret: string) {
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(header ?? "");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function handleCleanup(req: Request, deps: CleanupDeps) {
  if (!authorised(req.headers.get("authorization"), deps.cronSecret)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const now = deps.now ?? Date.now;

  let reconciled = 0;
  let failures = 0;
  try {
    const candidates = await deps.orders.listReconcileCandidates(
      new Date(now() - RECONCILE_AFTER_MS).toISOString(),
      RECONCILE_LIMIT,
    );
    for (const candidate of candidates) {
      try {
        const session = await deps.stripe.retrieveSession(candidate.sessionId);
        const owner = ownershipOf(session.metadata, deps.environment.supabaseRef);
        if (
          session.id !== candidate.sessionId ||
          session.livemode !== deps.environment.livemode ||
          owner.kind !== "ours" ||
          owner.orderId !== candidate.id
        ) {
          failures += 1;
          continue;
        }
        const fact = checkoutFactFrom(session, candidate.id);
        if (!fact) continue;
        await deps.orders.applyStripeFact({
          ...fact,
          eventId: `reconcile:${session.id}:${fact.kind}`,
          eventType: "reconciliation",
          livemode: session.livemode,
          orderId: candidate.id,
          stripeObjectId: session.id,
        });
        reconciled += 1;
      } catch {
        failures += 1;
      }
    }

    const cleaned = await deps.orders.cleanupAbandoned(CLEANUP_LIMIT);

    let rateLimitsDeleted = 0;
    try {
      rateLimitsDeleted = await deps.rateLimits.deleteUnusedSince(
        new Date(now() - RATE_LIMIT_RETENTION_DAYS * DAY_MS).toISOString(),
      );
    } catch {
      failures += 1;
    }

    let email: MaintenanceResult = { retried: 0, failed: 0, deleted: 0 };
    if (deps.emailMaintenance) {
      try {
        email = await deps.emailMaintenance();
        failures += email.failed;
      } catch {
        failures += 1;
      }
    }

    const fields = {
      route: ROUTE,
      event: "cleanup",
      reason: `reconciled=${reconciled} failed=${failures} expired=${cleaned.expired_unattached} deleted=${cleaned.snapshots_deleted} rate_limits_deleted=${rateLimitsDeleted} emails_retried=${email.retried} email_retry_failed=${email.failed} email_contacts_deleted=${email.deleted}`,
    };
    // A failed invocation is what shows up in Vercel's cron log.
    if (failures > 0) {
      logError("cleanup incomplete", fields);
    } else {
      logInfo("cleanup done", fields);
    }
    return NextResponse.json(
      {
        reconciled,
        failures,
        ...cleaned,
        rate_limits_deleted: rateLimitsDeleted,
        ...(deps.emailMaintenance ? { emails_retried: email.retried, email_contacts_deleted: email.deleted } : {}),
      },
      { status: failures > 0 ? 500 : 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    logError("cleanup failed", { route: ROUTE, event: "cleanup_failed" });
    return NextResponse.json({ error: "Cleanup failed." }, { status: 500 });
  }
}
