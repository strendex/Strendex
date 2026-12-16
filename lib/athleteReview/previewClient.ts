// The paywall's "A look inside" card: POST /api/blueprint/preview with the same
// benchmark and answers checkout sends. Only the first rows of the first
// session and the session count ever arrive here. Any failure is null, and the
// paywall works without it.

import { buildCheckoutRequest } from "./checkoutClient";
import type { AssessmentAnswers, ResultSnapshotV1 } from "./types";

export const PREVIEW_ENDPOINT = "/api/blueprint/preview";
const TIMEOUT_MS = 12_000;

export type LookInside = {
  /** "Monday". */
  day: string;
  kind: "lift" | "run";
  /** One to three rows, in the athlete's entered units. */
  items: { name: string; spec: string }[];
  /** Sessions in all eight weeks, this one included. */
  totalSessions: number;
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The preview, or null for anything unexpected. */
export function interpretPreview(payload: unknown): LookInside | null {
  if (!isRecord(payload) || payload.state !== "ok" || !isRecord(payload.session)) return null;
  const { day, kind, items, totalSessions } = payload.session;
  if (typeof day !== "string" || (kind !== "lift" && kind !== "run")) return null;
  if (!Array.isArray(items) || items.length < 1 || items.length > 3) return null;
  if (typeof totalSessions !== "number" || !Number.isInteger(totalSessions) || totalSessions < 2) return null;
  const rows: LookInside["items"] = [];
  for (const item of items as unknown[]) {
    if (!isRecord(item) || typeof item.name !== "string" || typeof item.spec !== "string") return null;
    rows.push({ name: item.name, spec: item.spec });
  }
  return { day, kind, items: rows, totalSessions };
}

type FetchImpl = (input: string, init: RequestInit) => Promise<Response>;

export async function fetchLookInside(
  snapshot: ResultSnapshotV1,
  answers: Partial<AssessmentAnswers>,
  options: { signal?: AbortSignal; fetchImpl?: FetchImpl } = {},
): Promise<LookInside | null> {
  const fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, TIMEOUT_MS);
  if (options.signal?.aborted) abort();
  options.signal?.addEventListener("abort", abort);
  try {
    const res = await fetchImpl(PREVIEW_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildCheckoutRequest(snapshot, answers)),
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return interpretPreview(await res.json().catch(() => null));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
  }
}
