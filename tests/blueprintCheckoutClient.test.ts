// The paywall's checkout client: request, attempt keys, every server answer,
// trusted redirects and availability. No network: fetch is a fake. The client
// is run against the real route handler in tests/blueprintPayments.test.ts.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PaymentAction, type PaymentState } from "../app/athlete-review/components/PaywallScreen";
import { PaymentReturnScreen } from "../app/athlete-review/components/screens";
import {
  CHECKOUT_ENDPOINT,
  TRUSTED_CHECKOUT_HOSTS,
  attemptKeyFor,
  buildCheckoutRequest,
  fetchCheckoutAvailability,
  interpretCheckoutResponse,
  startCheckout,
  trustedCheckoutUrl,
  type CheckoutProblem,
} from "../lib/athleteReview/checkoutClient";
import { IDEMPOTENCY_KEY } from "../lib/scoring/core";
import { FIXTURE_ANSWERS } from "./fixtures/blueprint";
import type { ResultSnapshotV1 } from "../lib/athleteReview/types";

const URL_OK = "https://checkout.stripe.com/c/pay/cs_test_fixture#frag";

const SNAPSHOT: ResultSnapshotV1 = {
  v: 1,
  savedAt: 1,
  inputs: {
    bodyweightKg: 82, benchKg: 100, squatKg: 140, deadliftKg: 180, enduranceSeconds: 6200,
    runDistance: "5k", runTimeText: "22:30", runSeconds: 1350, unitSystem: "kg",
  },
  benchmark: { datasetVersionId: "8bd76e2f-4cfb-47f0-8407-e5b812a6709d", scoreVersion: "2.0.0" },
  display: {
    hybridScore: 61, strengthPercentile: 72.4, endurancePercentile: 54.1, strengthIndex: 70, enduranceIndex: 55,
    tier: "ADVANCED", archetype: "STRENGTH-LEANING HYBRID", rank: null, totalAthletes: null, betterThanPercent: null,
  },
};

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const store = new Map<string, string>();
const g = globalThis as { window?: unknown };
beforeEach(() => {
  store.clear();
  g.window = {
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  };
});
afterEach(() => {
  delete g.window;
});

const counter = () => {
  let n = 0;
  return () => `test-key-${String(++n).padStart(4, "0")}`;
};
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const failure = (status: number, code: string, message = "server text", headers = {}) =>
  json(status, { error: { code, message } }, headers);

/** A fake server answering in order, recording the key each request carried. */
function server(...answers: (Response | Error)[]) {
  const keys: string[] = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    assert.equal(url, CHECKOUT_ENDPOINT);
    keys.push(JSON.parse(String(init?.body)).idempotency_key);
    const next = answers.shift() ?? new Error("no more answers");
    if (next instanceof Error) throw next;
    return next;
  };
  return { keys, fetchImpl };
}

describe("checkout request", () => {
  it("sends the benchmark and answers only: no price, score or percentile", () => {
    const request = buildCheckoutRequest(SNAPSHOT, FIXTURE_ANSWERS);
    assert.deepEqual(Object.keys(request).sort(), ["answers", "benchmark"]);
    assert.deepEqual(request.benchmark, {
      bodyweight_kg: 82, bench_kg: 100, squat_kg: 140, deadlift_kg: 180, endurance_seconds: 6200, run_distance: "5k",
      run_seconds: 1350, unit_system: "kg", dataset_version_id: "8bd76e2f-4cfb-47f0-8407-e5b812a6709d", score_version: "2.0.0",
    });
    assert.doesNotMatch(JSON.stringify(request), /percentile|hybridScore|amount|price|new_purchase/i);
  });

  it("drops the run when there is no endurance result", () => {
    const { benchmark } = buildCheckoutRequest({ ...SNAPSHOT, inputs: { ...SNAPSHOT.inputs, enduranceSeconds: null } }, FIXTURE_ANSWERS);
    assert.equal(benchmark.run_distance, null);
    assert.equal(benchmark.run_seconds, null);
  });

  it("drops answers to hidden questions, and is the same whatever order answers were given in", () => {
    const withHidden = { ...FIXTURE_ANSWERS, mainConstraint: "time" as const, injuryNote: "left over" };
    assert.equal("injuryNote" in buildCheckoutRequest(SNAPSHOT, withHidden).answers, false);
    const reversed = Object.fromEntries(Object.entries(FIXTURE_ANSWERS).reverse());
    assert.equal(JSON.stringify(buildCheckoutRequest(SNAPSHOT, reversed)), JSON.stringify(buildCheckoutRequest(SNAPSHOT, FIXTURE_ANSWERS)));
  });
});

describe("purchase attempt key", () => {
  const request = () => buildCheckoutRequest(SNAPSHOT, FIXTURE_ANSWERS);

  it("is stable for the same questionnaire, and new for a changed one", () => {
    const make = counter();
    const key = attemptKeyFor(request(), make);
    assert.equal(attemptKeyFor(request(), make), key);
    const changed = buildCheckoutRequest(SNAPSHOT, { ...FIXTURE_ANSWERS, daysAvailable: 2 });
    assert.notEqual(attemptKeyFor(changed, make), key);
  });

  it("is a key the server accepts, and stores no answers", () => {
    const note = "Private knee note";
    const key = attemptKeyFor(buildCheckoutRequest(SNAPSHOT, { ...FIXTURE_ANSWERS, holdingBack: note }));
    assert.match(key, IDEMPOTENCY_KEY.pattern);
    assert.ok(key.length >= IDEMPOTENCY_KEY.minLength && key.length <= IDEMPOTENCY_KEY.maxLength);
    assert.equal([...store.values()].join().includes(note), false);
  });

  it("survives corrupt or blocked storage", () => {
    store.set("strendex_bp_checkout_attempt_v1", "{not json");
    assert.equal(attemptKeyFor(request(), () => "replacement-1"), "replacement-1");
    g.window = { get sessionStorage() { throw new Error("blocked"); } };
    assert.equal(attemptKeyFor(request(), () => "replacement-2"), "replacement-2");
  });

  for (const [label, answer] of [
    ["a network failure", () => new TypeError("network")],
    ["a 500", () => failure(500, "INTERNAL")],
    ["a rate limit", () => failure(429, "RATE_LIMITED")],
    ["checkout switched off", () => failure(503, "CHECKOUT_UNAVAILABLE")],
    ["an already purchased Blueprint", () => failure(409, "ALREADY_PURCHASED")],
    ["a closing checkout, which may have been paid", () => failure(409, "CHECKOUT_CLOSING")],
    ["an order no longer open, which may have been paid", () => failure(409, "ORDER_NOT_OPEN")],
    ["a successful checkout", () => json(200, { checkoutUrl: URL_OK })],
  ] as const) {
    it(`is kept after ${label}`, async () => {
      const make = counter();
      const s = server(answer(), json(200, { checkoutUrl: URL_OK }));
      await startCheckout(SNAPSHOT, FIXTURE_ANSWERS, { fetchImpl: s.fetchImpl, makeKey: make });
      await startCheckout(SNAPSHOT, FIXTURE_ANSWERS, { fetchImpl: s.fetchImpl, makeKey: make });
      assert.deepEqual(s.keys, ["test-key-0001", "test-key-0001"]);
    });
  }

  for (const [status, code] of [
    [502, "CHECKOUT_UNAVAILABLE"],
    [409, "IDEMPOTENCY_CONFLICT"],
    [400, "INVALID_IDEMPOTENCY_KEY"],
  ] as const) {
    it(`is replaced after ${code} (${status}), on the athlete's next try only`, async () => {
      const make = counter();
      const s = server(failure(status, code), json(200, { checkoutUrl: URL_OK }));
      const first = await startCheckout(SNAPSHOT, FIXTURE_ANSWERS, { fetchImpl: s.fetchImpl, makeKey: make });
      assert.equal(first.kind, "problem");
      assert.equal(s.keys.length, 1, "no automatic retry");
      await startCheckout(SNAPSHOT, FIXTURE_ANSWERS, { fetchImpl: s.fetchImpl, makeKey: make });
      assert.deepEqual(s.keys, ["test-key-0001", "test-key-0002"]);
    });
  }

  for (const code of ["ORDER_NOT_OPEN", "CHECKOUT_CLOSING", "CHECKOUT_UNAVAILABLE", "INTERNAL"]) {
    it(`${code} is never retried automatically`, async () => {
      const s = server(failure(409, code), json(200, { checkoutUrl: URL_OK }));
      assert.equal((await startCheckout(SNAPSHOT, FIXTURE_ANSWERS, { fetchImpl: s.fetchImpl })).kind, "problem");
      assert.equal(s.keys.length, 1);
    });
  }

  it("ORDER_NOT_OPEN gets a new key only when the athlete starts a new checkout", async () => {
    const make = counter();
    const s = server(failure(409, "ORDER_NOT_OPEN"), json(200, { checkoutUrl: URL_OK }));
    const p = (await startCheckout(SNAPSHOT, FIXTURE_ANSWERS, { fetchImpl: s.fetchImpl, makeKey: make })) as CheckoutProblem;
    assert.equal(p.action, "restart");
    assert.match(p.message, /If you already paid, keep your Stripe receipt and don’t pay again\./);
    await startCheckout(SNAPSHOT, FIXTURE_ANSWERS, { fetchImpl: s.fetchImpl, makeKey: make, newAttempt: true });
    assert.deepEqual(s.keys, ["test-key-0001", "test-key-0002"]);
    const source = read("../app/athlete-review/components/PaywallScreen.tsx").replace(/\s+/g, " ");
    assert.match(source, /void pay\(payment\.problem\.action === "restart"\);/);
    assert.match(source, /onPay=\{\(\) => pay\(\)\}/);
  });

  it("never asks to buy twice", () => {
    for (const f of ["../lib/athleteReview/checkoutClient.ts", "../app/athlete-review/components/PaywallScreen.tsx"]) {
      assert.doesNotMatch(read(f), /new_purchase/, f);
    }
  });
});

describe("trusted redirect", () => {
  it("accepts only https on Stripe's documented Checkout host", () => {
    assert.deepEqual(TRUSTED_CHECKOUT_HOSTS, ["checkout.stripe.com"]);
    assert.equal(trustedCheckoutUrl(URL_OK), URL_OK);
    for (const bad of [
      "http://checkout.stripe.com/c/pay/x",
      "https://checkout.stripe.com.evil.example/c/pay/x",
      "https://evil.example/checkout.stripe.com",
      "https://notcheckout.stripe.com/x",
      "https://stripe.com/x",
      "https://checkout.link.com/x",
      "https://user:pass@checkout.stripe.com/x",
      "https://checkout.stripe.com@evil.example/x",
      "https://checkout.stripe.com:8443/x",
      "//checkout.stripe.com/x",
      "/athlete-review?checkout=success",
      "javascript:alert(1)",
      "data:text/html,x",
      "",
      null,
      undefined,
      42,
      { href: URL_OK },
    ]) {
      assert.equal(trustedCheckoutUrl(bad), null, String(bad));
    }
  });

  it("fails safely on an unfamiliar host and reports the hostname only", () => {
    const outcome = interpretCheckoutResponse(200, { checkoutUrl: "https://pay.unknown.example/secret-path?token=abc" }, null);
    assert.equal(outcome.kind, "problem");
    const p = outcome as CheckoutProblem;
    assert.equal(p.action, "none");
    assert.equal(p.blockedHost, "pay.unknown.example");
    assert.doesNotMatch(JSON.stringify(p), /secret-path|token/);
    assert.equal((interpretCheckoutResponse(200, {}, null) as CheckoutProblem).blockedHost, "invalid");
  });

  it("the paywall reports it with no more than the hostname", () => {
    const source = read("../app/athlete-review/components/PaywallScreen.tsx");
    assert.match(source, /trackAthleteReview\("athlete_review_checkout_blocked", \{ host: outcome\.blockedHost \}\)/);
    assert.equal(source.match(/window\.location\.assign\(/g)?.length, 1);
    assert.match(source, /if \(outcome\.kind === "redirect"\) \{\s*window\.location\.assign\(outcome\.url\);/);
  });
});

describe("every server answer", () => {
  const cases: [number, string, string][] = [
    [429, "RATE_LIMITED", "retry"],
    [409, "CHECKOUT_CLOSING", "retry"],
    [409, "ORDER_NOT_OPEN", "restart"],
    [409, "IDEMPOTENCY_CONFLICT", "retry"],
    [502, "CHECKOUT_UNAVAILABLE", "retry"],
    [500, "INTERNAL", "retry"],
    [409, "ALREADY_PURCHASED", "none"],
    [409, "RECALCULATE", "recalculate"],
    [400, "INVALID_BENCHMARK", "recalculate"],
    [400, "INVALID_ANSWERS", "answers"],
    [403, "FORBIDDEN_ORIGIN", "none"],
    [418, "SOMETHING_NEW", "retry"],
  ];
  for (const [status, code, action] of cases) {
    it(`${status} ${code} -> ${action}`, () => {
      const p = interpretCheckoutResponse(status, { error: { code, message: 'Missing answer for "primaryGoal".' } }, null) as CheckoutProblem;
      assert.equal(p.kind, "problem");
      assert.equal(p.action, action);
      assert.ok(p.message.length > 0);
      // Only the rate limit's own sentence is written for customers.
      if (code !== "RATE_LIMITED") assert.doesNotMatch(p.message, /primaryGoal/);
    });
  }

  it("the route being off is 'unavailable', not an error to retry", () => {
    assert.deepEqual(interpretCheckoutResponse(503, { error: { code: "CHECKOUT_UNAVAILABLE" } }, null), { kind: "unavailable" });
  });

  it("says when a closing checkout can be tried again", () => {
    const closing = (after: string | null) =>
      (interpretCheckoutResponse(409, { error: { code: "CHECKOUT_CLOSING" } }, after) as CheckoutProblem).message;
    assert.match(closing("360"), /in 6 minutes\./);
    assert.match(closing("1"), /in 1 minute\./);
    for (const odd of [null, "", "soon", "-5"]) assert.match(closing(odd), /shortly\./);
  });

  it("survives a body that is not JSON, and no answer at all", async () => {
    const html = server(new Response("<html>", { status: 502 }));
    assert.equal((await startCheckout(SNAPSHOT, FIXTURE_ANSWERS, { fetchImpl: html.fetchImpl })).kind, "problem");
    for (const payload of [null, "x", [], { error: "x" }]) {
      assert.equal((interpretCheckoutResponse(500, payload, null) as CheckoutProblem).action, "retry");
    }
    const offline = server(new TypeError("offline"));
    const p = (await startCheckout(SNAPSHOT, FIXTURE_ANSWERS, { fetchImpl: offline.fetchImpl })) as CheckoutProblem;
    assert.equal(p.code, "UNREACHABLE");
    assert.equal(p.action, "retry");
  });
});

describe("availability", () => {
  const ask = (answer: Response | Error) =>
    fetchCheckoutAvailability({
      fetchImpl: async () => {
        if (answer instanceof Error) throw answer;
        return answer;
      },
    });

  it("is available only on a clear yes", async () => {
    assert.equal(await ask(json(200, { available: true })), "available");
    for (const body of [{ available: false }, { available: "true" }, { available: 1 }, {}, null, "true"]) {
      assert.equal(await ask(json(200, body)), "unavailable", JSON.stringify(body));
    }
    assert.equal(await ask(json(500, { available: true })), "unavailable");
    assert.equal(await ask(json(405, {})), "unavailable");
    assert.equal(await ask(new Response("<html>", { status: 200 })), "unavailable");
    assert.equal(await ask(new TypeError("offline")), "unreachable");
  });
});

describe("the payment action in every state", () => {
  const render = (state: PaymentState) =>
    renderToStaticMarkup(createElement(PaymentAction, { state, onPay: () => {}, onRetry: () => {}, onBack: () => {} }));
  const problem = (action: CheckoutProblem["action"]): PaymentState => ({
    status: "problem",
    problem: { kind: "problem", code: "X", message: "What happened.", action },
    retry: "pay",
  });

  it("is clickable only when ready or retrying", () => {
    for (const state of [{ status: "checking" }, { status: "unavailable" }, { status: "starting" }] as PaymentState[]) {
      const html = render(state);
      assert.match(html, /<button[^>]* disabled=""/, state.status);
      assert.doesNotMatch(html, /DFFF00/, state.status);
    }
    assert.match(render({ status: "ready" }), /<button(?![^>]*disabled)[^>]*>Continue to payment<\/button>/);
    assert.match(render(problem("retry")), /<button(?![^>]*disabled)[^>]*>Try again<\/button>/);
    const restart = render(problem("restart"));
    assert.match(restart, /<button(?![^>]*disabled)[^>]*>Start a new checkout<\/button>/);
    assert.doesNotMatch(restart, /DFFF00/, "not the primary action: the order may have been paid");
    assert.match(render(problem("answers")), />Check my answers<\/button>/);
    assert.match(render(problem("recalculate")), /href="\/tool\?intent=athlete-review"/);
    assert.doesNotMatch(render(problem("none")), /<button|<a /);
  });

  it("announces progress and problems", () => {
    assert.match(render({ status: "starting" }), /aria-busy="true"[^>]*>Opening checkout…/);
    assert.match(render(problem("retry")), /role="alert"[^>]*>What happened\./);
    assert.match(text(render({ status: "ready" })), /You’ll complete payment on Stripe’s secure checkout page\./);
  });

  it("claims nothing about statements, fees or currency", () => {
    const files = ["../app/athlete-review/components/PaywallScreen.tsx", "../app/athlete-review/components/screens.tsx", "../lib/athleteReview/checkoutClient.ts"];
    for (const f of files) assert.doesNotMatch(read(f), /LINK\.COM|statement|conversion|local currency/i, f);
  });

  it("guards against repeated clicks, leaving mid-request and a restored page", () => {
    const source = read("../app/athlete-review/components/PaywallScreen.tsx").replace(/\s+/g, " ");
    assert.match(source, /async function pay\(newAttempt = false\) \{ if \(inFlight\.current\) return;/);
    assert.match(source, /if \(controller\.signal\.aborted\) return; if \(outcome\.kind === "redirect"\)/);
    assert.match(source, /addEventListener\("pageshow", onShow\)/);
    assert.match(source, /if \(!event\.persisted\) return;/);
  });
});

describe("the screen after Stripe", () => {
  const page = text(renderToStaticMarkup(createElement(PaymentReturnScreen)));
  const all = read("../app/athlete-review/components/screens.tsx");
  const source = all.slice(all.indexOf("Back from Stripe ──"), all.indexOf("Generating and error ─"));

  it("confirms nothing and grants nothing", () => {
    assert.match(page, /This page can’t confirm a payment\./);
    assert.doesNotMatch(page, /thank|success|confirmed|received|complete|your blueprint is ready/i);
    assert.doesNotMatch(source, /fetch\(|\/api\/|ReportView|useEffect|onClick|checkoutClient|clearAnswers/);
    assert.doesNotMatch(page, /US\$/);
  });

  it("is marked for replacement by verified delivery", () => {
    assert.match(source, /TEMPORARY, for sandbox testing\. Replace with verified report delivery/);
  });
});
