// The paywall's week 1 preview: POST /api/blueprint/preview with the same
// benchmark and answers checkout sends. Week 1 only ever arrives here; weeks
// 2–8 stay on the server. Any failure is null, and the paywall works without it.

import type { WeekView } from "@/lib/blueprint/reportView";
import type { ReportUnits } from "@/lib/blueprint/types";
import { buildCheckoutRequest } from "./checkoutClient";
import type { AssessmentAnswers, ResultSnapshotV1 } from "./types";

export const PREVIEW_ENDPOINT = "/api/blueprint/preview";
const TIMEOUT_MS = 12_000;
const UNIT_KEYS = ["kg-km", "kg-mi", "lb-km", "lb-mi"] as const;

export type WeekOnePreview = {
  views: Record<(typeof UNIT_KEYS)[number], WeekView>;
  showWeight: boolean;
  showRun: boolean;
  defaults: ReportUnits;
};

export const previewKey = (u: ReportUnits) => `${u.weight}-${u.run}` as (typeof UNIT_KEYS)[number];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isWeekView(v: unknown): v is WeekView {
  return (
    isRecord(v) &&
    typeof v.range === "string" &&
    typeof v.title === "string" &&
    typeof v.note === "string" &&
    Array.isArray(v.tiles) &&
    Array.isArray(v.sessions)
  );
}

/** The preview, or null for anything unexpected. */
export function interpretPreview(payload: unknown): WeekOnePreview | null {
  if (!isRecord(payload) || payload.state !== "ok" || !isRecord(payload.week)) return null;
  const { views, showWeight, showRun, defaults } = payload.week;
  if (!isRecord(views) || !UNIT_KEYS.every((k) => isWeekView(views[k]))) return null;
  if (typeof showWeight !== "boolean" || typeof showRun !== "boolean" || !isRecord(defaults)) return null;
  if ((defaults.weight !== "kg" && defaults.weight !== "lb") || (defaults.run !== "km" && defaults.run !== "mi")) return null;
  return {
    views: views as WeekOnePreview["views"],
    showWeight,
    showRun,
    defaults: { weight: defaults.weight, run: defaults.run },
  };
}

type FetchImpl = (input: string, init: RequestInit) => Promise<Response>;

export async function fetchWeekOnePreview(
  snapshot: ResultSnapshotV1,
  answers: Partial<AssessmentAnswers>,
  options: { signal?: AbortSignal; fetchImpl?: FetchImpl } = {},
): Promise<WeekOnePreview | null> {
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
