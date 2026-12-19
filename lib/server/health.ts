// GET /api/health: can the app reach its database and score right now?
//
// An external monitor calls this every few minutes. Those calls also give the
// database regular activity, which keeps a Supabase Free plan project from
// being paused for inactivity.
//
// WHAT IT READS: the id of the active, frozen scoring dataset for the score
// version the app is running (SCORE_VERSION, never a fixed number, so a new
// version needs no change here). One row, found through the unique index
// scoring_dataset_versions_one_active. It never reads athlete or order data,
// and the id itself is never returned.
//
// RESPONSES
//   200 {"status":"ok","database":"ok"}        the row came back
//   503 {"status":"error","database":"error"}  read failed, timed out, or there
//                                              is no active dataset
// Because a dead database gives a 503 and not a 200, a plain uptime check
// detects it too; matching the text "database":"ok" is only an extra safeguard.
//
// A 503 is also correct, not a fault, while this code is live but the dataset
// for its score version is not yet active in that database.

import { NextResponse } from "next/server";

import { logError } from "./logging";

export const HEALTH_TIMEOUT_MS = 10_000;
/** Public route: repeated calls share one good read for this long. */
export const HEALTH_REUSE_MS = 30_000;

const ROUTE = "/api/health";

export type HealthDeps = {
  /** True when the active dataset was read. May throw. */
  readActiveDataset: (signal: AbortSignal) => Promise<boolean>;
  now?: () => number;
  timeoutMs?: number;
};

function respond(ok: boolean): NextResponse {
  const word = ok ? "ok" : "error";
  return NextResponse.json(
    { status: word, database: word },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}

export function createHealthHandler({
  readActiveDataset,
  now = Date.now,
  timeoutMs = HEALTH_TIMEOUT_MS,
}: HealthDeps): () => Promise<NextResponse> {
  let lastOkAt: number | null = null;
  let inFlight: Promise<boolean> | null = null;

  async function check(): Promise<boolean> {
    const startedAt = now();
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reason = "read_failed";
    try {
      const found = await Promise.race([
        readActiveDataset(controller.signal),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reason = "timeout";
            reject(new Error("timeout"));
            controller.abort();
          }, timeoutMs);
        }),
      ]);
      if (found) {
        lastOkAt = now();
        return true;
      }
      reason = "no_active_dataset";
    } catch {
      // Reported below. The database's own message is never logged or returned.
    } finally {
      clearTimeout(timer);
    }
    logError("health check failed", {
      route: ROUTE,
      event: "health_failed",
      reason,
      durationMs: now() - startedAt,
    });
    return false;
  }

  return async function handleHealth() {
    if (lastOkAt !== null && now() - lastOkAt < HEALTH_REUSE_MS) return respond(true);
    inFlight ??= check().finally(() => {
      inFlight = null;
    });
    return respond(await inFlight);
  };
}
