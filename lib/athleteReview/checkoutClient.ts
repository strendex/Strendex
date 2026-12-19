// The browser's side of POST /api/blueprint/checkout. Nothing here sets a
// price, grants access or proves a payment: the server validates and freezes
// the questionnaire, and only a verified Stripe webhook marks an order paid.
//
// Client-safe: no React, no server imports. `fetch` is passed in by tests.

import { newIdempotencyKey } from "@/lib/tool/scoreSubmission";
import { confirmationsFor } from "./confirmations";
import { STEPS, visibleQuestions } from "./questions";
import type { AssessmentAnswers, ResultSnapshotV1 } from "./types";

export const CHECKOUT_ENDPOINT = "/api/blueprint/checkout";

const AVAILABILITY_TIMEOUT_MS = 10_000;
const CHECKOUT_TIMEOUT_MS = 30_000;

/**
 * Where a hosted Checkout Session may live. Stripe documents exactly this host
 * unless the account uses a custom Checkout domain, which Strendex does not
 * (stripe@23 Checkout.Session.url). Anything else is refused, never guessed at.
 */
export const TRUSTED_CHECKOUT_HOSTS: readonly string[] = ["checkout.stripe.com"];

export type CheckoutRequest = {
  benchmark: Record<string, unknown>;
  answers: Partial<AssessmentAnswers>;
};

/** What the athlete can do about a problem. */
export type ProblemAction = "retry" | "restart" | "answers" | "recalculate" | "open" | "none";

export type CheckoutProblem = {
  kind: "problem";
  code: string;
  message: string;
  action: ProblemAction;
  /** Set only when an untrusted address was refused: its hostname, for reporting. */
  blockedHost?: string;
};

export type CheckoutOutcome =
  | { kind: "redirect"; url: string }
  | { kind: "unavailable" }
  | CheckoutProblem;

export type Availability = "available" | "unavailable" | "unreachable";

type FetchImpl = (input: string, init?: RequestInit) => Promise<Response>;

// ── Request ─────────────────────────────────────────────────────────────────

/**
 * The completed questionnaire in the server's contract (validateBenchmark,
 * validateAnswers). Only visible answers are sent, in question order: the
 * server refuses answers to hidden questions, and a fixed order gives the same
 * questionnaire the same signature.
 */
export function buildCheckoutRequest(
  snapshot: ResultSnapshotV1,
  answers: Partial<AssessmentAnswers>,
): CheckoutRequest {
  const { inputs, benchmark } = snapshot;
  const hasRun = inputs.enduranceSeconds !== null;
  const visible: Record<string, unknown> = {};
  for (const step of STEPS) {
    for (const q of visibleQuestions(step, answers)) {
      if (answers[q.id] !== undefined) visible[q.id] = answers[q.id];
    }
  }
  for (const c of confirmationsFor(answers)) if (answers[c.id] === true) visible[c.id] = true;
  return {
    benchmark: {
      ...(inputs.sex ? { sex: inputs.sex } : {}),
      bodyweight_kg: inputs.bodyweightKg,
      bench_kg: inputs.benchKg,
      squat_kg: inputs.squatKg,
      deadlift_kg: inputs.deadliftKg,
      endurance_seconds: inputs.enduranceSeconds,
      run_distance: hasRun ? inputs.runDistance : null,
      run_seconds: hasRun ? inputs.runSeconds : null,
      unit_system: inputs.unitSystem,
      dataset_version_id: benchmark.datasetVersionId,
      score_version: benchmark.scoreVersion,
    },
    answers: visible as Partial<AssessmentAnswers>,
  };
}

// ── Purchase attempt key ────────────────────────────────────────────────────
//
// One key per purchase attempt: clicking again, refreshing, or coming back from
// a cancelled checkout with the same questionnaire reuses it, so the server
// replays the same order. A changed questionnaire is a different attempt.
//
// A new key can open a second payable checkout. Once an order is over 65 minutes
// old the server lets a new key replace it, even if it was paid and Stripe's
// confirmation is late. So the key is replaced only where its order cannot have
// been paid: the server set it aside before anyone saw its checkout, or refused
// the key itself. CHECKOUT_CLOSING and ORDER_NOT_OPEN keep it: those orders were
// shown, so they may have been paid. After ORDER_NOT_OPEN only the athlete can
// ask for a new attempt (startCheckout's newAttempt).

const ATTEMPT_KEY = "strendex_bp_checkout_attempt_v1";

const SPENT_KEY_CODES: ReadonlySet<string> = new Set([
  "CHECKOUT_UNAVAILABLE", // 502: the order was set aside unshown
  "IDEMPOTENCY_CONFLICT", // used for another questionnaire
  "INVALID_IDEMPOTENCY_KEY",
]);

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Tells questionnaires apart without storing a copy of the answers. Not a security measure: a collision only earns
 * IDEMPOTENCY_CONFLICT, which gets a new key.
 */
function signatureOf(request: CheckoutRequest): string {
  const text = JSON.stringify(request);
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}

export function attemptKeyFor(request: CheckoutRequest, makeKey: () => string = newIdempotencyKey): string {
  const store = storage();
  const signature = signatureOf(request);
  try {
    const saved = JSON.parse(store?.getItem(ATTEMPT_KEY) ?? "null") as { signature?: unknown; key?: unknown } | null;
    if (saved?.signature === signature && typeof saved.key === "string") return saved.key;
  } catch {
    // Corrupt: replaced below.
  }
  const key = makeKey();
  try {
    store?.setItem(ATTEMPT_KEY, JSON.stringify({ signature, key }));
  } catch {
    // Without storage the server still finds the open order by questionnaire.
  }
  return key;
}

function discardAttemptKey(): void {
  try {
    storage()?.removeItem(ATTEMPT_KEY);
  } catch {
    // ignore
  }
}

// ── Response ────────────────────────────────────────────────────────────────

/** The URL if it is an https address on a trusted Stripe Checkout host. */
export function trustedCheckoutUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    const trusted =
      url.protocol === "https:" &&
      TRUSTED_CHECKOUT_HOSTS.includes(url.hostname) &&
      url.port === "" &&
      url.username === "" &&
      url.password === "";
    return trusted ? url.href : null;
  } catch {
    return null;
  }
}

function hostnameOf(value: unknown): string {
  try {
    return new URL(String(value)).hostname || "none";
  } catch {
    return "invalid";
  }
}

const problem = (code: string, message: string, action: ProblemAction): CheckoutProblem => ({
  kind: "problem",
  code,
  message,
  action,
});

const TRY_AGAIN = "Checkout didn’t open. Your answers are saved.";

export const UNREACHABLE_MESSAGE =
  "We couldn’t reach checkout. Check your connection and try again. Your answers are saved.";

function closingMessage(retryAfter: string | null): string {
  const seconds = Number(retryAfter);
  if (!Number.isFinite(seconds) || seconds <= 0) return "Your previous checkout is closing. Try again shortly.";
  const minutes = Math.ceil(seconds / 60);
  return `Your previous checkout is closing. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}

/** Every answer the server can give, as something to do or say. */
export function interpretCheckoutResponse(
  status: number,
  payload: unknown,
  retryAfter: string | null,
): CheckoutOutcome {
  const body = typeof payload === "object" && payload !== null ? (payload as Record<string, unknown>) : {};

  if (status === 200) {
    const url = trustedCheckoutUrl(body.checkoutUrl);
    if (url) return { kind: "redirect", url };
    return {
      ...problem(
        "UNTRUSTED_CHECKOUT_URL",
        "Checkout returned an address we don’t recognize, so we didn’t open it. Your answers are saved.",
        "none",
      ),
      blockedHost: hostnameOf(body.checkoutUrl),
    };
  }

  // 503 is the route being switched off; the same code with 502 is Stripe failing.
  if (status === 503) return { kind: "unavailable" };

  const error = typeof body.error === "object" && body.error !== null ? (body.error as Record<string, unknown>) : {};
  const code = typeof error.code === "string" ? error.code : "UNKNOWN";
  const message = typeof error.message === "string" ? error.message : "";

  switch (code) {
    case "RATE_LIMITED":
      return problem(code, message || "Too many checkout attempts. Please wait a minute.", "retry");
    case "CHECKOUT_CLOSING":
      return problem(code, closingMessage(retryAfter), "retry");
    case "ORDER_NOT_OPEN":
      return problem(
        code,
        "This checkout is no longer open. If you already paid, open your Blueprint and don’t pay again. If you didn’t, you can start a new checkout.",
        "restart",
      );
    case "ALREADY_PURCHASED":
      return problem(
        code,
        "You already have an order for these answers, so we didn’t open another checkout.",
        "open",
      );
    case "RECALCULATE":
    case "INVALID_BENCHMARK":
      return problem(code, "Recalculate your score to continue. Your answers are saved.", "recalculate");
    case "INVALID_ANSWERS":
      return problem(code, "Some of your answers need another look before checkout.", "answers");
    case "FORBIDDEN_ORIGIN":
      return problem(code, "Payment isn’t available at this address.", "none");
    default:
      return problem(code, TRY_AGAIN, "retry");
  }
}

// ── Requests ────────────────────────────────────────────────────────────────

/** Runs `call` with a signal that aborts on timeout or with `outer`. */
async function withTimeout<T>(ms: number, outer: AbortSignal | undefined, call: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, ms);
  if (outer?.aborted) abort();
  outer?.addEventListener("abort", abort);
  try {
    return await call(controller.signal);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", abort);
  }
}

const browserFetch: FetchImpl = (input, init) => globalThis.fetch(input, init);

/** Whether this deployment can sell a Blueprint. Anything but a clear yes is no. */
export async function fetchCheckoutAvailability(
  options: { signal?: AbortSignal; fetchImpl?: FetchImpl } = {},
): Promise<Availability> {
  const fetchImpl = options.fetchImpl ?? browserFetch;
  try {
    return await withTimeout(AVAILABILITY_TIMEOUT_MS, options.signal, async (signal) => {
      const res = await fetchImpl(CHECKOUT_ENDPOINT, { method: "GET", cache: "no-store", signal });
      if (!res.ok) return "unavailable";
      const data = (await res.json().catch(() => null)) as { available?: unknown } | null;
      return data?.available === true ? "available" : "unavailable";
    });
  } catch {
    return "unreachable";
  }
}

async function post(
  request: CheckoutRequest,
  makeKey: () => string,
  signal: AbortSignal | undefined,
  fetchImpl: FetchImpl,
): Promise<CheckoutOutcome> {
  let outcome: CheckoutOutcome;
  try {
    outcome = await withTimeout(CHECKOUT_TIMEOUT_MS, signal, async (s) => {
      const res = await fetchImpl(CHECKOUT_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idempotency_key: attemptKeyFor(request, makeKey), ...request }),
        signal: s,
      });
      const payload: unknown = await res.json().catch(() => null);
      return interpretCheckoutResponse(res.status, payload, res.headers.get("Retry-After"));
    });
  } catch {
    // The server may still have acted on it, so the key is kept.
    return problem("UNREACHABLE", UNREACHABLE_MESSAGE, "retry");
  }
  if (outcome.kind === "problem" && SPENT_KEY_CODES.has(outcome.code)) discardAttemptKey();
  return outcome;
}

/**
 * Ask the server for this questionnaire's checkout. Never retries by itself.
 * `newAttempt` replaces the kept key and must come from the athlete's own choice.
 */
export async function startCheckout(
  snapshot: ResultSnapshotV1,
  answers: Partial<AssessmentAnswers>,
  options: { newAttempt?: boolean; signal?: AbortSignal; fetchImpl?: FetchImpl; makeKey?: () => string } = {},
): Promise<CheckoutOutcome> {
  if (options.newAttempt) discardAttemptKey();
  return post(
    buildCheckoutRequest(snapshot, answers),
    options.makeKey ?? newIdempotencyKey,
    options.signal,
    options.fetchImpl ?? browserFetch,
  );
}
