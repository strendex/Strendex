// Group 3 — Stripe payment foundation, browser binding and questionnaire
// snapshots. Signatures use the real Stripe library with fixture secrets. The
// database and Stripe API are fakes, and any network attempt fails the test.
// The database rules themselves run in a real Postgres: tests/sql/run-disposable.sh.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { createClient } from "@supabase/supabase-js";
import Stripe from "stripe";

import { buildCheckoutRequest, startCheckout, type CheckoutProblem } from "../lib/athleteReview/checkoutClient";
import { BLUEPRINT_PRICE } from "../lib/athleteReview/pricing";
import { QUESTIONS } from "../lib/athleteReview/questions";
import type { AssessmentAnswers, ResultSnapshotV1 } from "../lib/athleteReview/types";
import { poundsToKilograms, toCanonicalEnduranceSeconds, type RunDistance } from "../lib/scoring/core";
import {
  LOCAL_COOKIE_NAME,
  SECURE_COOKIE_NAME,
  hashBrowserToken,
  newBrowserToken,
  questionnaireFingerprint,
  readBrowserToken,
} from "../lib/server/payments/browserSession";
import {
  SESSION_LIFETIME_SECONDS,
  buildSessionParams,
  handleCheckout,
  stripeIdempotencyKey,
  type CheckoutDeps,
  type CreateSession,
} from "../lib/server/payments/checkout";
import { handleCleanup } from "../lib/server/payments/cleanup";
import { RATE_LIMIT_RETENTION_DAYS, createSupabaseRateLimitStore } from "../lib/server/rateLimit";
import {
  loadCheckoutConfig,
  loadWebhookConfig,
  resolvePaymentEnvironment,
  type CheckoutConfig,
  type WebhookConfig,
} from "../lib/server/payments/config";
import {
  createSupabaseOrderRepository,
  type ApplyResult,
  type AttachedSession,
  type CleanupResult,
  type OpenCheckoutInput,
  type OpenCheckoutResult,
  type Order,
  type OrderRepository,
  type ReconcileCandidate,
  type StripeFact,
} from "../lib/server/payments/orderRepository";
import {
  BLUEPRINT_AMOUNT_CENTS,
  BLUEPRINT_PRODUCT,
  BLUEPRINT_PRODUCT_NAME,
  BLUEPRINT_TAX_CODE,
} from "../lib/server/payments/product";
import { buildSnapshot, canonicalJson } from "../lib/server/payments/questionnaire";
import {
  HANDLED_EVENT_TYPES,
  checkoutFactFrom,
  handleStripeWebhook,
  type StripeReader,
} from "../lib/server/payments/webhook";
import * as checkoutRoute from "../app/api/blueprint/checkout/route";
import * as cleanupRoute from "../app/api/cron/blueprint-cleanup/route";
import * as webhookRoute from "../app/api/stripe/webhook/route";
import { SCORE_VERSION } from "./helpers/v2";

const STAGING = "rnifjhxnxopyrueakxpz";
const PRODUCTION = "rgnwrlivldzqeaxhhvet";
const STAGING_URL = `https://${STAGING}.supabase.co`;
const PRODUCTION_URL = `https://${PRODUCTION}.supabase.co`;
const TEST_KEY = "sk_test_fixture_not_a_real_key";
const LIVE_KEY = "sk_live_fixture_not_a_real_key";
const WEBHOOK_SECRET = "whsec_fixture_not_a_real_secret";
const CRON_SECRET = "cron-fixture-secret-0123456789abcdefghij";
const SITE = "https://staging.example.com";
const ORDER_ID = "11111111-2222-4333-8444-555555555555";
const SESSION_ID = "cs_test_fixture_session";
const PI_ID = "pi_fixture_payment";
const CHECKOUT_URL = "https://checkout.stripe.com/c/pay/cs_test_fixture_session";
const NOW = Date.parse("2026-11-07T12:00:00.000Z");
const IDEMPOTENCY_KEY = "attempt-0001-fixture";
const OUR_METADATA = { order_id: ORDER_ID, product: BLUEPRINT_PRODUCT, supabase_ref: STAGING };
const DATASET = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const INJURY_TEXT = "Left knee pain on stairs since March";

const realFetch = globalThis.fetch;

beforeEach(() => {
  globalThis.fetch = (async () => {
    throw new Error("Network access is not allowed in payment tests.");
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  mock.restoreAll();
});

function captureLogs() {
  const lines: string[] = [];
  const push = (line: unknown) => void lines.push(String(line));
  mock.method(console, "log", push);
  mock.method(console, "warn", push);
  mock.method(console, "error", push);
  return lines;
}

function benchmark() {
  return {
    bodyweight_kg: 90, bench_kg: 110, squat_kg: 150, deadlift_kg: 190, endurance_seconds: 6900,
    run_distance: "half", run_seconds: 6900, unit_system: "kg", dataset_version_id: DATASET, score_version: SCORE_VERSION,
  };
}

/** Every required answer, from an adult who chose the injury answer and ticked its box. */
function answers(overrides: Record<string, unknown> = {}): Partial<AssessmentAnswers> {
  const out: Record<string, unknown> = {};
  for (const q of QUESTIONS) {
    if (q.showIf && !q.showIf(out as Partial<AssessmentAnswers>)) continue;
    if (q.id === "mainConstraint") out[q.id] = "injury";
    else if (q.id === "ageRange") out[q.id] = "25_34";
    else if (!q.required) continue;
    else if (q.kind === "options") {
      const excluded = q.excludeValue?.(out as Partial<AssessmentAnswers>);
      out[q.id] = q.options!.find((o) => o.value !== excluded)!.value;
    } else if (q.kind === "count" || q.kind === "number") out[q.id] = q.min ?? 1;
    else out[q.id] = "Test answer";
  }
  return { ...out, injuryAccepted: true, ...overrides } as Partial<AssessmentAnswers>;
}

function body(overrides: Record<string, unknown> = {}) {
  return { idempotency_key: IDEMPOTENCY_KEY, benchmark: benchmark(), answers: answers(), ...overrides };
}

// --- a fake order store that follows the database's rules -------------------------

type StoredOrder = Order & { tokenHash: string; key: string; fingerprint: string; snapshot: unknown };

class FakeOrders implements OrderRepository {
  orders: StoredOrder[] = [];
  opened: OpenCheckoutInput[] = [];
  superseded: string[] = [];
  facts: StripeFact[] = [];
  applyResult: ApplyResult = { outcome: "applied", payment_status: "paid", entitlement: "eligible" };
  applyError: Error | null = null;
  openError: Error | null = null;
  candidates: ReconcileCandidate[] = [];
  candidateQuery: { createdBefore: string; limit: number } | null = null;
  cleanupResult: CleanupResult = { expired_unattached: 0, snapshots_deleted: 0 };
  cleanupCalls = 0;

  constructor(private readonly clock: () => number = () => NOW) {}

  private view(o: StoredOrder): Order {
    return {
      id: o.id, paymentStatus: o.paymentStatus, livemode: o.livemode, amountCents: o.amountCents, currency: o.currency,
      checkoutUrl: o.checkoutUrl, sessionExpiresAt: o.sessionExpiresAt, supersededAt: o.supersededAt, createdAt: o.createdAt,
    };
  }

  seed(order: Partial<StoredOrder> & { tokenHash: string; fingerprint: string }) {
    const stored: StoredOrder = {
      id: `00000000-0000-4000-8000-${String(this.orders.length + 1).padStart(12, "0")}`,
      paymentStatus: "awaiting_payment", livemode: false, amountCents: 500, currency: "usd",
      checkoutUrl: null, sessionExpiresAt: null, supersededAt: null, createdAt: new Date(this.clock()).toISOString(),
      key: `seeded-${this.orders.length}`, snapshot: {}, ...order,
    };
    this.orders.push(stored);
    return stored;
  }

  async openCheckout(input: OpenCheckoutInput): Promise<OpenCheckoutResult> {
    this.opened.push(input);
    if (this.openError) throw this.openError;
    const mine = this.orders.filter((o) => o.tokenHash === input.browserTokenHash);
    const byKey = mine.find((o) => o.key === input.idempotencyKey);
    if (byKey) {
      return byKey.fingerprint === input.requestFingerprint
        ? { outcome: "replayed", order: this.view(byKey) }
        : { outcome: "key_conflict" };
    }
    const open = mine.find((o) => o.fingerprint === input.requestFingerprint && o.paymentStatus === "awaiting_payment" && !o.supersededAt);
    if (open) {
      // Past its payable window the database replaces it, paid or not.
      if (Date.parse(open.createdAt) > this.clock() - 65 * 60_000) return { outcome: "existing_open", order: this.view(open) };
      open.supersededAt = new Date(this.clock()).toISOString();
    }
    if (!input.allowRepeat && mine.some((o) => o.fingerprint === input.requestFingerprint && ["paid", "needs_review"].includes(o.paymentStatus))) {
      return { outcome: "already_purchased" };
    }
    const created = this.seed({ tokenHash: input.browserTokenHash, key: input.idempotencyKey, fingerprint: input.requestFingerprint, snapshot: input.snapshot });
    return { outcome: "created", order: this.view(created) };
  }

  async attachSession(orderId: string, session: AttachedSession) {
    const order = this.orders.find((o) => o.id === orderId)!;
    if (!order.checkoutUrl && !order.supersededAt) Object.assign(order, { checkoutUrl: session.checkoutUrl, sessionExpiresAt: session.sessionExpiresAt });
    return this.view(order);
  }

  async supersedeUnshownOrder(orderId: string, browserTokenHash: string) {
    const order = this.orders.find((o) => o.id === orderId && o.tokenHash === browserTokenHash);
    if (!order || order.checkoutUrl || order.supersededAt || order.paymentStatus !== "awaiting_payment") return false;
    order.supersededAt = new Date(this.clock()).toISOString();
    this.superseded.push(orderId);
    return true;
  }

  async applyStripeFact(fact: StripeFact) {
    if (this.applyError) throw this.applyError;
    this.facts.push(fact);
    return this.applyResult;
  }

  async listReconcileCandidates(createdBefore: string, limit: number) {
    this.candidateQuery = { createdBefore, limit };
    return this.candidates;
  }

  async cleanupAbandoned() {
    this.cleanupCalls += 1;
    return this.cleanupResult;
  }
}

// --- configuration -------------------------------------------------------------

describe("payment environment is bound to the database", () => {
  const staging = { NEXT_PUBLIC_SUPABASE_URL: STAGING_URL, STRIPE_SECRET_KEY: TEST_KEY };
  const production = { NEXT_PUBLIC_SUPABASE_URL: PRODUCTION_URL, STRIPE_SECRET_KEY: LIVE_KEY, VERCEL_ENV: "production" };

  it("staging takes test keys, on any deployment", () => {
    for (const vercel of [undefined, "development", "preview", "production"]) {
      assert.deepEqual(resolvePaymentEnvironment({ ...staging, VERCEL_ENV: vercel }), {
        ok: true,
        value: { supabaseRef: STAGING, livemode: false, secretKey: TEST_KEY },
      });
    }
  });

  it("a live key never runs against staging, and a test key never against production", () => {
    for (const vercel of [undefined, "preview", "production"]) {
      assert.deepEqual(resolvePaymentEnvironment({ ...staging, VERCEL_ENV: vercel, STRIPE_SECRET_KEY: LIVE_KEY }), {
        ok: false,
        reason: "secret_key_wrong_mode",
      });
    }
    assert.deepEqual(resolvePaymentEnvironment({ ...production, STRIPE_SECRET_KEY: TEST_KEY }), { ok: false, reason: "secret_key_wrong_mode" });
    assert.equal(resolvePaymentEnvironment(production).ok, true);
  });

  it("refuses the production database outside a production deployment, and any other database", () => {
    for (const vercel of [undefined, "preview", "development"]) {
      assert.deepEqual(resolvePaymentEnvironment({ ...production, VERCEL_ENV: vercel }), { ok: false, reason: "production_database_outside_production" });
    }
    for (const url of [undefined, "https://abcdefghijklmnopqrst.supabase.co", `http://${STAGING}.supabase.co`, `https://${STAGING}.supabase.co.evil.example`, "not a url"]) {
      assert.deepEqual(resolvePaymentEnvironment({ ...staging, NEXT_PUBLIC_SUPABASE_URL: url }), { ok: false, reason: "unknown_supabase_project" });
    }
  });

  it("accepts restricted keys and refuses publishable ones", () => {
    assert.equal(resolvePaymentEnvironment({ ...staging, STRIPE_SECRET_KEY: "rk_test_fixture" }).ok, true);
    assert.equal(resolvePaymentEnvironment({ ...staging, STRIPE_SECRET_KEY: "pk_test_fixture" }).ok, false);
  });

  it("keeps checkout off unless enabled, and requires the real origin in production", () => {
    for (const flag of [undefined, "", "false", "TRUE", "1"]) {
      assert.deepEqual(loadCheckoutConfig({ ...staging, BLUEPRINT_CHECKOUT_ENABLED: flag, BLUEPRINT_SITE_ORIGIN: SITE }), { ok: false, reason: "checkout_disabled" });
    }
    const enabled = { ...staging, BLUEPRINT_CHECKOUT_ENABLED: "true" };
    for (const origin of [undefined, "http://example.com", "https://example.com/path"]) {
      assert.equal(loadCheckoutConfig({ ...enabled, BLUEPRINT_SITE_ORIGIN: origin }).ok, false);
    }
    assert.equal(loadCheckoutConfig({ ...enabled, BLUEPRINT_SITE_ORIGIN: "http://localhost:3000" }).ok, true);
    const live = { ...production, BLUEPRINT_CHECKOUT_ENABLED: "true" };
    assert.equal(loadCheckoutConfig({ ...live, BLUEPRINT_SITE_ORIGIN: "https://www.strendex.fit" }).ok, true);
    assert.equal(loadCheckoutConfig({ ...live, BLUEPRINT_SITE_ORIGIN: SITE }).ok, false);
  });

  it("gives the webhook the same binding plus a signing secret", () => {
    assert.deepEqual(loadWebhookConfig(staging), { ok: false, reason: "webhook_secret_missing" });
    assert.equal(loadWebhookConfig({ ...staging, NEXT_PUBLIC_SUPABASE_URL: PRODUCTION_URL, STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET }).ok, false);
    const ok = loadWebhookConfig({ ...staging, STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET });
    assert.equal(ok.ok && ok.value.supabaseRef, STAGING);
  });
});

describe("the deployed routes are inert without configuration", () => {
  const NAMES = ["BLUEPRINT_GENERATION_ENABLED", "BLUEPRINT_OPENAI_API_KEY", "ATHLETE_REVIEW_DAILY_CAP", "BLUEPRINT_CHECKOUT_ENABLED", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "BLUEPRINT_SITE_ORIGIN", "VERCEL_ENV", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "CRON_SECRET"];
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    saved = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
    for (const name of NAMES) delete process.env[name];
    captureLogs();
  });

  afterEach(() => {
    for (const name of NAMES) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  it("checkout and webhook return 503", async () => {
    assert.equal((await checkoutRoute.POST(checkoutRequest(body()))).status, 503);
    assert.equal((await webhookRoute.POST(signedRequest(eventPayload("checkout.session.completed", { id: SESSION_ID })))).status, 503);
  });

  it("says payment is unavailable, and nothing else", async () => {
    const res = checkoutRoute.GET();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("set-cookie"), null);
    assert.deepEqual(await res.json(), { available: false });
  });

  // What a Blueprint needs to be written, not just paid for.
  const GENERATION = { BLUEPRINT_GENERATION_ENABLED: "true", BLUEPRINT_OPENAI_API_KEY: "sk-fixture", ATHLETE_REVIEW_DAILY_CAP: "10" };

  it("offers payment only with checkout, the webhook and generation all configured", async () => {
    const full = { ...GENERATION, BLUEPRINT_CHECKOUT_ENABLED: "true", NEXT_PUBLIC_SUPABASE_URL: STAGING_URL, STRIPE_SECRET_KEY: TEST_KEY, BLUEPRINT_SITE_ORIGIN: SITE, STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET };
    const available = async (env: Record<string, string | undefined>) => {
      for (const name of NAMES) delete process.env[name];
      for (const [k, v] of Object.entries(env)) if (v !== undefined) process.env[k] = v;
      return await checkoutRoute.GET().json();
    };
    assert.deepEqual(await available(full), { available: true });
    for (const name of Object.keys(full)) {
      assert.deepEqual(await available({ ...full, [name]: undefined }), { available: false }, name);
    }
    assert.deepEqual(await available({ ...full, BLUEPRINT_CHECKOUT_ENABLED: "1" }), { available: false });
    assert.deepEqual(await available({ ...full, ATHLETE_REVIEW_DAILY_CAP: "0" }), { available: false });
    assert.deepEqual(await available({ ...full, STRIPE_SECRET_KEY: LIVE_KEY }), { available: false });
    assert.deepEqual(await available({ ...full, NEXT_PUBLIC_SUPABASE_URL: PRODUCTION_URL, STRIPE_SECRET_KEY: LIVE_KEY, VERCEL_ENV: "preview" }), { available: false });
  });

  it("POST refuses to open a checkout without a valid webhook secret, exactly as when it is off", async () => {
    const lines = captureLogs();
    const full = { ...GENERATION, BLUEPRINT_CHECKOUT_ENABLED: "true", NEXT_PUBLIC_SUPABASE_URL: STAGING_URL, STRIPE_SECRET_KEY: TEST_KEY, BLUEPRINT_SITE_ORIGIN: SITE, SUPABASE_SERVICE_ROLE_KEY: "fixture-service-key" };
    const off = await (await checkoutRoute.POST(checkoutRequest(body()))).json();
    Object.assign(process.env, full);
    for (const secret of [undefined, "", "not-a-webhook-secret", "whsec_", "whsec_has spaces"]) {
      if (secret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
      else process.env.STRIPE_WEBHOOK_SECRET = secret;
      const res = await checkoutRoute.POST(checkoutRequest(body()));
      assert.equal(res.status, 503, String(secret));
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.equal(res.headers.get("set-cookie"), null);
      assert.deepEqual(await res.json(), off);
      assert.deepEqual(await checkoutRoute.GET().json(), { available: false });
    }
    assert.match(lines.join("\n"), /webhook_secret_missing/);
    assert.doesNotMatch(lines.join("\n"), /not-a-webhook-secret|fixture/);
    // Control: the same environment with a valid secret gets past the gate, to
    // the request checks, before any database or Stripe call.
    process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
    const res = await checkoutRoute.POST(checkoutRequest(body(), { "Content-Type": "text/plain" }));
    assert.equal(res.status, 415);
  });

  it("webhook refuses a live key on staging even with a signing secret", async () => {
    Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: STAGING_URL, STRIPE_SECRET_KEY: LIVE_KEY, STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET });
    assert.equal((await webhookRoute.POST(signedRequest(eventPayload("checkout.session.completed", { id: SESSION_ID })))).status, 503);
  });

  it("cleanup returns 503 without a strong cron secret or a valid environment", async () => {
    const req = () => new Request(`${SITE}/api/cron/blueprint-cleanup`, { headers: { authorization: `Bearer ${CRON_SECRET}` } });
    assert.equal((await cleanupRoute.GET(req())).status, 503);
    process.env.CRON_SECRET = "short";
    assert.equal((await cleanupRoute.GET(req())).status, 503);
    process.env.CRON_SECRET = CRON_SECRET;
    assert.equal((await cleanupRoute.GET(req())).status, 503);
  });
});

// --- browser binding and snapshots -------------------------------------------------

describe("browser token", () => {
  it("is 256 bits of randomness, and only its hash is ever stored", () => {
    const tokens = new Set(Array.from({ length: 200 }, newBrowserToken));
    assert.equal(tokens.size, 200);
    for (const token of tokens) assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    const token = newBrowserToken();
    assert.equal(hashBrowserToken(token), createHash("sha256").update(token).digest("hex"));
    assert.notEqual(hashBrowserToken(token), token);
  });

  it("reads exactly one well-formed cookie of the right name, and nothing else", () => {
    const token = newBrowserToken();
    const req = (cookie: string) => new Request(SITE, { headers: { cookie } });
    assert.equal(readBrowserToken(req(`a=b; ${SECURE_COOKIE_NAME}=${token}; c=d`), SITE), token);
    assert.equal(readBrowserToken(req(`${LOCAL_COOKIE_NAME}=${token}`), SITE), null);
    assert.equal(readBrowserToken(req(`${SECURE_COOKIE_NAME}=${token}; ${SECURE_COOKIE_NAME}=${newBrowserToken()}`), SITE), null);
    for (const bad of ["", "short", `${token}x`, "../../etc/passwd/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", `${token.slice(0, 42)}=`]) {
      assert.equal(readBrowserToken(req(`${SECURE_COOKIE_NAME}=${bad}`), SITE), null, bad);
    }
    assert.equal(readBrowserToken(req(`${LOCAL_COOKIE_NAME}=${token}`), "http://localhost:3000"), token);
  });

  it("fingerprints the questionnaire with a key only the browser holds", () => {
    const built = buildSnapshot(benchmark(), answers());
    assert.ok(built.ok);
    const token = newBrowserToken();
    const fingerprint = questionnaireFingerprint(token, built.canonical);
    assert.match(fingerprint, /^[0-9a-f]{64}$/);
    assert.equal(questionnaireFingerprint(token, built.canonical), fingerprint);
    assert.notEqual(questionnaireFingerprint(newBrowserToken(), built.canonical), fingerprint);
    assert.notEqual(createHash("sha256").update(built.canonical).digest("hex"), fingerprint);
  });
});

describe("questionnaire snapshot", () => {
  it("is validated by the Group 1 and Group 2 rules and normalised", () => {
    const built = buildSnapshot(benchmark(), answers());
    assert.ok(built.ok);
    assert.deepEqual(Object.keys(built.snapshot).sort(), ["answers", "benchmark"]);
    assert.equal(built.snapshot.benchmark.bodyweightKg, 90);
    assert.equal(built.snapshot.answers.injuryAccepted, true);
  });

  it("is the same text whatever order the browser sent the fields in", () => {
    const a = buildSnapshot(benchmark(), answers());
    const reversed = Object.fromEntries(Object.entries(answers()).reverse());
    const b = buildSnapshot(Object.fromEntries(Object.entries(benchmark()).reverse()), reversed);
    assert.ok(a.ok && b.ok);
    assert.equal(a.canonical, b.canonical);
    assert.equal(canonicalJson({ b: 1, a: [2, { d: undefined, c: 3 }] }), '{"a":[2,{"c":3}],"b":1}');
  });

  it("refuses invalid input with the existing rules", () => {
    const bad = buildSnapshot(benchmark(), { ...answers(), notAQuestion: "x" });
    assert.equal(bad.ok || bad.code, "INVALID_ANSWERS");
    const stale = buildSnapshot({ ...benchmark(), dataset_version_id: "not-a-uuid" }, answers());
    assert.equal(stale.ok || stale.code, "RECALCULATE");
    const missing = buildSnapshot({ bodyweight_kg: 90 }, answers());
    assert.equal(missing.ok, false);
  });
});

// --- checkout --------------------------------------------------------------------

const CHECKOUT_CONFIG: CheckoutConfig = { supabaseRef: STAGING, livemode: false, secretKey: TEST_KEY, siteOrigin: SITE };

type CreateCall = { params: Parameters<CreateSession>[0]; options: Parameters<CreateSession>[1] };

function checkoutDeps(overrides: Partial<CheckoutDeps> & { clock?: () => number } = {}) {
  const calls: CreateCall[] = [];
  const clock = overrides.clock ?? (() => NOW);
  const orders = (overrides.orders as FakeOrders | undefined) ?? new FakeOrders(clock);
  const deps: CheckoutDeps = {
    config: CHECKOUT_CONFIG,
    orders,
    createSession: async (params, options) => {
      calls.push({ params, options });
      return { id: `cs_test_${options.idempotencyKey}`, url: `https://checkout.stripe.com/c/pay/${options.idempotencyKey}`, expires_at: Math.floor(clock() / 1000) + 3600 };
    },
    enforceRateLimit: async () => ({ ok: true }),
    canSell: async () => true,
    now: clock,
    ...overrides,
  };
  return { deps, calls, orders };
}

function checkoutRequest(payload: unknown, headers: Record<string, string> = {}) {
  return new Request(`${SITE}/api/blueprint/checkout`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
}

function tokenFrom(res: Response) {
  const cookie = res.headers.get("set-cookie") ?? "";
  return cookie.match(new RegExp(`${SECURE_COOKIE_NAME.replace(/[-]/g, "\\-")}=([^;]+)`))?.[1] ?? null;
}

const asBrowser = (token: string) => ({ cookie: `${SECURE_COOKIE_NAME}=${token}` });

describe("checkout session parameters", () => {
  const params = buildSessionParams({ id: ORDER_ID, amountCents: 500, currency: "usd", createdAt: new Date(NOW).toISOString() }, CHECKOUT_CONFIG);

  it("sells exactly one $5.00 USD one-time product, tax included, through Managed Payments", () => {
    assert.equal(params.mode, "payment");
    assert.deepEqual(params.managed_payments, { enabled: true });
    assert.equal(params.line_items?.length, 1);
    const item = params.line_items?.[0];
    assert.equal(item?.quantity, 1);
    assert.equal(item?.price_data?.unit_amount, 500);
    assert.equal(item?.price_data?.currency, "usd");
    assert.equal(item?.price_data?.tax_behavior, "inclusive");
    assert.equal(item?.price_data?.recurring, undefined);
    assert.deepEqual(item?.price_data?.product_data, { name: BLUEPRINT_PRODUCT_NAME, tax_code: "txcd_10701411" });
    assert.equal(BLUEPRINT_TAX_CODE, "txcd_10701411");
    assert.equal(BLUEPRINT_PRICE, `US$${(BLUEPRINT_AMOUNT_CENTS / 100).toFixed(2)}`);
    assert.equal(params.allow_promotion_codes, undefined);
    assert.equal(params.subscription_data, undefined);
  });

  it("sends none of the parameters Managed Payments refuses or controls itself", () => {
    // From Stripe's "Remove unsupported parameters" list for one-time payments.
    // allowed_payment_method_types is not on it, but Stripe picks the methods.
    for (const key of [
      "adaptive_pricing",
      "automatic_tax",
      "tax_id_collection",
      "payment_method_types",
      "allowed_payment_method_types",
      "excluded_payment_method_types",
      "payment_method_configuration",
      "customer_update",
      "shipping_address_collection",
      "shipping_options",
      "invoice_creation",
    ]) {
      assert.equal(key in params, false, key);
    }
    // No shipping, Connect, statement descriptor or receipt settings on the PaymentIntent.
    assert.deepEqual(Object.keys(params.payment_intent_data ?? {}), ["metadata"]);
  });

  it("names this environment and order, and carries no questionnaire data", () => {
    assert.deepEqual(params.metadata, OUR_METADATA);
    assert.deepEqual(params.payment_intent_data?.metadata, OUR_METADATA);
    assert.equal(params.client_reference_id, ORDER_ID);
    assert.doesNotMatch(JSON.stringify(params), /injury|knee|bodyweight|bench|squat|deadlift|answers/i);
  });

  it("puts nothing that could act as an access token in the return URLs", () => {
    // The order id names the order to show. It opens nothing without the buying
    // browser's cookie: tests/blueprintDelivery.test.ts.
    assert.equal(params.success_url, `${SITE}/athlete-review?order=${ORDER_ID}`);
    assert.equal(params.cancel_url, `${SITE}/athlete-review?checkout=cancelled`);
  });

  it("is identical on every retry and expires when the database expects", () => {
    assert.equal(params.expires_at, Math.floor(NOW / 1000) + SESSION_LIFETIME_SECONDS);
    assert.equal(SESSION_LIFETIME_SECONDS, 3600);
    assert.equal(stripeIdempotencyKey(ORDER_ID), `blueprint-checkout:${ORDER_ID}`);
  });
});

describe("POST /api/blueprint/checkout: browser binding", () => {
  it("issues a host-only, HttpOnly, Secure, SameSite=Lax cookie and stores only its hash", async () => {
    const { deps, orders } = checkoutDeps();
    const res = await handleCheckout(checkoutRequest(body(), { Origin: SITE }), deps);
    assert.equal(res.status, 200);
    const cookie = res.headers.get("set-cookie") ?? "";
    assert.match(cookie, new RegExp(`^${SECURE_COOKIE_NAME}=[A-Za-z0-9_-]{43}; `));
    // 400 days: the browser maximum, so access outlasts the eight-week plan.
    for (const attribute of ["Path=/", "HttpOnly", "Secure", "SameSite=Lax", "Max-Age=34560000"]) assert.ok(cookie.includes(attribute), attribute);
    assert.doesNotMatch(cookie, /Domain=/i);
    const token = tokenFrom(res)!;
    assert.equal(orders.opened[0].browserTokenHash, hashBrowserToken(token));
    assert.doesNotMatch(JSON.stringify(orders.opened[0]), new RegExp(token));
    assert.doesNotMatch(await res.text(), new RegExp(token));
  });

  it("uses a plain local cookie on http://localhost only", async () => {
    const { deps } = checkoutDeps({ config: { ...CHECKOUT_CONFIG, siteOrigin: "http://localhost:3000" } });
    const res = await handleCheckout(checkoutRequest(body(), { Origin: "http://localhost:3000" }), deps);
    const cookie = res.headers.get("set-cookie") ?? "";
    assert.match(cookie, new RegExp(`^${LOCAL_COOKIE_NAME}=`));
    assert.doesNotMatch(cookie, /Secure/);
    assert.ok(cookie.includes("HttpOnly") && cookie.includes("SameSite=Lax"));
  });

  it("keeps the same browser across requests and replays its own checkout", async () => {
    const { deps, calls } = checkoutDeps();
    const first = await handleCheckout(checkoutRequest(body()), deps);
    const token = tokenFrom(first)!;
    const again = await handleCheckout(checkoutRequest(body(), asBrowser(token)), deps);
    assert.equal(tokenFrom(again), token);
    assert.deepEqual(await again.json(), await first.json());
    assert.equal(calls.length, 1);
  });

  it("never gives one browser another browser's checkout, whatever it copies", async () => {
    const { deps, calls, orders } = checkoutDeps();
    const victim = await handleCheckout(checkoutRequest(body()), deps);
    const victimUrl = (await victim.json()).checkoutUrl;
    const victimOrder = orders.orders[0];

    // Same idempotency key and answers, from a browser with no cookie, a forged
    // cookie, and a malformed one.
    for (const headers of [{}, asBrowser(newBrowserToken()), { cookie: `${SECURE_COOKIE_NAME}=not-a-token` }]) {
      const res = await handleCheckout(checkoutRequest(body(), headers), deps);
      assert.equal(res.status, 200);
      assert.notEqual((await res.json()).checkoutUrl, victimUrl);
      assert.notEqual(tokenFrom(res), tokenFrom(victim));
    }
    assert.equal(calls.length, 4);
    assert.equal(new Set(orders.orders.map((o) => o.tokenHash)).size, 4);
    assert.equal(orders.orders[0], victimOrder);
  });

  it("refuses identifiers a browser might try to claim an order with", async () => {
    for (const extra of [{ order_id: ORDER_ID }, { session_id: SESSION_ID }, { checkout_url: CHECKOUT_URL }, { browser_token_hash: "a".repeat(64) }, { amount: 1 }, { payment_status: "paid" }]) {
      const { deps, orders } = checkoutDeps();
      assert.equal((await handleCheckout(checkoutRequest(body(extra)), deps)).status, 400);
      assert.equal(orders.opened.length, 0);
    }
  });

  it("keeps the cookie on failure responses, so a retry is the same browser", async () => {
    captureLogs();
    const limited = checkoutDeps({ enforceRateLimit: async () => ({ ok: false, reason: "Slow down.", bucket: "minute" }) });
    const r1 = await handleCheckout(checkoutRequest(body()), limited.deps);
    assert.equal(r1.status, 429);
    assert.ok(tokenFrom(r1));
    const broken = checkoutDeps();
    broken.orders.openError = new Error("db down");
    const r2 = await handleCheckout(checkoutRequest(body()), broken.deps);
    assert.equal(r2.status, 500);
    assert.ok(tokenFrom(r2));
  });
});

describe("POST /api/blueprint/checkout: one payable checkout per questionnaire", () => {
  it("a double click or second tab returns the same session, not a new one", async () => {
    const { deps, calls, orders } = checkoutDeps();
    const first = await handleCheckout(checkoutRequest(body()), deps);
    const token = tokenFrom(first)!;
    const url = (await first.json()).checkoutUrl;
    for (const key of ["second-tab-0002", "double-click-0003"]) {
      const res = await handleCheckout(checkoutRequest(body({ idempotency_key: key }), asBrowser(token)), deps);
      assert.equal((await res.json()).checkoutUrl, url);
    }
    assert.equal(calls.length, 1);
    assert.equal(orders.orders.length, 1);
  });

  it("concurrent requests from one browser share a single Stripe idempotency key", async () => {
    const { deps, calls, orders } = checkoutDeps();
    const token = newBrowserToken();
    const responses = await Promise.all(
      ["tab-a-0001", "tab-b-0002", "tab-c-0003", "tab-d-0004"].map((key) => handleCheckout(checkoutRequest(body({ idempotency_key: key }), asBrowser(token)), deps)),
    );
    const urls = new Set(await Promise.all(responses.map(async (r) => (await r.json()).checkoutUrl)));
    assert.equal(orders.orders.length, 1);
    assert.equal(new Set(calls.map((c) => c.options.idempotencyKey)).size, 1);
    assert.equal(urls.size, 1);
  });

  it("different answers are a different purchase", async () => {
    const { deps, orders } = checkoutDeps();
    const token = tokenFrom(await handleCheckout(checkoutRequest(body()), deps))!;
    await handleCheckout(checkoutRequest(body({ idempotency_key: "other-goal-0002", answers: answers({ daysAvailable: 4 }) }), asBrowser(token)), deps);
    assert.equal(orders.orders.length, 2);
  });

  it("refuses to sell the same questionnaire twice unless the browser says it means to", async () => {
    const { deps, orders, calls } = checkoutDeps();
    const token = tokenFrom(await handleCheckout(checkoutRequest(body()), deps))!;
    orders.orders[0].paymentStatus = "paid";
    const again = await handleCheckout(checkoutRequest(body({ idempotency_key: "buy-again-0002" }), asBrowser(token)), deps);
    assert.equal(again.status, 409);
    assert.equal((await again.json()).error.code, "ALREADY_PURCHASED");
    const intended = await handleCheckout(checkoutRequest(body({ idempotency_key: "buy-again-0003", new_purchase: true }), asBrowser(token)), deps);
    assert.equal(intended.status, 200);
    assert.equal(orders.orders.length, 2);
    assert.equal(calls.length, 2);
    assert.equal((await handleCheckout(checkoutRequest(body({ idempotency_key: "buy-again-0004", new_purchase: "yes" }), asBrowser(token)), deps)).status, 400);
  });

  it("refuses an idempotency key reused for different answers", async () => {
    const { deps } = checkoutDeps();
    const token = tokenFrom(await handleCheckout(checkoutRequest(body()), deps))!;
    const res = await handleCheckout(checkoutRequest(body({ answers: answers({ daysAvailable: 5 }) }), asBrowser(token)), deps);
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error.code, "IDEMPOTENCY_CONFLICT");
  });

  it("will not open a second session while the first could still be paid", async () => {
    let clock = NOW;
    const { deps, calls } = checkoutDeps({ clock: () => clock });
    const token = tokenFrom(await handleCheckout(checkoutRequest(body()), deps))!;
    clock = NOW + 59 * 60_000;
    const closing = await handleCheckout(checkoutRequest(body({ idempotency_key: "late-tab-0002" }), asBrowser(token)), deps);
    assert.equal(closing.status, 409);
    assert.equal((await closing.json()).error.code, "CHECKOUT_CLOSING");
    assert.equal(closing.headers.get("retry-after"), String(6 * 60));
    assert.equal(calls.length, 1);
  });

  it("recovers from a Stripe failure with a fresh order instead of a replayed failure", async () => {
    captureLogs();
    let fail = true;
    const { deps, calls, orders } = checkoutDeps();
    const create = deps.createSession;
    deps.createSession = async (params, options) => {
      calls.push({ params, options });
      if (fail) throw new Error("Stripe 500");
      return create(params, options);
    };
    const res = await handleCheckout(checkoutRequest(body()), deps);
    assert.equal(res.status, 502);
    assert.equal(orders.superseded.length, 1);
    fail = false;
    const retry = await handleCheckout(checkoutRequest(body({ idempotency_key: "retry-key-0002" }), asBrowser(tokenFrom(res)!)), deps);
    assert.equal(retry.status, 200);
    assert.equal(orders.orders.length, 2);
    assert.notEqual(calls[0].options.idempotencyKey, calls[calls.length - 1].options.idempotencyKey);
  });

  it("never shows a session saved after a concurrent request set its order aside", async () => {
    captureLogs();
    const { deps, calls, orders } = checkoutDeps();
    // The first request's Stripe call is slow. The second fails, as Stripe does for
    // a concurrent request on the same idempotency key, and sets the order aside.
    // Only then does the first call return its session.
    let releaseFirst!: () => void;
    const firstMayReturn = new Promise<void>((resolve) => (releaseFirst = resolve));
    deps.createSession = async (params, options) => {
      const call = calls.push({ params, options });
      if (call === 2) throw new Error("Stripe idempotency conflict");
      if (call === 1) await firstMayReturn;
      return { id: `cs_test_${call}`, url: `https://checkout.stripe.com/c/pay/${call}`, expires_at: Math.floor(NOW / 1000) + 3600 };
    };
    const supersede = orders.supersedeUnshownOrder.bind(orders);
    orders.supersedeUnshownOrder = async (orderId, hash) => {
      const done = await supersede(orderId, hash);
      releaseFirst();
      return done;
    };

    const token = newBrowserToken();
    const first = await Promise.all(
      ["tab-a-0001", "tab-b-0002"].map((key) => handleCheckout(checkoutRequest(body({ idempotency_key: key }), asBrowser(token)), deps)),
    );
    assert.deepEqual(first.map((r) => r.status).sort(), [409, 502]);
    for (const res of first) assert.equal((await res.json()).checkoutUrl, undefined);
    assert.equal(orders.orders[0].checkoutUrl, null);

    // The page retries with a fresh key: one payable session in all.
    const retry = await handleCheckout(checkoutRequest(body({ idempotency_key: "tab-b-0003" }), asBrowser(token)), deps);
    assert.equal(retry.status, 200);
    const shown = orders.orders.filter((o) => o.checkoutUrl);
    assert.equal(shown.length, 1);
    assert.equal(shown[0].supersededAt, null);
    assert.equal((await retry.json()).checkoutUrl, shown[0].checkoutUrl);
  });

  it("a failing request does not set aside an order another request has already shown", async () => {
    captureLogs();
    const { deps, calls, orders } = checkoutDeps();
    let releaseSecond!: () => void;
    const secondMayFail = new Promise<void>((resolve) => (releaseSecond = resolve));
    deps.createSession = async (params, options) => {
      if (calls.push({ params, options }) === 1) {
        return { id: "cs_test_first", url: "https://checkout.stripe.com/c/pay/first", expires_at: Math.floor(NOW / 1000) + 3600 };
      }
      await secondMayFail;
      throw new Error("Stripe 500");
    };
    const attach = orders.attachSession.bind(orders);
    orders.attachSession = async (orderId, session) => {
      const attached = await attach(orderId, session);
      releaseSecond();
      return attached;
    };

    const token = newBrowserToken();
    const first = await Promise.all(
      ["tab-a-0001", "tab-b-0002"].map((key) => handleCheckout(checkoutRequest(body({ idempotency_key: key }), asBrowser(token)), deps)),
    );
    assert.deepEqual(first.map((r) => r.status).sort(), [200, 502]);
    assert.equal(orders.superseded.length, 0);
    const retry = await handleCheckout(checkoutRequest(body({ idempotency_key: "tab-b-0003" }), asBrowser(token)), deps);
    assert.equal((await retry.json()).checkoutUrl, "https://checkout.stripe.com/c/pay/first");
    assert.equal(orders.orders.length, 1);
  });

  it("sets aside an order nobody was shown once it is too old for a session", async () => {
    const { deps, orders, calls } = checkoutDeps();
    const token = newBrowserToken();
    const built = buildSnapshot(benchmark(), answers());
    assert.ok(built.ok);
    orders.seed({ tokenHash: hashBrowserToken(token), fingerprint: questionnaireFingerprint(token, built.canonical), createdAt: new Date(NOW - 30 * 60_000).toISOString() });
    const res = await handleCheckout(checkoutRequest(body(), asBrowser(token)), deps);
    assert.equal(res.status, 200);
    assert.equal(orders.superseded.length, 1);
    assert.equal(orders.orders.length, 2);
    assert.equal(calls.length, 1);
  });

  it("does not reopen a superseded or finished order through its old key", async () => {
    const { deps, orders } = checkoutDeps();
    const token = tokenFrom(await handleCheckout(checkoutRequest(body()), deps))!;
    for (const change of [{ supersededAt: new Date(NOW).toISOString() }, { paymentStatus: "expired" as const }]) {
      Object.assign(orders.orders[0], change);
      const res = await handleCheckout(checkoutRequest(body(), asBrowser(token)), deps);
      assert.equal(res.status, 409);
      assert.equal((await res.json()).error.code, "ORDER_NOT_OPEN");
    }
  });
});

describe("POST /api/blueprint/checkout: requests and the snapshot", () => {
  it("refuses requests another site could send", async () => {
    const cases: [Record<string, string>, number][] = [
      [{ "Content-Type": "text/plain; x=application/json" }, 415],
      [{ "Content-Type": "text/plain" }, 415],
      [{ "Content-Type": "application/x-www-form-urlencoded" }, 415],
      [{ "Content-Type": "application/vnd.evil+json" }, 415],
      [{ "Content-Type": "text/json" }, 415],
      [{ Origin: "https://evil.example" }, 403],
      [{ Origin: "null" }, 403],
      [{ "Sec-Fetch-Site": "cross-site" }, 403],
    ];
    for (const [headers, status] of cases) {
      const { deps, orders } = checkoutDeps();
      const res = await handleCheckout(checkoutRequest(body(), headers), deps);
      assert.equal(res.status, status, JSON.stringify(headers));
      assert.equal(orders.opened.length, 0);
      assert.equal(res.headers.get("set-cookie"), null);
    }
    const { deps } = checkoutDeps();
    assert.equal((await handleCheckout(checkoutRequest(body(), { "Content-Type": "application/json; charset=utf-8" }), deps)).status, 200);
  });

  it("validates before any quota, cookie or order", async () => {
    let quota = 0;
    const cases: [Request, number][] = [
      [checkoutRequest("{not json"), 400],
      [checkoutRequest({ ...body(), idempotency_key: "short" }), 400],
      [checkoutRequest({ ...body(), answers: { ...answers(), notAQuestion: 1 } }), 400],
      [checkoutRequest({ ...body(), benchmark: { ...benchmark(), dataset_version_id: "not-a-uuid" } }), 409],
      [checkoutRequest({ idempotency_key: IDEMPOTENCY_KEY }), 400],
      [checkoutRequest("x".repeat(17_000)), 413],
    ];
    for (const [req, status] of cases) {
      const { deps, orders } = checkoutDeps({ enforceRateLimit: async () => ((quota += 1), { ok: true }) });
      const res = await handleCheckout(req, deps);
      assert.equal(res.status, status);
      assert.equal(orders.opened.length, 0);
    }
    assert.equal(quota, 0);
  });

  it("freezes the validated questionnaire with the order", async () => {
    const { deps, orders } = checkoutDeps();
    await handleCheckout(checkoutRequest(body()), deps);
    const built = buildSnapshot(benchmark(), answers());
    assert.ok(built.ok);
    assert.deepEqual(orders.opened[0].snapshot, built.snapshot);
    assert.equal(orders.opened[0].snapshotVersion, 1);
    assert.deepEqual({ amount: orders.opened[0].amountCents, currency: orders.opened[0].currency }, { amount: 500, currency: "usd" });
  });

  it("keeps questionnaire answers out of Stripe, the response and the logs", async () => {
    const lines = captureLogs();
    const { deps, calls } = checkoutDeps();
    const res = await handleCheckout(checkoutRequest(body()), deps);
    const text = await res.text();
    const failing = checkoutDeps({ createSession: async () => { throw new Error(INJURY_TEXT); } });
    await handleCheckout(checkoutRequest(body()), failing.deps);
    for (const out of [JSON.stringify(calls), text, lines.join("\n")]) {
      assert.doesNotMatch(out, /knee|injury/i);
    }
  });
});

// --- cleanup job -----------------------------------------------------------------

class FakeRateLimits {
  cutoffs: string[] = [];
  deleted = 7;
  error: Error | null = null;
  async deleteUnusedSince(cutoffIso: string) {
    this.cutoffs.push(cutoffIso);
    if (this.error) throw this.error;
    return this.deleted;
  }
}

function cleanupDeps(stripe = new FakeStripe(), orders = new FakeOrders(), rateLimits = new FakeRateLimits()) {
  return {
    stripe,
    orders,
    rateLimits,
    deps: { cronSecret: CRON_SECRET, environment: { supabaseRef: STAGING as typeof STAGING, livemode: false, secretKey: TEST_KEY }, orders, stripe, rateLimits, now: () => NOW },
  };
}

const cronRequest = (authorization?: string) =>
  new Request(`${SITE}/api/cron/blueprint-cleanup`, { headers: authorization === undefined ? {} : { authorization } });

// --- the paywall's client against the real handler ----------------------------------

/** A browser tab: sessionStorage, and a cookie jar the handler fills. */
function browserTab(deps: CheckoutDeps) {
  const items = new Map<string, string>();
  (globalThis as { window?: unknown }).window = {
    sessionStorage: {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
      removeItem: (k: string) => void items.delete(k),
    },
  };
  const tab = {
    token: null as string | null,
    keys: [] as string[],
    statuses: [] as number[],
    fetchImpl: async (_url: string, init?: RequestInit) => {
      tab.keys.push(JSON.parse(String(init?.body)).idempotency_key);
      const res = await handleCheckout(checkoutRequest(String(init?.body), { Origin: SITE, ...(tab.token ? asBrowser(tab.token) : {}) }), deps);
      tab.token = tokenFrom(res) ?? tab.token;
      tab.statuses.push(res.status);
      return res;
    },
    pay: (snap: ResultSnapshotV1 = clientSnapshot(), given = answers()) => startCheckout(snap, given, { fetchImpl: tab.fetchImpl }),
    startNew: () => startCheckout(clientSnapshot(), answers(), { fetchImpl: tab.fetchImpl, newAttempt: true }),
  };
  return tab;
}

function clientSnapshot(unitSystem: "lb" | "kg" = "kg", run: { distance: RunDistance; seconds: number } = { distance: "5k", seconds: 1350 }): ResultSnapshotV1 {
  const kg = (lb: number, value: number) => (unitSystem === "lb" ? poundsToKilograms(lb) : value);
  return {
    v: 1, savedAt: NOW,
    inputs: {
      bodyweightKg: kg(181, 82), benchKg: kg(220, 100), squatKg: kg(308, 140), deadliftKg: kg(396, 180),
      enduranceSeconds: toCanonicalEnduranceSeconds(run.seconds, run.distance),
      runDistance: run.distance, runTimeText: "x", runSeconds: run.seconds, unitSystem,
    },
    benchmark: { datasetVersionId: DATASET, scoreVersion: SCORE_VERSION },
    display: {
      hybridScore: 61, strengthPercentile: 70, endurancePercentile: 50, strengthIndex: 70, enduranceIndex: 50,
      tier: "ADVANCED", archetype: "POWER HYBRID", rank: null, totalAthletes: null, betterThanPercent: null,
    },
  };
}

describe("POST /api/blueprint/checkout: never sells what cannot be generated", () => {
  it("asks for a recalculation before any order or session exists", async () => {
    captureLogs();
    const seen: unknown[] = [];
    const { deps, calls, orders } = checkoutDeps({ canSell: async (snapshot) => { seen.push(snapshot); return false; } });
    const res = await handleCheckout(checkoutRequest(body()), deps);
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error.code, "RECALCULATE");
    assert.deepEqual([orders.orders.length, calls.length, seen.length], [0, 0, 1]);
    assert.deepEqual(Object.keys(seen[0] as object).sort(), ["answers", "benchmark"], "the server's own frozen snapshot");
  });

  it("a failure of ours is an ordinary error that keeps the attempt key, with nothing created", async () => {
    captureLogs();
    const { deps, calls, orders } = checkoutDeps({ canSell: async () => { throw new Error("database down"); } });
    const res = await handleCheckout(checkoutRequest(body()), deps);
    assert.deepEqual([res.status, (await res.json()).error.code], [500, "INTERNAL"]);
    assert.deepEqual([orders.orders.length, calls.length], [0, 0]);
  });
});

describe("the paywall's checkout client against the real handler", () => {
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it("is accepted for kilograms, pounds and every run distance", async () => {
    const runs: [RunDistance, number][] = [["3mi", 1300], ["5k", 1350], ["10k", 2900], ["half", 6900], ["marathon", 14400]];
    for (const unit of ["kg", "lb"] as const) {
      for (const [distance, seconds] of runs) {
        const { deps, orders } = checkoutDeps();
        const outcome = await browserTab(deps).pay(clientSnapshot(unit, { distance, seconds }));
        assert.equal(outcome.kind, "redirect", `${unit} ${distance}: ${JSON.stringify(outcome)}`);
        const stored = orders.opened[0].snapshot as { benchmark: { run: unknown; unitSystem: string } };
        assert.deepEqual(stored.benchmark.run, { distance, seconds });
        assert.equal(stored.benchmark.unitSystem, unit);
        assert.equal(orders.opened[0].allowRepeat, false);
        assert.equal(orders.opened[0].amountCents, 500);
      }
    }
  });

  it("is accepted with parts of the profile missing, and with leftover hidden answers", async () => {
    const { deps } = checkoutDeps();
    const snap = clientSnapshot();
    const strengthOnly = { ...snap, inputs: { ...snap.inputs, enduranceSeconds: null } };
    assert.equal((await browserTab(deps).pay(strengthOnly)).kind, "redirect");
    const noLifts = { ...snap, inputs: { ...snap.inputs, benchKg: null, squatKg: null, deadliftKg: null } };
    assert.equal((await browserTab(deps).pay(noLifts)).kind, "redirect");
    const hidden = { ...answers(), mainConstraint: "time", injuryNote: INJURY_TEXT } as Partial<AssessmentAnswers>;
    assert.equal(buildSnapshot(benchmark(), hidden).ok, false, "the server refuses hidden answers");
    assert.equal(buildSnapshot(buildCheckoutRequest(snap, hidden).benchmark, buildCheckoutRequest(snap, hidden).answers).ok, true);
  });

  it("clicking again, or coming back from a cancelled checkout, reopens the same checkout with the same key", async () => {
    const { deps, calls, orders } = checkoutDeps();
    const tab = browserTab(deps);
    const first = await tab.pay();
    const again = await tab.pay();
    assert.deepEqual(again, first);
    assert.equal(new Set(tab.keys).size, 1);
    assert.equal(calls.length, 1);
    assert.equal(orders.orders.length, 1);
  });

  it("recovers from a Stripe failure on the next try, with one payable checkout", async () => {
    captureLogs();
    const { deps, orders } = checkoutDeps();
    const create = deps.createSession;
    let fail = true;
    deps.createSession = async (...args) => {
      if (fail) throw new Error("Stripe 500");
      return create(...args);
    };
    const tab = browserTab(deps);
    assert.equal(((await tab.pay()) as CheckoutProblem).code, "CHECKOUT_UNAVAILABLE");
    fail = false;
    assert.equal((await tab.pay()).kind, "redirect");
    assert.notEqual(tab.keys[0], tab.keys[1]);
    assert.equal(orders.orders.filter((o) => o.checkoutUrl).length, 1);
  });

  it("keeps its key after a lost response, and gets the same checkout", async () => {
    const { deps, calls, orders } = checkoutDeps();
    const tab = browserTab(deps);
    tab.token = newBrowserToken();
    const lost = await startCheckout(clientSnapshot(), answers(), {
      fetchImpl: async (url, init) => {
        await tab.fetchImpl(url, init);
        throw new TypeError("connection lost");
      },
    });
    assert.equal((lost as CheckoutProblem).code, "UNREACHABLE");
    assert.equal((await tab.pay()).kind, "redirect");
    assert.equal(new Set(tab.keys).size, 1);
    assert.equal(calls.length, 1);
    assert.equal(orders.orders.length, 1);
  });

  it("does not open a second checkout after paying, even if the athlete asks for a new one", async () => {
    const { deps, calls, orders } = checkoutDeps();
    const tab = browserTab(deps);
    await tab.pay();
    orders.orders[0].paymentStatus = "paid";
    assert.equal(((await tab.pay()) as CheckoutProblem).code, "ORDER_NOT_OPEN");
    assert.equal(((await tab.startNew()) as CheckoutProblem).code, "ALREADY_PURCHASED");
    assert.equal(((await tab.pay()) as CheckoutProblem).code, "ALREADY_PURCHASED");
    assert.equal(calls.length, 1);
    assert.equal(orders.orders.length, 1);
  });

  it("an expired checkout is replaced only when the athlete asks", async () => {
    const { deps, orders } = checkoutDeps();
    const tab = browserTab(deps);
    await tab.pay();
    orders.orders[0].paymentStatus = "expired";
    assert.equal(((await tab.pay()) as CheckoutProblem).action, "restart");
    assert.equal(orders.orders.length, 1);
    assert.equal((await tab.startNew()).kind, "redirect");
    assert.equal(orders.orders.length, 2);
  });

  it("paid but unconfirmed: clicking Pay never opens a second checkout, however late the confirmation", async () => {
    let clock = NOW;
    const { deps, calls, orders } = checkoutDeps({ clock: () => clock });
    const tab = browserTab(deps);
    const first = await tab.pay();
    // Paid at Stripe; nothing has told the database.
    for (const minutes of [1, 30, 57]) {
      clock = NOW + minutes * 60_000;
      assert.deepEqual(await tab.pay(), first, `${minutes} minutes: the same, finished session`);
    }
    for (const minutes of [59, 64, 66, 70, 24 * 60]) {
      clock = NOW + minutes * 60_000;
      for (let click = 0; click < 2; click += 1) {
        assert.equal(((await tab.pay()) as CheckoutProblem).code, "CHECKOUT_CLOSING", `${minutes} minutes`);
      }
    }
    assert.equal(new Set(tab.keys).size, 1);
    assert.equal(calls.length, 1);
    assert.equal(orders.orders.length, 1);
    orders.orders[0].paymentStatus = "paid";
    assert.equal(((await tab.pay()) as CheckoutProblem).code, "ORDER_NOT_OPEN");
    assert.equal(calls.length, 1);
  });

  it("paid but unconfirmed, then replaced by another tab: Pay does not lead to the replacement", async () => {
    let clock = NOW;
    const { deps, calls } = checkoutDeps({ clock: () => clock });
    const tabA = browserTab(deps);
    await tabA.pay();
    clock = NOW + 70 * 60_000;
    // Another tab of the same browser, with its own key, replaces the old order.
    const other = await handleCheckout(checkoutRequest(body({ idempotency_key: "other-tab-0001", ...buildCheckoutRequest(clientSnapshot(), answers()) }), asBrowser(tabA.token!)), deps);
    assert.equal(other.status, 200);
    assert.equal(calls.length, 2);
    for (let click = 0; click < 3; click += 1) {
      const outcome = (await tabA.pay()) as CheckoutProblem;
      assert.equal(outcome.code, "ORDER_NOT_OPEN");
      assert.equal(outcome.action, "restart");
    }
    assert.equal(calls.length, 2, "this tab opened nothing");
  });

  it("says when a closing checkout can be tried again", async () => {
    let clock = NOW;
    const { deps } = checkoutDeps({ clock: () => clock });
    const tab = browserTab(deps);
    await tab.pay();
    clock = NOW + 59 * 60_000;
    assert.match(((await tab.pay()) as CheckoutProblem).message, /in 6 minutes/);
  });

  it("changed answers are a new purchase with a new key", async () => {
    const { deps, orders } = checkoutDeps();
    const tab = browserTab(deps);
    await tab.pay();
    await tab.pay(clientSnapshot(), answers({ daysAvailable: 4 }));
    assert.notEqual(tab.keys[0], tab.keys[1]);
    assert.equal(orders.orders.length, 2);
  });
});

describe("GET /api/cron/blueprint-cleanup", () => {
  it("runs only with the exact cron secret", async () => {
    for (const header of [undefined, "", CRON_SECRET, `Bearer ${CRON_SECRET}x`, `Bearer ${CRON_SECRET.slice(1)}`, `bearer ${CRON_SECRET}`]) {
      const { deps, orders, rateLimits } = cleanupDeps();
      assert.equal((await handleCleanup(cronRequest(header), deps)).status, 401);
      assert.equal(orders.cleanupCalls, 0);
      assert.equal(rateLimits.cutoffs.length, 0, "deletes nothing");
    }
  });

  it("asks Stripe about expired sessions, records the answer, then cleans up", async () => {
    captureLogs();
    const { deps, orders, stripe } = cleanupDeps(new FakeStripe(sessionObject({ status: "expired", payment_status: "unpaid" })));
    orders.candidates = [{ id: ORDER_ID, sessionId: SESSION_ID }];
    orders.cleanupResult = { expired_unattached: 1, snapshots_deleted: 3 };
    const res = await handleCleanup(cronRequest(`Bearer ${CRON_SECRET}`), deps);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { reconciled: 1, failures: 0, expired_unattached: 1, snapshots_deleted: 3, rate_limits_deleted: 7 });
    assert.equal(stripe.sessionReads, 1);
    assert.equal(orders.facts[0].kind, "checkout_expired");
    assert.equal(orders.facts[0].eventId, `reconcile:${SESSION_ID}:checkout_expired`);
    assert.equal(orders.candidateQuery?.createdBefore, new Date(NOW - 2 * 60 * 60_000).toISOString());
  });

  it("recovers a payment whose webhook never arrived", async () => {
    captureLogs();
    const { deps, orders } = cleanupDeps();
    orders.candidates = [{ id: ORDER_ID, sessionId: SESSION_ID }];
    await handleCleanup(cronRequest(`Bearer ${CRON_SECRET}`), deps);
    assert.equal(orders.facts[0].kind, "checkout_paid");
    assert.equal(orders.facts[0].eventId, `reconcile:${SESSION_ID}:checkout_paid`);
  });

  it("keeps going past Stripe failures and foreign sessions, and reports them", async () => {
    const lines = captureLogs();
    for (const stripe of [new FakeStripe(new Error("Stripe 500")), new FakeStripe(sessionObject({ metadata: { ...OUR_METADATA, order_id: "99999999-2222-4333-8444-555555555555" } }))]) {
      const { deps, orders } = cleanupDeps(stripe);
      orders.candidates = [{ id: ORDER_ID, sessionId: SESSION_ID }];
      const res = await handleCleanup(cronRequest(`Bearer ${CRON_SECRET}`), deps);
      assert.equal(res.status, 500);
      assert.equal((await res.json()).failures, 1);
      assert.equal(orders.facts.length, 0);
      assert.equal(orders.cleanupCalls, 1);
    }
    assert.match(lines.join("\n"), /"level":"error".*cleanup incomplete/);
  });

  it("skips a session that is somehow still open", async () => {
    captureLogs();
    const { deps, orders } = cleanupDeps(new FakeStripe(sessionObject({ status: "open", payment_status: "unpaid" })));
    orders.candidates = [{ id: ORDER_ID, sessionId: SESSION_ID }];
    assert.equal((await handleCleanup(cronRequest(`Bearer ${CRON_SECRET}`), deps)).status, 200);
    assert.equal(orders.facts.length, 0);
  });

  it("deletes rate-limit counts not used for 30 days, every run", async () => {
    const lines = captureLogs();
    const { deps, rateLimits } = cleanupDeps();
    const res = await handleCleanup(cronRequest(`Bearer ${CRON_SECRET}`), deps);
    assert.equal(res.status, 200);
    assert.equal(RATE_LIMIT_RETENTION_DAYS, 30);
    assert.deepEqual(rateLimits.cutoffs, [new Date(NOW - 30 * 24 * 60 * 60 * 1000).toISOString()]);
    assert.equal((await res.json()).rate_limits_deleted, 7);
    assert.match(lines.join("\n"), /rate_limits_deleted=7/);
  });

  it("still deletes old rate-limit counts when reconciliation had failures", async () => {
    captureLogs();
    const { deps, orders, rateLimits } = cleanupDeps(new FakeStripe(new Error("Stripe 500")));
    orders.candidates = [{ id: ORDER_ID, sessionId: SESSION_ID }];
    const res = await handleCleanup(cronRequest(`Bearer ${CRON_SECRET}`), deps);
    assert.equal(res.status, 500);
    assert.equal(rateLimits.cutoffs.length, 1);
    assert.equal((await res.json()).rate_limits_deleted, 7);
  });

  it("a failed rate-limit deletion is reported, and the rest of the cleanup still ran", async () => {
    const lines = captureLogs();
    const { deps, orders, rateLimits } = cleanupDeps();
    rateLimits.error = new Error("permission denied");
    const res = await handleCleanup(cronRequest(`Bearer ${CRON_SECRET}`), deps);
    assert.equal(res.status, 500);
    const body = await res.json();
    assert.deepEqual([body.failures, body.rate_limits_deleted], [1, 0]);
    assert.equal(orders.cleanupCalls, 1);
    assert.match(lines.join("\n"), /"level":"error".*cleanup incomplete/);
    assert.doesNotMatch(lines.join("\n"), /permission denied/, "no driver text in the log");
  });

  it("the Supabase store deletes from ai_rate_limits by last use, and fails loudly", async () => {
    const calls: unknown[][] = [];
    const client = (result: { error: Error | null; count: number | null }) => ({
      from: (table: string) => {
        calls.push(["from", table]);
        return {
          delete: (options: unknown) => {
            calls.push(["delete", options]);
            return { lt: async (column: string, value: string) => (calls.push(["lt", column, value]), result) };
          },
        };
      },
    });
    const cutoff = "2026-11-07T04:00:00.000Z";
    assert.equal(await createSupabaseRateLimitStore(client({ error: null, count: 12 }) as never).deleteUnusedSince(cutoff), 12);
    assert.deepEqual(calls, [["from", "ai_rate_limits"], ["delete", { count: "exact" }], ["lt", "updated_at", cutoff]]);
    assert.equal(await createSupabaseRateLimitStore(client({ error: null, count: null }) as never).deleteUnusedSince(cutoff), 0);
    await assert.rejects(createSupabaseRateLimitStore(client({ error: new Error("down"), count: null }) as never).deleteUnusedSince(cutoff));
  });

  it("the cron route wires the rate-limit store to the same admin client", () => {
    const src = readFileSync(new URL("../app/api/cron/blueprint-cleanup/route.ts", import.meta.url), "utf8");
    assert.match(src, /rateLimits: createSupabaseRateLimitStore\(supabase\)/);
  });

  it("is scheduled daily by vercel.json", () => {
    const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
    assert.deepEqual(config.crons, [{ path: "/api/cron/blueprint-cleanup", schedule: "0 4 * * *" }]);
  });
});

// --- webhook --------------------------------------------------------------------

const WEBHOOK_CONFIG: WebhookConfig = {
  supabaseRef: STAGING,
  livemode: false,
  secretKey: TEST_KEY,
  webhookSecret: WEBHOOK_SECRET,
};

function sessionObject(overrides: Record<string, unknown> = {}) {
  return {
    id: SESSION_ID,
    object: "checkout.session",
    livemode: false,
    mode: "payment",
    status: "complete",
    payment_status: "paid",
    amount_total: 500,
    currency: "usd",
    client_reference_id: ORDER_ID,
    payment_intent: PI_ID,
    metadata: OUR_METADATA,
    line_items: { object: "list", has_more: false, data: [{ quantity: 1, amount_total: 500, currency: "usd" }] },
    ...overrides,
  } as unknown as Stripe.Checkout.Session;
}

function paymentIntentObject(charge: Record<string, unknown> | string | null = {}, overrides: Record<string, unknown> = {}) {
  return {
    id: PI_ID,
    object: "payment_intent",
    livemode: false,
    metadata: OUR_METADATA,
    latest_charge:
      charge === null || typeof charge === "string"
        ? charge
        : { id: "ch_fixture", amount: 500, currency: "usd", amount_refunded: 0, disputed: false, ...charge },
    ...overrides,
  } as unknown as Stripe.PaymentIntent;
}

class FakeStripe implements StripeReader {
  sessionReads = 0;
  intentReads = 0;
  constructor(
    public session: Stripe.Checkout.Session | Error = sessionObject(),
    public intent: Stripe.PaymentIntent | Error = paymentIntentObject(),
  ) {}
  async retrieveSession(id: string) {
    this.sessionReads += 1;
    if (this.session instanceof Error) throw this.session;
    assert.equal(id, SESSION_ID);
    return this.session;
  }
  async retrievePaymentIntent(id: string) {
    this.intentReads += 1;
    if (this.intent instanceof Error) throw this.intent;
    assert.equal(id, PI_ID);
    return this.intent;
  }
}

function eventPayload(type: string, object: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    id: "evt_fixture_0001",
    object: "event",
    type,
    livemode: false,
    created: Math.floor(Date.now() / 1000),
    data: { object },
    ...overrides,
  });
}

function signedRequest(payload: string, secret = WEBHOOK_SECRET, timestamp?: number) {
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret, ...(timestamp === undefined ? {} : { timestamp }) });
  return new Request(`${SITE}/api/stripe/webhook`, {
    method: "POST",
    headers: { "Stripe-Signature": signature, "Content-Type": "application/json" },
    body: payload,
  });
}

function webhook(stripe = new FakeStripe(), orders = new FakeOrders()) {
  return { stripe, orders, deps: { config: WEBHOOK_CONFIG, orders, stripe } };
}

// The snapshot deliberately disagrees with what Stripe returns now, to prove
// only the retrieved object is believed.
const STALE_COMPLETED = { id: SESSION_ID, object: "checkout.session", payment_status: "unpaid", amount_total: 1, metadata: OUR_METADATA };

describe("POST /api/stripe/webhook: signature", () => {
  it("rejects missing, wrong, tampered and replayed signatures before any read", async () => {
    captureLogs();
    const payload = eventPayload("checkout.session.completed", STALE_COMPLETED);
    const signed = signedRequest(payload);
    const requests = [
      new Request(`${SITE}/api/stripe/webhook`, { method: "POST", body: payload }),
      signedRequest(payload, "whsec_someone_else"),
      new Request(signed.url, { method: "POST", headers: signed.headers, body: payload.replace("unpaid", "paid") }),
      signedRequest(payload, WEBHOOK_SECRET, Math.floor(Date.now() / 1000) - 6 * 60),
    ];
    for (const req of requests) {
      const { deps, stripe, orders } = webhook();
      const res = await handleStripeWebhook(req, deps);
      assert.equal(res.status, 400);
      assert.deepEqual(await res.json(), { error: "Invalid signature." });
      assert.equal(stripe.sessionReads + stripe.intentReads + orders.facts.length, 0);
    }
  });

  it("verifies the exact bytes sent", async () => {
    captureLogs();
    const { deps, orders } = webhook();
    const res = await handleStripeWebhook(signedRequest(`  ${eventPayload("checkout.session.completed", STALE_COMPLETED)}\n`), deps);
    assert.equal(res.status, 200);
    assert.equal(orders.facts.length, 1);
  });

  it("refuses an event from the wrong Stripe mode", async () => {
    const lines = captureLogs();
    const { deps, stripe } = webhook();
    const res = await handleStripeWebhook(signedRequest(eventPayload("checkout.session.completed", STALE_COMPLETED, { livemode: true })), deps);
    assert.equal(res.status, 400);
    assert.equal(stripe.sessionReads, 0);
    assert.match(lines.join("\n"), /livemode_mismatch/);
  });
});

describe("POST /api/stripe/webhook: checkout events read the current session", () => {
  it("records payment from the retrieved session, not the stale snapshot", async () => {
    captureLogs();
    const { deps, stripe, orders } = webhook();
    const res = await handleStripeWebhook(signedRequest(eventPayload("checkout.session.completed", STALE_COMPLETED)), deps);
    assert.equal(res.status, 200);
    assert.equal(stripe.sessionReads, 1);
    assert.deepEqual(orders.facts[0], {
      kind: "checkout_paid",
      sessionId: SESSION_ID,
      paymentIntentId: PI_ID,
      amountCents: 500,
      currency: "usd",
      amountRefundedCents: null,
      disputed: null,
      reviewReason: null,
      eventId: "evt_fixture_0001",
      eventType: "checkout.session.completed",
      livemode: false,
      orderId: ORDER_ID,
      stripeObjectId: SESSION_ID,
    });
  });

  it("grants nothing when the snapshot says paid but Stripe now says otherwise", async () => {
    captureLogs();
    const paidSnapshot = { ...STALE_COMPLETED, payment_status: "paid", amount_total: 500 };
    const open = webhook(new FakeStripe(sessionObject({ status: "open", payment_status: "unpaid" })));
    assert.equal((await handleStripeWebhook(signedRequest(eventPayload("checkout.session.completed", paidSnapshot)), open.deps)).status, 200);
    assert.equal(open.orders.facts.length, 0);

    const expired = webhook(new FakeStripe(sessionObject({ status: "expired", payment_status: "unpaid" })));
    await handleStripeWebhook(signedRequest(eventPayload("checkout.session.completed", paidSnapshot)), expired.deps);
    assert.equal(expired.orders.facts[0].kind, "checkout_expired");
  });

  it("sends anything but complete, paid, one item at $5.00 to review", () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ payment_status: "unpaid" }, "unexpected_payment_status"],
      [{ payment_status: "no_payment_required" }, "unexpected_payment_status"],
      [{ mode: "subscription" }, "unexpected_mode"],
      [{ client_reference_id: "another-order" }, "client_reference_mismatch"],
      [{ payment_intent: null }, "missing_payment_intent"],
      [{ line_items: undefined }, "line_items_mismatch"],
      [{ line_items: { has_more: true, data: [{ quantity: 1, amount_total: 500, currency: "usd" }] } }, "line_items_mismatch"],
      [{ line_items: { has_more: false, data: [{ quantity: 2, amount_total: 500, currency: "usd" }] } }, "line_items_mismatch"],
      [{ line_items: { has_more: false, data: [{ quantity: 1, amount_total: 100, currency: "usd" }] } }, "line_items_mismatch"],
      // Tax added on top of the price instead of included in it.
      [{ line_items: { has_more: false, data: [{ quantity: 1, amount_subtotal: 500, amount_tax: 41, amount_total: 541, currency: "usd" }] } }, "line_items_mismatch"],
      [{ line_items: { has_more: false, data: [{ quantity: 1, amount_total: 500, currency: "eur" }] } }, "line_items_mismatch"],
      [{ line_items: { has_more: false, data: [] } }, "line_items_mismatch"],
    ];
    for (const [override, reason] of cases) {
      const fact = checkoutFactFrom(sessionObject(override), ORDER_ID);
      assert.equal(fact?.kind, "checkout_review", reason);
      assert.equal(fact?.reviewReason, reason);
    }
  });

  it("records a tax-inclusive Managed Payments session paid in local currency as $5.00 USD", () => {
    // Tax comes out of the 500, and Adaptive Pricing reports the local amount
    // only in presentment_details, so the totals checked stay 500 USD.
    const fact = checkoutFactFrom(
      sessionObject({
        managed_payments: { enabled: true },
        amount_subtotal: 500,
        total_details: { amount_discount: 0, amount_shipping: 0, amount_tax: 83 },
        presentment_details: { presentment_amount: 445, presentment_currency: "eur" },
        line_items: {
          object: "list",
          has_more: false,
          data: [{ quantity: 1, amount_subtotal: 500, amount_tax: 83, amount_total: 500, currency: "usd" }],
        },
      }),
      ORDER_ID,
    );
    assert.equal(fact?.kind, "checkout_paid");
    assert.equal(fact?.amountCents, 500);
    assert.equal(fact?.currency, "usd");
  });

  it("passes the reported amount through so the database can refuse a wrong price", () => {
    const fact = checkoutFactFrom(sessionObject({ amount_total: 499 }), ORDER_ID);
    assert.equal(fact?.kind, "checkout_paid");
    assert.equal(fact?.amountCents, 499);
  });

  it("retries, records nothing and reads nothing further when Stripe is unavailable", async () => {
    const lines = captureLogs();
    const { deps, orders } = webhook(new FakeStripe(new Error(`connect ECONNRESET ${TEST_KEY}`)));
    const res = await handleStripeWebhook(signedRequest(eventPayload("checkout.session.completed", STALE_COMPLETED)), deps);
    assert.equal(res.status, 500);
    assert.equal(orders.facts.length, 0);
    assert.match(lines.join("\n"), /stripe_read_failed/);
    assert.doesNotMatch(lines.join("\n"), /ECONNRESET|sk_test/);
  });

  it("retries when Stripe returns a different object or mode than asked for", async () => {
    captureLogs();
    for (const override of [{ id: "cs_other" }, { livemode: true }]) {
      const stripe = new FakeStripe(sessionObject(override));
      const { deps, orders } = webhook(stripe);
      assert.equal((await handleStripeWebhook(signedRequest(eventPayload("checkout.session.completed", STALE_COMPLETED)), deps)).status, 500);
      assert.equal(orders.facts.length, 0);
    }
  });

  it("skips other environments' and other products' sessions without reading them", async () => {
    captureLogs();
    for (const metadata of [{ ...OUR_METADATA, supabase_ref: PRODUCTION }, { ...OUR_METADATA, product: "other" }, {}, null]) {
      const { deps, stripe, orders } = webhook();
      const res = await handleStripeWebhook(signedRequest(eventPayload("checkout.session.completed", { ...STALE_COMPLETED, metadata })), deps);
      assert.equal(res.status, 200);
      assert.equal(stripe.sessionReads + orders.facts.length, 0);
    }
  });

  it("ignores events this integration does not handle, including delayed-payment ones", async () => {
    captureLogs();
    for (const type of ["customer.created", "checkout.session.async_payment_succeeded", "payment_intent.succeeded"]) {
      const { deps, stripe, orders } = webhook();
      assert.equal((await handleStripeWebhook(signedRequest(eventPayload(type, STALE_COMPLETED)), deps)).status, 200);
      assert.equal(stripe.sessionReads + stripe.intentReads + orders.facts.length, 0);
    }
  });
});

describe("POST /api/stripe/webhook: refunds and disputes read the current PaymentIntent", () => {
  const reversalSnapshots: [string, Record<string, unknown>][] = [
    ["charge.refunded", { id: "ch_fixture", object: "charge", payment_intent: PI_ID, amount_refunded: 0 }],
    ["refund.created", { id: "re_fixture", object: "refund", payment_intent: PI_ID }],
    ["refund.updated", { id: "re_fixture", object: "refund", payment_intent: { id: PI_ID } }],
    ["refund.failed", { id: "re_fixture", object: "refund", payment_intent: PI_ID }],
    ["charge.dispute.created", { id: "dp_fixture", object: "dispute", payment_intent: PI_ID }],
    ["charge.dispute.updated", { id: "dp_fixture", object: "dispute", payment_intent: PI_ID }],
    ["charge.dispute.closed", { id: "dp_fixture", object: "dispute", payment_intent: PI_ID, status: "won" }],
    ["charge.dispute.funds_withdrawn", { id: "dp_fixture", object: "dispute", payment_intent: PI_ID }],
    ["charge.dispute.funds_reinstated", { id: "dp_fixture", object: "dispute", payment_intent: PI_ID }],
  ];

  it("subscribes to checkout, refund and dispute events only", () => {
    assert.deepEqual(
      [...HANDLED_EVENT_TYPES].sort(),
      ["checkout.session.completed", "checkout.session.expired", ...reversalSnapshots.map(([type]) => type)].sort(),
    );
  });

  for (const [type, snapshot] of reversalSnapshots) {
    it(`${type} records the charge's current refund and dispute state`, async () => {
      captureLogs();
      const stripe = new FakeStripe(undefined, paymentIntentObject({ amount_refunded: 200, disputed: true }));
      const { deps, orders } = webhook(stripe);
      assert.equal((await handleStripeWebhook(signedRequest(eventPayload(type, snapshot)), deps)).status, 200);
      assert.equal(stripe.intentReads, 1);
      assert.deepEqual(
        { ...orders.facts[0], eventId: undefined },
        {
          kind: "payment_reversal",
          sessionId: null,
          paymentIntentId: PI_ID,
          amountCents: 500,
          currency: "usd",
          amountRefundedCents: 200,
          disputed: true,
          reviewReason: null,
          eventId: undefined,
          eventType: type,
          livemode: false,
          orderId: ORDER_ID,
          stripeObjectId: snapshot.id,
        },
      );
    });
  }

  it("uses the current charge, so a won dispute still reports disputed", async () => {
    captureLogs();
    const { deps, orders } = webhook(new FakeStripe(undefined, paymentIntentObject({ disputed: true })));
    await handleStripeWebhook(signedRequest(eventPayload("charge.dispute.closed", reversalSnapshots[6][1])), deps);
    assert.equal(orders.facts[0].disputed, true);
  });

  it("matches on our own PaymentIntent metadata, never the refund or dispute payload", async () => {
    captureLogs();
    const foreign = webhook(new FakeStripe(undefined, paymentIntentObject({}, { metadata: { ...OUR_METADATA, supabase_ref: PRODUCTION } })));
    assert.equal((await handleStripeWebhook(signedRequest(eventPayload("refund.created", { ...reversalSnapshots[1][1], metadata: OUR_METADATA })), foreign.deps)).status, 200);
    assert.equal(foreign.orders.facts.length, 0);
  });

  it("ignores refunds and disputes on payments without a PaymentIntent", async () => {
    captureLogs();
    const { deps, stripe, orders } = webhook();
    await handleStripeWebhook(signedRequest(eventPayload("charge.dispute.created", { id: "dp_x", object: "dispute", payment_intent: null })), deps);
    assert.equal(stripe.intentReads + orders.facts.length, 0);
  });

  it("retries when the PaymentIntent cannot be read or its charge was not expanded", async () => {
    captureLogs();
    for (const intent of [new Error("Stripe 500"), paymentIntentObject("ch_not_expanded"), paymentIntentObject(null)]) {
      const { deps, orders } = webhook(new FakeStripe(undefined, intent));
      assert.equal((await handleStripeWebhook(signedRequest(eventPayload("charge.refunded", reversalSnapshots[0][1])), deps)).status, 500);
      assert.equal(orders.facts.length, 0);
    }
  });
});

describe("POST /api/stripe/webhook: outcomes", () => {
  it("retries and alerts when an order this environment created is missing", async () => {
    const lines = captureLogs();
    const { deps, orders } = webhook();
    orders.applyResult = { outcome: "unknown_order" };
    const res = await handleStripeWebhook(signedRequest(eventPayload("checkout.session.completed", STALE_COMPLETED)), deps);
    assert.equal(res.status, 500);
    assert.match(lines.join("\n"), /"level":"error".*expected order missing/);
  });

  it("acknowledges duplicates and no-ops, and alerts on review", async () => {
    for (const outcome of ["duplicate", "ignored", "applied", "review_required"] as const) {
      const lines = captureLogs();
      const { deps, orders } = webhook();
      orders.applyResult = { outcome };
      assert.equal((await handleStripeWebhook(signedRequest(eventPayload("checkout.session.completed", STALE_COMPLETED)), deps)).status, 200);
      if (outcome === "review_required") assert.match(lines.join("\n"), /"level":"error".*order needs review/);
      mock.restoreAll();
    }
  });

  it("logs a revocation as a warning", async () => {
    const lines = captureLogs();
    const { deps, orders } = webhook();
    orders.applyResult = { outcome: "applied", payment_status: "paid", entitlement: "revoked" };
    await handleStripeWebhook(signedRequest(eventPayload("charge.refunded", { id: "ch_fixture", payment_intent: PI_ID })), deps);
    assert.match(lines.join("\n"), /"level":"warn".*eligibility revoked/);
  });

  it("returns 500 on a database failure and hides the error", async () => {
    const lines = captureLogs();
    const { deps, orders } = webhook();
    orders.applyError = new Error("connection reset for order 1234");
    const res = await handleStripeWebhook(signedRequest(eventPayload("checkout.session.completed", STALE_COMPLETED)), deps);
    assert.equal(res.status, 500);
    assert.doesNotMatch(await res.text() + lines.join("\n"), /connection reset/);
  });

  it("logs no order, session, payment or event identifiers", async () => {
    const lines = captureLogs();
    await handleStripeWebhook(signedRequest(eventPayload("checkout.session.completed", STALE_COMPLETED)), webhook().deps);
    await handleStripeWebhook(signedRequest(eventPayload("charge.refunded", { id: "ch_fixture", payment_intent: PI_ID })), webhook().deps);
    const logged = lines.join("\n");
    assert.doesNotMatch(logged, new RegExp(ORDER_ID));
    assert.doesNotMatch(logged, /cs_test|pi_fixture|ch_fixture|evt_fixture/);
  });
});

// --- database contract ----------------------------------------------------------

const MIGRATION = readFileSync(new URL("../migrations/20261107_01_blueprint_orders_stripe_events.sql", import.meta.url), "utf8");
const MIGRATION_CODE = MIGRATION.replace(/--.*$/gm, "");

function declaredParams(fn: string) {
  return MIGRATION.match(new RegExp(`CREATE FUNCTION public\\.${fn}\\(([^()]*)\\)`))?.[1].match(/p_[a-z_]+/g);
}

describe("migration 20261107_01", () => {
  it("says it is applied to production, and when that was checked", () => {
    assert.match(MIGRATION.slice(0, 600), /Applied to production \(rgnwrlivldzqeaxhhvet\)[\s\S]*checked on 2026-12-18/);
    assert.doesNotMatch(MIGRATION, /NOT APPLIED ANYWHERE/);
  });

  it("fixes the supported price and currency", () => {
    assert.match(MIGRATION_CODE, /amount_cents\s+integer\s+NOT NULL CHECK \(amount_cents = 500\)/);
    assert.match(MIGRATION_CODE, /currency\s+text\s+NOT NULL CHECK \(currency = 'usd'\)/);
  });

  it("binds orders to a browser hash and scopes idempotency to it", () => {
    assert.match(MIGRATION_CODE, /browser_token_hash\s+text\s+NOT NULL CHECK \(browser_token_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
    assert.match(MIGRATION_CODE, /UNIQUE \(browser_token_hash, idempotency_key\)/);
    assert.doesNotMatch(MIGRATION_CODE, /idempotency_key\s+text\s+NOT NULL UNIQUE/);
  });

  it("allows one open order per browser and questionnaire, payable for 65 minutes", () => {
    assert.match(MIGRATION_CODE, /CREATE UNIQUE INDEX blueprint_orders_one_open_per_questionnaire[\s\S]*?\(browser_token_hash, request_fingerprint\)[\s\S]*?WHERE payment_status = 'awaiting_payment' AND superseded_at IS NULL/);
    assert.match(MIGRATION_CODE, /interval '65 minutes'/);
    assert.equal(SESSION_LIFETIME_SECONDS + 5 * 60, 65 * 60);
  });

  it("never gives a superseded order a Checkout Session", () => {
    assert.match(MIGRATION_CODE, /IF NEW\.superseded_at IS NOT NULL AND \(\s+NEW\.stripe_session_id IS DISTINCT FROM OLD\.stripe_session_id\s+OR NEW\.checkout_url IS DISTINCT FROM OLD\.checkout_url\s+OR NEW\.session_expires_at IS DISTINCT FROM OLD\.session_expires_at\) THEN/);
  });

  it("expires never-shown orders after two hours, and deletes snapshots no sooner than 24 hours", () => {
    assert.match(MIGRATION_CODE, /checkout_url IS NULL AND stripe_session_id IS NULL AND stripe_payment_intent_id IS NULL\s+AND created_at < now\(\) - interval '2 hours'/);
    assert.doesNotMatch(MIGRATION_CODE, /interval '4 days'/);
    assert.ok(SESSION_LIFETIME_SECONDS < 2 * 60 * 60);
  });

  it("makes snapshots immutable and deletable only once abandoned", () => {
    assert.match(MIGRATION_CODE, /CREATE TRIGGER blueprint_order_snapshots_guard\s+BEFORE UPDATE OR DELETE ON public\.blueprint_order_snapshots/);
    assert.match(MIGRATION_CODE, /o\.payment_status = 'expired'\s+AND o\.created_at < now\(\) - interval '24 hours'/);
    assert.match(MIGRATION_CODE, /GRANT SELECT ON TABLE public\.blueprint_order_snapshots TO service_role;/);
  });

  it("creates orders only through the checkout function", () => {
    assert.doesNotMatch(MIGRATION_CODE, /GRANT INSERT[^;]*blueprint_orders/);
    assert.doesNotMatch(MIGRATION_CODE, /GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*blueprint_(entitlements|stripe_events|order_snapshots)/);
    for (const fn of ["blueprint_open_checkout", "blueprint_apply_stripe_fact", "blueprint_cleanup_abandoned", "blueprint_supersede_unshown_order"]) {
      assert.match(MIGRATION_CODE, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}\\([^)]*\\)\\s+TO service_role;`), fn);
    }
  });

  it("gives public roles nothing and keeps manual resolution off the API", () => {
    assert.doesNotMatch(MIGRATION_CODE, /GRANT[^;]*\b(anon|authenticated)\b/);
    assert.doesNotMatch(MIGRATION_CODE, /CREATE POLICY/);
    assert.doesNotMatch(MIGRATION_CODE, /GRANT[^;]*blueprint_resolve_entitlement/);
  });

  it("does not claim more than the design guarantees", () => {
    assert.doesNotMatch(MIGRATION, /bug in application code cannot mark/);
    assert.match(MIGRATION, /service_role CAN call the checkout, fact and cleanup functions/);
  });

  it("stores no names or emails, and touches no existing table", () => {
    assert.doesNotMatch(MIGRATION_CODE, /\b(email|customer_details|athlete_name|display_name|ip_address)\b/);
    assert.doesNotMatch(MIGRATION_CODE, /\b(submissions|scoring_dataset_versions|ai_rate_limits)\b/);
    assert.doesNotMatch(MIGRATION_CODE, /\bDROP\b/);
  });
});

describe("order repository against the migration's contract", () => {
  const ROW = {
    id: ORDER_ID, payment_status: "awaiting_payment", livemode: false, amount_cents: 500, currency: "usd",
    checkout_url: null, session_expires_at: null, superseded_at: null, created_at: new Date(NOW).toISOString(),
  };

  type Call = { url: URL; method: string; body: unknown };

  function repository(respond: (call: Call) => { status: number; body: unknown }) {
    const calls: Call[] = [];
    const supabase = createClient(STAGING_URL, "sb_secret_fixture", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
          const call: Call = { url: new URL(String(input)), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined };
          calls.push(call);
          const { status, body: payload } = respond(call);
          return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
        }) as typeof fetch,
      },
    });
    return { orders: createSupabaseOrderRepository(supabase), calls };
  }

  const OPEN_INPUT: OpenCheckoutInput = {
    browserTokenHash: "a".repeat(64), idempotencyKey: IDEMPOTENCY_KEY, requestFingerprint: "b".repeat(64), snapshot: { x: 1 },
    snapshotVersion: 1, livemode: false, amountCents: 500, currency: "usd", allowRepeat: false,
  };

  it("opens checkouts through the function, with exactly its declared parameters", async () => {
    const { orders, calls } = repository(() => ({ status: 200, body: { outcome: "created", order: ROW } }));
    const result = await orders.openCheckout(OPEN_INPUT);
    assert.equal(result.outcome, "created");
    assert.equal("order" in result && result.order.supersededAt, null);
    assert.equal(calls[0].url.pathname, "/rest/v1/rpc/blueprint_open_checkout");
    assert.deepEqual(Object.keys(calls[0].body as object), declaredParams("blueprint_open_checkout"));
  });

  it("passes refusals through without an order", async () => {
    for (const outcome of ["key_conflict", "already_purchased"]) {
      const { orders } = repository(() => ({ status: 200, body: { outcome } }));
      assert.deepEqual(await orders.openCheckout(OPEN_INPUT), { outcome });
    }
    const { orders } = repository(() => ({ status: 200, body: { outcome: "created" } }));
    await assert.rejects(orders.openCheckout(OPEN_INPUT));
  });

  it("attaches a session only if none is set and the order is not superseded, using only granted columns", async () => {
    const { orders, calls } = repository(() => ({ status: 200, body: { ...ROW, checkout_url: CHECKOUT_URL } }));
    await orders.attachSession(ORDER_ID, { sessionId: SESSION_ID, checkoutUrl: CHECKOUT_URL, sessionExpiresAt: new Date(NOW).toISOString() });
    assert.equal(calls[0].method, "PATCH");
    assert.equal(calls[0].url.searchParams.get("stripe_session_id"), "is.null");
    assert.equal(calls[0].url.searchParams.get("superseded_at"), "is.null");
    const granted = MIGRATION.match(/GRANT UPDATE \(([^)]+)\) ON TABLE public\.blueprint_orders/)?.[1].split(", ").sort();
    assert.deepEqual(Object.keys(calls[0].body as object).sort(), granted);
  });

  it("calls the other functions with exactly their declared parameters", async () => {
    const { orders, calls } = repository((call) => ({
      status: 200,
      body: call.url.pathname.endsWith("cleanup_abandoned") ? { expired_unattached: 0, snapshots_deleted: 0 } : call.url.pathname.endsWith("supersede_unshown_order") ? true : { outcome: "applied" },
    }));
    assert.equal(await orders.supersedeUnshownOrder(ORDER_ID, "a".repeat(64)), true);
    await orders.cleanupAbandoned(500);
    await orders.applyStripeFact({
      eventId: "evt_1", eventType: "charge.refunded", livemode: false, orderId: ORDER_ID, stripeObjectId: "ch_1", kind: "payment_reversal",
      sessionId: null, paymentIntentId: PI_ID, amountCents: 500, currency: "usd", amountRefundedCents: 500, disputed: false, reviewReason: null,
    });
    const byPath = Object.fromEntries(calls.map((c) => [c.url.pathname.split("/").pop(), Object.keys(c.body as object)]));
    for (const fn of ["blueprint_supersede_unshown_order", "blueprint_apply_stripe_fact"]) assert.deepEqual(byPath[fn], declaredParams(fn), fn);
    assert.deepEqual(byPath.blueprint_cleanup_abandoned, ["p_limit"]);
    assert.match(MIGRATION, /CREATE FUNCTION public\.blueprint_cleanup_abandoned\(p_limit integer\)/);
  });

  it("lists only open, attached, old orders for reconciliation", async () => {
    const { orders, calls } = repository(() => ({ status: 200, body: [{ id: ORDER_ID, stripe_session_id: SESSION_ID }] }));
    assert.deepEqual(await orders.listReconcileCandidates("2026-11-07T10:00:00.000Z", 100), [{ id: ORDER_ID, sessionId: SESSION_ID }]);
    const q = calls[0].url.searchParams;
    assert.equal(q.get("payment_status"), "eq.awaiting_payment");
    assert.equal(q.get("stripe_session_id"), "not.is.null");
    assert.equal(q.get("created_at"), "lt.2026-11-07T10:00:00.000Z");
    assert.equal(q.get("limit"), "100");
  });

  it("reads only columns that exist", () => {
    for (const column of Object.keys(ROW)) assert.match(MIGRATION_CODE, new RegExp(`^\\s+${column}\\s`, "m"), column);
  });
});

// --- boundaries -----------------------------------------------------------------

describe("boundaries around the payment code", () => {
  const root = new URL("..", import.meta.url).pathname;
  function sourceFiles(dir: string): string[] {
    return readdirSync(join(root, dir)).flatMap((entry) => {
      const relative = join(dir, entry);
      if (statSync(join(root, relative)).isDirectory()) return sourceFiles(relative);
      return /\.(ts|tsx)$/.test(entry) ? [relative] : [];
    });
  }

  it("keeps Stripe and payment code out of everything but its four routes", () => {
    // The preview and saved-link routes read the delivery configuration only.
    const allowed = new Set(["app/api/blueprint/checkout/route.ts", "app/api/blueprint/report/route.ts", "app/api/blueprint/preview/route.ts", "app/api/blueprint/claim/route.ts", "app/api/stripe/webhook/route.ts", "app/api/cron/blueprint-cleanup/route.ts"]);
    for (const file of [...sourceFiles("app"), ...sourceFiles("components")]) {
      if (allowed.has(file)) continue;
      assert.doesNotMatch(readFileSync(join(root, file), "utf8"), /from ["']stripe["']|server\/payments/, file);
    }
  });

  it("keeps the free Hybrid Score independent of payment", () => {
    assert.doesNotMatch(readFileSync(join(root, "app/api/score/route.ts"), "utf8"), /payments|stripe|checkout/i);
  });

  it("reuses the existing validation, and keeps the model out of the payment code", () => {
    for (const file of sourceFiles("lib/server/payments")) {
      const text = readFileSync(join(root, file), "utf8");
      assert.doesNotMatch(text, /from ["']openai["']/, file);
      assert.doesNotMatch(text, /athleteReview\/(prompt|reportSchema|scenarios|diagnosis|modelSettings)/, file);
    }
    const questionnaire = readFileSync(join(root, "lib/server/payments/questionnaire.ts"), "utf8");
    assert.match(questionnaire, /from "@\/lib\/athleteReview\/benchmarkValidation"/);
    assert.match(questionnaire, /from "@\/lib\/athleteReview\/questions"/);
  });
});

describe("what checkout refuses to sell", () => {
  const refuse = async (overrides: Record<string, unknown>) => {
    const { deps, orders, calls } = checkoutDeps();
    const res = await handleCheckout(checkoutRequest(body({ answers: answers(overrides) })), deps);
    assert.equal(orders.orders.length, 0, "no order");
    assert.equal(calls.length, 0, "no Stripe session");
    assert.equal(res.status, 400);
    const { error } = await res.json();
    assert.equal(error.code, "INVALID_ANSWERS");
    return error.message as string;
  };

  it("an under-16, a missing tick, and a target that makes no sense: before any order or Stripe session exists", async () => {
    assert.match(await refuse({ ageRange: "u16" }), /aged 16 and over/);
    assert.equal(await refuse({ ageRange: "u18" }), "A parent or guardian needs to agree first.");
    assert.equal(await refuse({ injuryAccepted: undefined }), "Tick this box to continue.");
    assert.match(await refuse({ primaryGoal: "strength", priorityLift: "bench", targetLiftValue: 900 }), /outside the range we accept/);
    assert.match(await refuse({ primaryGoal: "endurance", targetEvent: "half", targetTime: "banana" }), /Enter a time like 22:30/);
  });

  it("sells to a 16-year-old whose guardian agreed, and freezes the ticks with the order", async () => {
    const { deps, orders } = checkoutDeps();
    const res = await handleCheckout(checkoutRequest(body({ answers: answers({ ageRange: "u18", guardianAgrees: true }) })), deps);
    assert.equal(res.status, 200);
    const frozen = JSON.stringify(orders.orders[0].snapshot);
    assert.match(frozen, /"guardianAgrees":true/);
    assert.match(frozen, /"injuryAccepted":true/);
  });
});
