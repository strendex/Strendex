// The browser's side of GET and POST /api/blueprint/report.
//
// The page sends an order id at most. It never sends answers, a score or a
// payment status, and nothing it holds decides access: the server checks the
// browser's cookie, the payment and the entitlement on every request.
//
// Starting an attempt costs money, so nothing here repeats one. If the answer to
// a start is lost, the next read says what happened.

import { isRenderableResult, type BlueprintResult } from "@/lib/blueprint/reportTypes";

export const REPORT_ENDPOINT = "/api/blueprint/report";
const READ_TIMEOUT_MS = 15_000;
const START_TIMEOUT_MS = 30_000;

const SERVER_STATES = [
  "not_found", "confirming", "not_paid", "review", "revoked", "ready",
  "generating", "retry", "cooldown", "exhausted", "complete",
] as const;

export type DeliveryState = (typeof SERVER_STATES)[number] | "unavailable" | "rate_limited" | "unreachable";

export type Delivery = {
  state: DeliveryState;
  orderId: string | null;
  retryAfterSeconds: number | null;
  /** Only with state "complete": the original (ar-v11) report or a Blueprint v2 report. */
  result: BlueprintResult | null;
  /** The order's saved Blueprint link, for its owner. Absent when links are switched off. */
  savedLink?: string;
};

type FetchImpl = (input: string, init: RequestInit) => Promise<Response>;

const browserFetch: FetchImpl = (input, init) => globalThis.fetch(input, init);

function delivery(state: DeliveryState): Delivery {
  return { state, orderId: null, retryAfterSeconds: null, result: null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Enough of a finished report to render it, in either format. The server validated the rest. */
function asResult(value: unknown): BlueprintResult | null {
  return isRenderableResult(value) ? value : null;
}

/** Only a link to this site's open page, so nothing else can be shown as one. */
function savedLinkOf(value: unknown): boolean {
  if (typeof value !== "string" || value.length > 300) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.hostname === "localhost") && url.pathname === "/athlete-review/open" && url.hash.length > 1;
  } catch {
    return false;
  }
}

export function interpretDelivery(payload: unknown): Delivery {
  if (!isRecord(payload)) return delivery("unavailable");
  const state = payload.state;
  if (state === "rate_limited") return delivery("rate_limited");
  if (!SERVER_STATES.includes(state as (typeof SERVER_STATES)[number])) return delivery("unavailable");

  return {
    state: state as DeliveryState,
    orderId: typeof payload.orderId === "string" ? payload.orderId : null,
    retryAfterSeconds: typeof payload.retryAfterSeconds === "number" ? payload.retryAfterSeconds : null,
    // A start answers "complete" without the report: the next read has it.
    result: state === "complete" ? asResult(payload.result) : null,
    ...(savedLinkOf(payload.savedLink) ? { savedLink: payload.savedLink as string } : {}),
  };
}

async function send(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  outer: AbortSignal | undefined,
  fetchImpl: FetchImpl,
): Promise<Delivery> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, timeoutMs);
  if (outer?.aborted) abort();
  outer?.addEventListener("abort", abort);
  try {
    const res = await fetchImpl(url, { ...init, cache: "no-store", signal: controller.signal });
    return interpretDelivery(await res.json().catch(() => null));
  } catch {
    return delivery("unreachable");
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", abort);
  }
}

/** Where an order stands. `orderId` null asks for this browser's newest paid order. */
export function fetchDelivery(
  orderId: string | null,
  options: { signal?: AbortSignal; fetchImpl?: FetchImpl } = {},
): Promise<Delivery> {
  const url = orderId ? `${REPORT_ENDPOINT}?order=${encodeURIComponent(orderId)}` : REPORT_ENDPOINT;
  return send(url, { method: "GET" }, READ_TIMEOUT_MS, options.signal, options.fetchImpl ?? browserFetch);
}

/** Start one attempt. Not abortable: leaving the page must not cancel it. */
export function startGeneration(orderId: string, options: { fetchImpl?: FetchImpl } = {}): Promise<Delivery> {
  return send(
    REPORT_ENDPOINT,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order: orderId }),
      keepalive: true,
    },
    START_TIMEOUT_MS,
    undefined,
    options.fetchImpl ?? browserFetch,
  );
}

export type DeliveryAction = "start" | "check" | "contact" | "home" | "checkout" | "none";

export type DeliveryNotice = { title: string; message: string; action: DeliveryAction; label: string | null };

function minutes(seconds: number | null): string {
  if (seconds === null || seconds <= 0) return "in a few minutes";
  if (seconds > 90 * 60) {
    const hours = Math.ceil(seconds / 3600);
    return `in about ${hours} hours`;
  }
  const n = Math.ceil(seconds / 60);
  return `in ${n} minute${n === 1 ? "" : "s"}`;
}

/** What to say for every state that isn't the report or its progress screen. */
export function deliveryNotice(d: Delivery): DeliveryNotice {
  const notice = (title: string, message: string, action: DeliveryAction, label: string | null): DeliveryNotice => ({
    title, message, action, label,
  });

  switch (d.state) {
    case "confirming":
      return notice(
        "Payment not confirmed yet",
        "We haven’t received Stripe’s confirmation. If you paid, don’t pay again: check back in a few minutes in this browser.",
        "check", "Check again",
      );
    case "ready":
      return notice("Your Blueprint is ready to build", "Your payment is confirmed.", "start", "Build my Blueprint");
    case "retry":
      return notice(
        "Your Blueprint didn’t finish",
        "Your purchase is safe. Trying again is included and doesn’t charge you.",
        "start", "Try again",
      );
    case "cooldown":
      return notice(
        "We can’t build it right now",
        `Your purchase is safe. Try again ${minutes(d.retryAfterSeconds)}.`,
        "check", "Check again",
      );
    case "exhausted":
      return notice(
        "We need to look at this one",
        "Your Blueprint didn’t finish. Your purchase is safe. Contact us with your order reference, and don’t buy another.",
        "contact", "Contact us",
      );
    case "review":
      return notice(
        "Your order is being reviewed",
        "Your Blueprint isn’t available while we check your order. Contact us with your order reference.",
        "contact", "Contact us",
      );
    case "revoked":
      return notice(
        "This Blueprint isn’t available",
        "Its payment was refunded or disputed. Contact us if that looks wrong.",
        "contact", "Contact us",
      );
    case "not_paid":
      return notice(
        "This checkout wasn’t completed",
        "It closed without a recorded payment.",
        "checkout", "Back to my answers",
      );
    case "not_found":
      return notice(
        "No Blueprint in this browser",
        "A Blueprint opens in the browser that bought it, or from your saved Blueprint link. If you paid in another browser or device, open it there.",
        "home", "Back to Strendex",
      );
    case "rate_limited":
      return notice("Please wait a moment", "Too many tries. Your purchase is safe. Wait a minute, then check again.", "check", "Check again");
    case "unreachable":
      return notice("We couldn’t connect", "Check your connection and try again. Any purchase is safe.", "check", "Try again");
    default:
      return notice(
        "Blueprints are temporarily unavailable",
        "Any purchase is safe. Please check again later.",
        "check", "Check again",
      );
  }
}
