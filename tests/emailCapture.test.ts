// Email capture: consent, unticked by default, unguessable checked links,
// no-reveal lookups, rate limits, one Blueprint email per payment, PostHog.
// No network and no database: the repository, mailer and limits are fakes.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Stripe from "stripe";

import EmailResults from "../app/tool/EmailResults";
import EmailLookupForm from "../components/email/EmailLookupForm";
import { redactEmails, sanitizeCaptureResult } from "../lib/analytics/sanitize";
import { readContactFragment, readSavedResultFragment } from "../lib/email/client";
import {
  CONSENT_WORDING,
  CONSENT_WORDING_VERSION,
  FIND_RESULTS_MESSAGE,
  LOST_PLAN_MESSAGE,
  MARKETING_CONSENT_LABEL,
  MARKETING_CONSENT_NOTE,
  normalizeEmail,
} from "../lib/email/consent";
import { isValidLinkKey } from "../lib/server/blueprint/savedLink";
import { loadEmailConfig, mayEmail, type EmailConfig } from "../lib/server/email/config";
import type {
  ClaimOutcome,
  EmailRepository,
  MarketingState,
  OpenedLinkRow,
  SignupInput,
} from "../lib/server/email/repository";
import type { Mailer, OutgoingEmail } from "../lib/server/email/resend";
import { createResendMailer } from "../lib/server/email/resend";
import {
  deliverBlueprintEmail,
  handleEmailLookup,
  handleEmailResults,
  handleMarketingAction,
  handleOpenResult,
  runEmailMaintenance,
  type EmailLimits,
  type SendDeps,
} from "../lib/server/email/service";
import { escapeHtml, resultsEmail } from "../lib/server/email/templates";
import {
  KEY_SHAPE,
  addressRateKey,
  confirmUrl,
  isValidKey,
  keyFor,
  oneClickUnsubscribeUrl,
  parseResultLinkToken,
  preferencesUrl,
  resultEmailKey,
  resultLinkUrl,
} from "../lib/server/email/tokens";
import type { WebhookConfig } from "../lib/server/payments/config";
import type { ApplyResult, OrderRepository, StripeFact } from "../lib/server/payments/orderRepository";
import { BLUEPRINT_PRODUCT } from "../lib/server/payments/product";
import { handleStripeWebhook, type StripeReader } from "../lib/server/payments/webhook";
import type { RateLimitDecision } from "../lib/server/rateLimit";
import { parseSavedInputs, parseScoreResponse } from "../lib/tool/scoreSubmission";

const SITE = "https://staging.example.test";
const SECRET = "email-link-secret-for-tests-only-0123456789";
const BP_SECRET = "blueprint-link-secret-for-tests-only-012345";
const RESULT_ID = "res_abcdefghjkmnpqrstvwxyz01";
const LINK_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const CONTACT_ID = "12345678-1234-4234-8234-123456789abc";
const ORDER_ID = "11111111-2222-4333-8444-555555555555";
const IP = "203.0.113.7";

function silenceLogs() {
  const saved = { log: console.log, warn: console.warn, error: console.error };
  const lines: string[] = [];
  console.log = console.warn = console.error = (line: string) => void lines.push(String(line));
  return {
    lines,
    restore: () => Object.assign(console, saved),
  };
}

const CONFIG: EmailConfig = {
  apiKey: "re_test_key_123456",
  linkSecret: SECRET,
  siteOrigin: SITE,
  livemode: false,
  from: "Strendex <results@strendex.fit>",
  replyTo: "ryan@strendex.fit",
  dailyCap: 100,
  testRecipients: null,
};

function savedRow(overrides: Record<string, unknown> = {}): OpenedLinkRow {
  return {
    contact_id: CONTACT_ID,
    public_result_id: RESULT_ID,
    athlete_name: "Sam",
    sex: "male",
    calculated_at: "2026-12-20T10:00:00.000Z",
    hq_score: 72,
    strength_index: 70,
    endurance_index: 74,
    strength_percentile: 68,
    endurance_percentile: 76,
    tier: "ADVANCED",
    archetype: "POWER HYBRID",
    status: "approved",
    visibility: "private",
    provenance: "self_reported",
    verification_status: "unverified",
    score_version: "3.0.0",
    dataset_version_id: "99999999-8888-4777-8666-555555555555",
    dataset_label: "Modelled 3.0.0",
    dataset_kind: "modelled_public",
    dataset_sample_size: 5000,
    dataset_confidence: "established",
    original_unit_system: "lb",
    original_bodyweight: 185.5,
    original_bench: 225,
    original_squat: 315,
    original_deadlift: 405,
    original_run_distance: "5k",
    original_run_seconds: 1380,
    ...overrides,
  } as OpenedLinkRow;
}

/** An in-memory stand-in for the database functions, faithful to their rules. */
class FakeRepo implements EmailRepository {
  signups: SignupInput[] = [];
  contacts = new Map<string, string>();
  links = new Map<string, { email: string; resultId: string }>();
  marketing = new Map<string, MarketingState>();
  knownResults = new Set([RESULT_ID]);
  paid = new Map<string, string>(); // orderId -> email
  delivery = new Map<string, { status: "pending" | "sending" | "sent" | "failed"; attempts: number; email: string }>();
  eligible = new Set([ORDER_ID]);
  calls: string[] = [];
  touched = 0;

  private contactFor(email: string) {
    if (!this.contacts.has(email)) this.contacts.set(email, this.contacts.size === 0 ? CONTACT_ID : crypto.randomUUID());
    return this.contacts.get(email)!;
  }

  async recordResultSignup(input: SignupInput) {
    this.calls.push("recordResultSignup");
    if (!this.knownResults.has(input.publicResultId)) return { outcome: "unknown_result" as const };
    this.signups.push(input);
    const contactId = this.contactFor(input.email);
    this.links.set(LINK_ID, { email: input.email, resultId: input.publicResultId });
    if (input.marketingTicked && this.marketing.get(contactId) !== "subscribed") this.marketing.set(contactId, "pending");
    return {
      outcome: "recorded" as const,
      contactId,
      linkId: LINK_ID,
      signupId: crypto.randomUUID(),
      marketing: this.marketing.get(contactId) ?? "none",
    };
  }
  async resultLinksFor(email: string) {
    this.calls.push("resultLinksFor");
    const links = [...this.links.entries()].filter(([, l]) => l.email === email);
    return {
      contactId: this.contacts.get(email) ?? null,
      links: links.map(([linkId]) => ({ linkId, hybridScore: 72, tier: "ADVANCED", calculatedAt: "2026-12-20T10:00:00.000Z" })),
    };
  }
  async openResultLink(linkId: string) {
    this.calls.push("openResultLink");
    return this.links.has(linkId) ? savedRow() : null;
  }
  async recordMarketingEvent(contactId: string, action: "confirmed" | "unsubscribed") {
    this.calls.push(`marketing:${action}`);
    if (![...this.contacts.values()].includes(contactId)) return { outcome: "unknown_contact" as const, marketing: "none" as const };
    const state = this.marketing.get(contactId) ?? "none";
    if (action === "confirmed" && state === "pending") {
      this.marketing.set(contactId, "subscribed");
      return { outcome: "recorded" as const, marketing: "subscribed" as const };
    }
    if (action === "unsubscribed" && (state === "pending" || state === "subscribed")) {
      this.marketing.set(contactId, "unsubscribed");
      return { outcome: "recorded" as const, marketing: "unsubscribed" as const };
    }
    return { outcome: "unchanged" as const, marketing: state };
  }
  async touchContact() {
    this.touched += 1;
  }
  async claimDelivery(orderId: string, email: string | null): Promise<ClaimOutcome> {
    this.calls.push("claimDelivery");
    if (!this.eligible.has(orderId)) return { outcome: "not_eligible" };
    if (email && !this.delivery.has(orderId)) this.delivery.set(orderId, { status: "pending", attempts: 0, email });
    const row = this.delivery.get(orderId);
    if (!row) return { outcome: "no_email" };
    if (row.status === "sent") return { outcome: "already_sent" };
    if (row.status === "sending") return { outcome: "in_progress" };
    if (row.attempts >= 5) return { outcome: "exhausted" };
    row.status = "sending";
    row.attempts += 1;
    return { outcome: "claimed", email: row.email, contactId: this.contactFor(row.email) };
  }
  async finishDelivery(orderId: string, sent: boolean) {
    const row = this.delivery.get(orderId);
    if (row && row.status === "sending") row.status = sent ? "sent" : "failed";
  }
  async deliveryRetryCandidates() {
    return [...this.delivery.entries()].filter(([, r]) => r.status === "failed" && r.attempts < 5).map(([id]) => id);
  }
  async paidOrdersFor(email: string) {
    this.calls.push("paidOrdersFor");
    const orders = [...this.paid.entries()].filter(([, e]) => e === email).map(([orderId]) => ({ orderId, paidAt: "2026-12-19T00:00:00.000Z" }));
    return { contactId: orders.length ? this.contactFor(email) : null, orders };
  }
  async cleanupStale() {
    return 0;
  }
}

class FakeMailer {
  sent: OutgoingEmail[] = [];
  fail = false;
  mailer: Mailer = async (email) => {
    this.sent.push(email);
    return this.fail ? { ok: false, code: "provider_500" } : { ok: true, id: `msg_${this.sent.length}` };
  };
}

const OK: RateLimitDecision = { ok: true };
const LIMITED: RateLimitDecision = { ok: false, reason: "limit", bucket: "day" };

class FakeLimits {
  ipCalls: string[] = [];
  addressKeys: string[] = [];
  dailyCalls = 0;
  ipDecision = OK;
  addressDecision = OK;
  dailyDecision = OK;
  limits: EmailLimits = {
    ip: async (scope, ip) => {
      this.ipCalls.push(`${scope}:${ip}`);
      return this.ipDecision;
    },
    address: async (key) => {
      this.addressKeys.push(key);
      return this.addressDecision;
    },
    daily: async () => {
      this.dailyCalls += 1;
      return this.dailyDecision;
    },
  };
}

function setup(overrides: Partial<EmailConfig> = {}) {
  const repo = new FakeRepo();
  const mail = new FakeMailer();
  const limits = new FakeLimits();
  const deferred: Array<() => Promise<void>> = [];
  const deps: SendDeps = {
    config: { ...CONFIG, ...overrides },
    repo,
    mailer: mail.mailer,
    limits: limits.limits,
    defer: (task) => void deferred.push(task),
    blueprintLinkSecret: BP_SECRET,
  };
  const runDeferred = async () => {
    while (deferred.length) await deferred.shift()!();
  };
  return { repo, mail, limits, deps, deferred, runDeferred };
}

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`${SITE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: SITE, "x-real-ip": IP, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function resultsBody(overrides: Record<string, unknown> = {}) {
  return {
    resultId: RESULT_ID,
    key: resultEmailKey(SECRET, RESULT_ID),
    email: "  Sam@Example.COM ",
    marketing: false,
    source: "/tool",
    ...overrides,
  };
}

// ---- Consent ------------------------------------------------------------------------

describe("consent is stored correctly", () => {
  it("unticked: the signup stores the exact wording, version, source and marketing = false", async () => {
    const logs = silenceLogs();
    try {
      const { repo, mail, deps, runDeferred } = setup();
      const res = await handleEmailResults(post("/api/email/results", resultsBody()), deps);
      assert.equal(res.status, 202);
      await runDeferred();
      assert.deepEqual(repo.signups, [
        {
          email: "sam@example.com",
          publicResultId: RESULT_ID,
          sourcePage: "/tool",
          marketingTicked: false,
          wording: CONSENT_WORDING,
          wordingVersion: CONSENT_WORDING_VERSION,
        },
      ]);
      assert.equal(mail.sent.length, 1);
      assert.equal(mail.sent[0].to, "sam@example.com");
      assert.doesNotMatch(mail.sent[0].html, /Yes, send me tips/);
    } finally {
      logs.restore();
    }
  });

  it("ticked: stored as ticked, and the email asks to confirm (pending until clicked)", async () => {
    const logs = silenceLogs();
    try {
      const { repo, mail, deps, runDeferred } = setup();
      await handleEmailResults(post("/api/email/results", resultsBody({ marketing: true })), deps);
      await runDeferred();
      assert.equal(repo.signups[0].marketingTicked, true);
      assert.equal(repo.marketing.get(CONTACT_ID), "pending");
      assert.match(mail.sent[0].html, /Yes, send me tips/);
      assert.ok(mail.sent[0].text.includes(confirmUrl(SITE, SECRET, CONTACT_ID)));
    } finally {
      logs.restore();
    }
  });

  it("the wording stored is exactly what is shown beside the box", () => {
    assert.equal(CONSENT_WORDING, `${MARKETING_CONSENT_LABEL} ${MARKETING_CONSENT_NOTE}`);
    assert.equal(MARKETING_CONSENT_LABEL, "Send me tips to improve my Hybrid Score.");
    assert.equal(
      MARKETING_CONSENT_NOTE,
      "Optional. Tips and occasional Strendex updates. No spam, unsubscribe any time. Strendex, Ontario, Canada, ryan@strendex.fit.",
    );
    assert.equal(CONSENT_WORDING_VERSION, "2026-12-21.v3");
    // Consent must cover updates too, not only tips.
    assert.match(MARKETING_CONSENT_NOTE, /Strendex updates/);
    assert.doesNotMatch(MARKETING_CONSENT_NOTE, /Ryan Woods/);
    const html = renderToStaticMarkup(createElement(EmailResults, { resultId: RESULT_ID, emailKey: "k".repeat(43) }));
    assert.ok(html.includes(MARKETING_CONSENT_LABEL));
    assert.ok(html.includes(MARKETING_CONSENT_NOTE.replace(/’/g, "’")));
  });

  it("marketing must be a real boolean: anything else is refused, nothing recorded", async () => {
    const { repo, deps, deferred } = setup();
    for (const marketing of ["true", 1, null, undefined]) {
      const res = await handleEmailResults(post("/api/email/results", resultsBody({ marketing })), deps);
      assert.equal(res.status, 400);
    }
    assert.equal(deferred.length, 0);
    assert.equal(repo.signups.length, 0);
  });

  it("confirm subscribes only from pending; unsubscribe works by page and by one-click header", async () => {
    const logs = silenceLogs();
    try {
      const { repo, deps } = setup();
      repo.contacts.set("sam@example.com", CONTACT_ID);
      repo.marketing.set(CONTACT_ID, "pending");
      const linkDeps = { config: CONFIG, repo, limits: deps.limits };
      const confirm = await handleMarketingAction(
        post("/api/email/confirm", { c: CONTACT_ID, k: keyFor(SECRET, "confirm", CONTACT_ID) }),
        linkDeps,
        "confirmed",
      );
      assert.equal(confirm.status, 200);
      assert.deepEqual(await confirm.json(), { state: "ok", marketing: "subscribed" });

      // RFC 8058: the provider POSTs a form body to the URL in the header, with no Origin.
      const url = oneClickUnsubscribeUrl(SITE, SECRET, CONTACT_ID);
      const oneClick = await handleMarketingAction(
        new Request(url, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", "x-real-ip": IP },
          body: "List-Unsubscribe=One-Click",
        }),
        linkDeps,
        "unsubscribed",
      );
      assert.deepEqual(await oneClick.json(), { state: "ok", marketing: "unsubscribed" });
      assert.ok(repo.calls.includes("marketing:unsubscribed"));

      // An old confirm link doesn't resubscribe.
      const again = await handleMarketingAction(
        post("/api/email/confirm", { c: CONTACT_ID, k: keyFor(SECRET, "confirm", CONTACT_ID) }),
        linkDeps,
        "confirmed",
      );
      assert.deepEqual(await again.json(), { state: "ok", marketing: "unsubscribed" });
    } finally {
      logs.restore();
    }
  });

  it("an unsubscribe key can't confirm, and a confirm key can't unsubscribe", async () => {
    const { repo, deps } = setup();
    repo.contacts.set("sam@example.com", CONTACT_ID);
    const linkDeps = { config: CONFIG, repo, limits: deps.limits };
    const crossed = await handleMarketingAction(
      post("/api/email/confirm", { c: CONTACT_ID, k: keyFor(SECRET, "unsubscribe", CONTACT_ID) }),
      linkDeps,
      "confirmed",
    );
    assert.equal(crossed.status, 404);
    const crossed2 = await handleMarketingAction(
      post("/api/email/unsubscribe", { c: CONTACT_ID, k: keyFor(SECRET, "confirm", CONTACT_ID) }),
      linkDeps,
      "unsubscribed",
    );
    assert.equal(crossed2.status, 404);
    assert.equal(repo.calls.filter((c) => c.startsWith("marketing")).length, 0);
  });
});

// ---- Unticked by default --------------------------------------------------------------

describe("save framing", () => {
  it("the button says Save my results, with the come-back line under the email box", () => {
    const html = renderToStaticMarkup(createElement(EmailResults, { resultId: RESULT_ID, emailKey: "k".repeat(43) }));
    assert.match(html, />Save my results</);
    assert.ok(html.includes("We’ll email you a link to your score card so you can come back to it anytime."));
    assert.ok(html.indexOf('type="email"') < html.indexOf("score card so you can come back"));
    assert.ok(html.indexOf("score card so you can come back") < html.indexOf('type="checkbox"'));
  });
});

describe("the tips box is unticked by default", () => {
  it("renders an unchecked checkbox, separate from the email box", () => {
    const html = renderToStaticMarkup(createElement(EmailResults, { resultId: RESULT_ID, emailKey: "k".repeat(43) }));
    const box = /<input[^>]*type="checkbox"[^>]*>/.exec(html)?.[0];
    assert.ok(box, "checkbox rendered");
    assert.doesNotMatch(box, /checked/);
    assert.match(box, /data-testid="marketing-consent"/);
    assert.match(html, /<input[^>]*type="email"[^>]*>/);
  });

  it("the component's state starts false and nothing else sets it", () => {
    const source = readFileSync(new URL("../app/tool/EmailResults.tsx", import.meta.url), "utf8");
    assert.match(source, /const \[marketing, setMarketing\] = useState\(false\)/);
    assert.equal((source.match(/setMarketing\(/g) ?? []).length, 1, "only the checkbox's onChange sets it");
  });

  it("the whole card and both lookup forms are hidden from PostHog autocapture", () => {
    const card = renderToStaticMarkup(createElement(EmailResults, { resultId: RESULT_ID, emailKey: "k".repeat(43) }));
    assert.match(card, /^<div class="ph-no-capture/);
    const form = renderToStaticMarkup(
      createElement(EmailLookupForm, { endpoint: "/api/email/find-results", submitLabel: "Send", doneMessage: FIND_RESULTS_MESSAGE }),
    );
    assert.match(form, /^<form[^>]*class="ph-no-capture/);
  });
});

// ---- Tokens -----------------------------------------------------------------------------

describe("links are long, unguessable and checked", () => {
  it("keys are 43 base64url characters (256 bits) and unique across 10,000 ids", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 10_000; i++) {
      const key = keyFor(SECRET, "result-link", crypto.randomUUID());
      assert.match(key, KEY_SHAPE);
      seen.add(key);
    }
    assert.equal(seen.size, 10_000);
  });

  it("only the exact key for that id, purpose and secret is accepted", () => {
    const key = keyFor(SECRET, "result-link", LINK_ID);
    assert.ok(isValidKey(SECRET, "result-link", LINK_ID, key));
    assert.ok(isValidKey(SECRET, "result-link", LINK_ID.toUpperCase(), key), "ids are case-insensitive");
    const flipped = key.slice(0, -1) + (key.endsWith("A") ? "B" : "A");
    for (const [secret, purpose, id, given] of [
      [SECRET, "result-link", LINK_ID, flipped],
      [SECRET, "result-link", LINK_ID, key.slice(0, 42)],
      [SECRET, "result-link", LINK_ID, `${key}A`],
      [SECRET, "result-link", LINK_ID, ""],
      [SECRET, "result-link", LINK_ID, 42],
      [SECRET, "unsubscribe", LINK_ID, key],
      [SECRET, "confirm", LINK_ID, key],
      [SECRET, "result-link", CONTACT_ID, key],
      [`${SECRET}x`, "result-link", LINK_ID, key],
    ] as const) {
      assert.equal(isValidKey(secret, purpose, id, given), false, `${purpose} ${String(given).slice(0, 6)}`);
    }
  });

  it("links carry the key in the fragment, never the query string, except the one-click unsubscribe URL", () => {
    const link = resultLinkUrl(SITE, SECRET, LINK_ID);
    assert.match(link, /^https:\/\/staging\.example\.test\/tool#saved=[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/);
    assert.equal(new URL(link).search, "");
    assert.equal(new URL(preferencesUrl(SITE, SECRET, CONTACT_ID)).search, "");
    assert.equal(new URL(confirmUrl(SITE, SECRET, CONTACT_ID)).search, "");
    assert.match(new URL(oneClickUnsubscribeUrl(SITE, SECRET, CONTACT_ID)).search, /^\?c=.+&k=.+$/);
    assert.deepEqual(parseResultLinkToken(new URL(link).hash.slice("#saved=".length)), {
      linkId: LINK_ID,
      key: keyFor(SECRET, "result-link", LINK_ID),
    });
    assert.equal(readSavedResultFragment(new URL(link).hash), new URL(link).hash.slice("#saved=".length));
    assert.deepEqual(readContactFragment(new URL(preferencesUrl(SITE, SECRET, CONTACT_ID)).hash), {
      c: CONTACT_ID,
      k: keyFor(SECRET, "unsubscribe", CONTACT_ID),
    });
  });

  it("opening a link: a valid one returns the saved result and its inputs; every bad one gets the same 404", async () => {
    const logs = silenceLogs();
    try {
      const { repo, deps } = setup();
      repo.links.set(LINK_ID, { email: "sam@example.com", resultId: RESULT_ID });
      const linkDeps = { config: CONFIG, repo, limits: deps.limits };
      const token = `${LINK_ID}.${keyFor(SECRET, "result-link", LINK_ID)}`;
      const res = await handleOpenResult(post("/api/email/open-result", { link: token }), linkDeps);
      assert.equal(res.status, 200);
      const body = (await res.json()) as Record<string, unknown>;
      const parsed = parseScoreResponse(body);
      assert.ok(parsed);
      assert.equal(parsed.result.resultId, RESULT_ID);
      assert.equal(parsed.result.hybridScore, 72);
      assert.equal(parsed.result.leaderboard, null);
      assert.equal(parsed.emailKey, resultEmailKey(SECRET, RESULT_ID));
      assert.deepEqual(parseSavedInputs(body.inputs), {
        display_name: "Sam",
        unit_system: "lb",
        sex: "male",
        bodyweight: 185.5,
        bench: 225,
        squat: 315,
        deadlift: 405,
        run_distance: "5k",
        run_seconds: 1380,
        visibility: "private",
      });

      const unknownId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
      const bad = [
        `${LINK_ID}.${"A".repeat(43)}`,
        `${LINK_ID}.${keyFor(SECRET, "unsubscribe", LINK_ID)}`,
        `${unknownId}.${keyFor(SECRET, "result-link", unknownId)}`,
        "not-a-link",
        token.slice(0, -1),
      ];
      const answers = new Set<string>();
      for (const link of bad) {
        const r = await handleOpenResult(post("/api/email/open-result", { link }), linkDeps);
        answers.add(`${r.status} ${JSON.stringify(await r.json())}`);
      }
      assert.deepEqual([...answers], ['404 {"state":"invalid"}']);
      assert.equal(repo.calls.filter((c) => c === "openResultLink").length, 2, "forged keys never reach the database");
    } finally {
      logs.restore();
    }
  });

  it("a result older than 3.0.0 (no stored sex) is refused like any bad link, not shown wrong", async () => {
    const logs = silenceLogs();
    try {
      const { deps } = setup();
      const repo = new FakeRepo();
      repo.links.set(LINK_ID, { email: "x@example.com", resultId: RESULT_ID });
      repo.openResultLink = async () => savedRow({ sex: null });
      const res = await handleOpenResult(
        post("/api/email/open-result", { link: `${LINK_ID}.${keyFor(SECRET, "result-link", LINK_ID)}` }),
        { config: CONFIG, repo, limits: deps.limits },
      );
      assert.equal(res.status, 404);
    } finally {
      logs.restore();
    }
  });

  it("emailing a result needs that result's key from POST /api/score: a result id alone is not enough", async () => {
    const { repo, deps, deferred } = setup();
    for (const key of ["A".repeat(43), resultEmailKey(SECRET, "res_0000000000000000000000zz"), resultEmailKey("other-secret-0123456789-0123456789", RESULT_ID)]) {
      const res = await handleEmailResults(post("/api/email/results", resultsBody({ key })), deps);
      assert.equal(res.status, 400);
    }
    assert.equal(deferred.length, 0);
    assert.equal(repo.signups.length, 0);
  });

  it("the score response's emailKey is read only when well formed", () => {
    const result = { resultId: RESULT_ID };
    assert.equal(parseScoreResponse({ result, emailKey: "x" }), null, "an incomplete result is still refused");
    const view = (body: Record<string, unknown>) =>
      parseScoreResponse({
        result: {
          ...openedResult(),
        },
        ...body,
      })?.emailKey;
    assert.equal(view({}), null);
    assert.equal(view({ emailKey: "short" }), null);
    assert.equal(view({ emailKey: "k".repeat(43) }), "k".repeat(43));
  });
});

function openedResult() {
  return {
    resultId: RESULT_ID,
    hybridScore: 72,
    strengthIndex: 70,
    enduranceIndex: 74,
    strengthPercentile: 68,
    endurancePercentile: 76,
    tier: "ADVANCED",
    archetype: "POWER HYBRID",
    moderationStatus: "approved",
    verificationStatus: "unverified",
    provenance: "self_reported",
    visibility: "private",
    scoreVersion: "3.0.0",
    datasetVersionId: "99999999-8888-4777-8666-555555555555",
    datasetLabel: "Modelled 3.0.0",
    datasetKind: "modelled_public",
    datasetSampleSize: 5000,
    datasetConfidence: "established",
    calculatedAt: "2026-12-20T10:00:00.000Z",
    leaderboard: null,
  };
}

// ---- No reveal ----------------------------------------------------------------------------

describe("Find my results and Lost your plan never reveal whether an email is known", () => {
  for (const kind of ["results", "blueprint"] as const) {
    it(`${kind}: known and unknown addresses get byte-identical answers, before any lookup`, async () => {
      const logs = silenceLogs();
      try {
        const { repo, mail, deps, deferred, runDeferred } = setup();
        repo.links.set(LINK_ID, { email: "known@example.com", resultId: RESULT_ID });
        repo.contacts.set("known@example.com", CONTACT_ID);
        repo.paid.set(ORDER_ID, "known@example.com");
        const path = kind === "results" ? "/api/email/find-results" : "/api/email/lost-plan";

        const answers: string[] = [];
        for (const email of ["known@example.com", "nobody@example.com"]) {
          const res = await handleEmailLookup(post(path, { email }), deps, kind);
          answers.push(`${res.status} ${JSON.stringify(await res.json())} ${res.headers.get("cache-control")}`);
        }
        assert.equal(answers[0], answers[1]);
        assert.equal(answers[0], '202 {"state":"accepted"} no-store');
        // Nothing about the address was looked at before answering.
        assert.deepEqual(repo.calls, []);
        assert.equal(deferred.length, 2);

        await runDeferred();
        assert.equal(mail.sent.length, 1, "only the known address gets mail");
        assert.equal(mail.sent[0].to, "known@example.com");
        if (kind === "blueprint") {
          const url = /https:\/\/\S+\/athlete-review\/open#order=([0-9a-f-]{36})&key=([A-Za-z0-9_-]{43})/.exec(mail.sent[0].text);
          assert.ok(url, "a saved Blueprint link");
          assert.ok(isValidLinkKey(BP_SECRET, url[1], false, url[2]));
        } else {
          assert.ok(mail.sent[0].text.includes(resultLinkUrl(SITE, SECRET, LINK_ID)));
        }
      } finally {
        logs.restore();
      }
    });
  }

  it("the pages show exactly the agreed messages", () => {
    assert.equal(FIND_RESULTS_MESSAGE, "If we have results for that email, we’ve sent a link.");
    assert.equal(LOST_PLAN_MESSAGE, "If we have a Blueprint for that email, we’ve sent a link.");
    for (const page of ["../app/find-my-results/page.tsx", "../app/lost-your-plan/page.tsx"]) {
      const source = readFileSync(new URL(page, import.meta.url), "utf8");
      assert.match(source, /doneMessage=\{(FIND_RESULTS_MESSAGE|LOST_PLAN_MESSAGE)\}/);
    }
    const form = readFileSync(new URL("../components/email/EmailLookupForm.tsx", import.meta.url), "utf8");
    assert.doesNotMatch(form, /payload/, "the form never reads anything from the response but its state");
  });

  it("an address over its own limit gets the same answer, and nothing is sent", async () => {
    const logs = silenceLogs();
    try {
      const { repo, mail, limits, deps, runDeferred } = setup();
      repo.links.set(LINK_ID, { email: "known@example.com", resultId: RESULT_ID });
      repo.contacts.set("known@example.com", CONTACT_ID);
      limits.addressDecision = LIMITED;
      const res = await handleEmailLookup(post("/api/email/find-results", { email: "known@example.com" }), deps, "results");
      assert.equal(res.status, 202);
      await runDeferred();
      assert.equal(mail.sent.length, 0);
      assert.deepEqual(repo.calls, [], "not even looked up");
    } finally {
      logs.restore();
    }
  });

  it("Lost your plan only ever sends links for paid, eligible orders recorded for that email", async () => {
    const logs = silenceLogs();
    try {
      const { repo, mail, deps, runDeferred } = setup();
      repo.paid.set(ORDER_ID, "buyer@example.com");
      await handleEmailLookup(post("/api/email/lost-plan", { email: "someone-else@example.com" }), deps, "blueprint");
      await runDeferred();
      assert.equal(mail.sent.length, 0);
    } finally {
      logs.restore();
    }
  });
});

// ---- Rate limits --------------------------------------------------------------------------

describe("rate limits stop the forms being used to email other people", () => {
  it("per IP: checked first, before the body is read, and answered 429", async () => {
    const logs = silenceLogs();
    try {
      const { limits, deps, deferred } = setup();
      limits.ipDecision = LIMITED;
      for (const [path, run] of [
        ["/api/email/results", (r: Request) => handleEmailResults(r, deps)],
        ["/api/email/find-results", (r: Request) => handleEmailLookup(r, deps, "results")],
        ["/api/email/lost-plan", (r: Request) => handleEmailLookup(r, deps, "blueprint")],
      ] as const) {
        const res = await run(post(path, "{not json"));
        assert.equal(res.status, 429, path);
      }
      assert.deepEqual(limits.ipCalls, [`email:${IP}`, `email:${IP}`, `email:${IP}`]);
      assert.equal(deferred.length, 0);
    } finally {
      logs.restore();
    }
  });

  it("per address: keyed by an HMAC, never the address; over the limit nothing is recorded or sent", async () => {
    const logs = silenceLogs();
    try {
      const { repo, mail, limits, deps, runDeferred } = setup();
      limits.addressDecision = LIMITED;
      const res = await handleEmailResults(post("/api/email/results", resultsBody()), deps);
      assert.equal(res.status, 202);
      await runDeferred();
      assert.equal(mail.sent.length, 0);
      assert.equal(repo.signups.length, 0);
      assert.deepEqual(limits.addressKeys, [addressRateKey(SECRET, "sam@example.com")]);
      assert.doesNotMatch(limits.addressKeys[0], /sam|example|@/);
      assert.match(limits.addressKeys[0], /^[0-9a-f]{40}$/);
    } finally {
      logs.restore();
    }
  });

  it("the same address counts once across every form", async () => {
    const logs = silenceLogs();
    try {
      const { limits, deps, runDeferred } = setup();
      await handleEmailResults(post("/api/email/results", resultsBody({ email: "Sam@example.com" })), deps);
      await handleEmailLookup(post("/api/email/find-results", { email: "sam@EXAMPLE.com" }), deps, "results");
      await handleEmailLookup(post("/api/email/lost-plan", { email: " sam@example.com" }), deps, "blueprint");
      await runDeferred();
      assert.equal(new Set(limits.addressKeys).size, 1);
      assert.equal(limits.addressKeys.length, 3);
    } finally {
      logs.restore();
    }
  });

  it("the site-wide daily cap stops sending", async () => {
    const logs = silenceLogs();
    try {
      const { mail, limits, deps, runDeferred } = setup();
      limits.dailyDecision = LIMITED;
      await handleEmailResults(post("/api/email/results", resultsBody()), deps);
      await runDeferred();
      assert.equal(mail.sent.length, 0);
      assert.equal(limits.dailyCalls, 1);
    } finally {
      logs.restore();
    }
  });

  it("opening links and preference links are limited per IP before the key is checked", async () => {
    const { repo, limits, deps } = setup();
    limits.ipDecision = LIMITED;
    const linkDeps = { config: CONFIG, repo, limits: deps.limits };
    assert.equal((await handleOpenResult(post("/api/email/open-result", { link: "x" }), linkDeps)).status, 429);
    assert.equal((await handleMarketingAction(post("/api/email/unsubscribe", {}), linkDeps, "unsubscribed")).status, 429);
    assert.deepEqual(limits.ipCalls, [`email-open:${IP}`, `email-prefs:${IP}`]);
  });

  it("the routes use the agreed limits", () => {
    const runtime = readFileSync(new URL("../lib/server/email/runtime.ts", import.meta.url), "utf8");
    assert.match(runtime, /email: \{ perMinute: 5, perDay: 20 \}/);
    assert.match(runtime, /ADDRESS_LIMIT = \{ perMinute: 2, perDay: 3 \}/);
    assert.match(runtime, /scope: "email-send", ip: "global", perMinute: dailyCap, perDay: dailyCap/);
  });

  it("a preview only ever emails the test recipients", async () => {
    const logs = silenceLogs();
    try {
      const { mail, deps, runDeferred } = setup({ testRecipients: new Set(["me@example.com"]) });
      await handleEmailResults(post("/api/email/results", resultsBody({ email: "stranger@example.com" })), deps);
      await handleEmailResults(post("/api/email/results", resultsBody({ email: "me@example.com" })), deps);
      await runDeferred();
      assert.deepEqual(mail.sent.map((m) => m.to), ["me@example.com"]);
    } finally {
      logs.restore();
    }
  });

  it("cross-site and malformed requests are refused without sending", async () => {
    const { deps, deferred } = setup();
    const cases = [
      post("/api/email/find-results", { email: "a@example.com" }, { origin: "https://evil.example" }),
      post("/api/email/find-results", { email: "a@example.com", extra: 1 }),
      post("/api/email/find-results", { email: "not an email" }),
      post("/api/email/find-results", { email: "a@example.com\r\nBcc: b@example.com" }),
      post("/api/email/find-results", { email: "a@example.com,b@example.com" }),
    ];
    for (const req of cases) assert.ok((await handleEmailLookup(req, deps, "results")).status >= 400);
    assert.equal(deferred.length, 0);
  });
});

// ---- Blueprint: once per payment -----------------------------------------------------------

const STAGING = "rnifjhxnxopyrueakxpz";
const WEBHOOK_SECRET = "whsec_fixture_not_a_real_secret";
const SESSION_ID = "cs_test_fixture";
const PI_ID = "pi_fixture_payment";
const METADATA = { order_id: ORDER_ID, product: BLUEPRINT_PRODUCT, supabase_ref: STAGING };
const WEBHOOK_CONFIG: WebhookConfig = { supabaseRef: STAGING, livemode: false, secretKey: "sk_test_fixture", webhookSecret: WEBHOOK_SECRET };

function paidSession(email: string | null = "Buyer@Example.com") {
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
    metadata: METADATA,
    customer_details: { email },
    line_items: { object: "list", has_more: false, data: [{ quantity: 1, amount_total: 500, currency: "usd" }] },
  } as unknown as Stripe.Checkout.Session;
}

function webhookEvent(type: string, object: Record<string, unknown>, id = "evt_1") {
  const payload = JSON.stringify({ id, object: "event", type, livemode: false, created: Math.floor(Date.now() / 1000), data: { object } });
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  return new Request(`${SITE}/api/stripe/webhook`, {
    method: "POST",
    headers: { "Stripe-Signature": signature, "Content-Type": "application/json" },
    body: payload,
  });
}

function webhookDeps(apply: (fact: StripeFact) => ApplyResult, session = paidSession()) {
  const confirmed: Array<[string, string | null]> = [];
  const orders = { applyStripeFact: async (fact: StripeFact) => apply(fact) } as unknown as OrderRepository;
  const stripe: StripeReader = {
    retrieveSession: async () => session,
    retrievePaymentIntent: async () =>
      ({
        id: PI_ID,
        livemode: false,
        metadata: METADATA,
        latest_charge: { id: "ch_1", amount: 500, currency: "usd", amount_refunded: 500, disputed: false },
      }) as unknown as Stripe.PaymentIntent,
  };
  return {
    confirmed,
    deps: {
      config: WEBHOOK_CONFIG,
      orders,
      stripe,
      onPaymentConfirmed: (orderId: string, email: string | null) => void confirmed.push([orderId, email]),
    },
  };
}

describe("the Blueprint email: sent once per payment", () => {
  it("the webhook passes the buyer's email from the session read back from Stripe, not the event", async () => {
    const logs = silenceLogs();
    try {
      const { deps, confirmed } = webhookDeps(() => ({ outcome: "applied", payment_status: "paid", entitlement: "eligible" }));
      const stale = { id: SESSION_ID, object: "checkout.session", metadata: METADATA, customer_details: { email: "attacker@example.com" } };
      const res = await handleStripeWebhook(webhookEvent("checkout.session.completed", stale), deps);
      assert.equal(res.status, 200);
      assert.deepEqual(confirmed, [[ORDER_ID, "Buyer@Example.com"]]);
    } finally {
      logs.restore();
    }
  });

  it("redelivered events notify again (the database claim makes it once); unpaid, review and refunds never do", async () => {
    const logs = silenceLogs();
    try {
      const cases: Array<[ApplyResult, number]> = [
        [{ outcome: "duplicate", payment_status: "paid" }, 1],
        [{ outcome: "ignored", payment_status: "paid", entitlement: "eligible" }, 1],
        [{ outcome: "review_required", payment_status: "needs_review" }, 0],
        [{ outcome: "unknown_order" }, 0],
      ];
      for (const [result, expected] of cases) {
        const { deps, confirmed } = webhookDeps(() => result);
        await handleStripeWebhook(webhookEvent("checkout.session.completed", { id: SESSION_ID, metadata: METADATA }), deps);
        assert.equal(confirmed.length, expected, result.outcome);
      }
      const refund = webhookDeps(() => ({ outcome: "applied", payment_status: "paid", entitlement: "revoked" }));
      await handleStripeWebhook(webhookEvent("charge.refunded", { id: "ch_1", payment_intent: PI_ID }), refund.deps);
      assert.equal(refund.confirmed.length, 0, "a reversal is not a payment");
    } finally {
      logs.restore();
    }
  });

  it("a failing email hook never changes what the webhook answers Stripe", async () => {
    const logs = silenceLogs();
    try {
      const { deps } = webhookDeps(() => ({ outcome: "applied", payment_status: "paid", entitlement: "eligible" }));
      const res = await handleStripeWebhook(webhookEvent("checkout.session.completed", { id: SESSION_ID, metadata: METADATA }), {
        ...deps,
        onPaymentConfirmed: () => {
          throw new Error("boom");
        },
      });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { received: true });
    } finally {
      logs.restore();
    }
  });

  it("twelve deliveries of the same payment send one email, with an idempotency key per order", async () => {
    const logs = silenceLogs();
    try {
      const repo = new FakeRepo();
      const mail = new FakeMailer();
      const deps = { config: CONFIG, repo, mailer: mail.mailer, blueprintLinkSecret: BP_SECRET };
      const outcomes = await Promise.all(Array.from({ length: 12 }, () => deliverBlueprintEmail(deps, ORDER_ID, "Buyer@Example.com")));
      assert.equal(mail.sent.length, 1);
      assert.equal(outcomes.filter((o) => o === "sent").length, 1);
      assert.equal(mail.sent[0].to, "buyer@example.com");
      assert.equal(mail.sent[0].idempotencyKey, `blueprint-delivery/${ORDER_ID}`);
      const url = /#order=([0-9a-f-]{36})&key=([A-Za-z0-9_-]{43})/.exec(mail.sent[0].text);
      assert.ok(url && url[1] === ORDER_ID && isValidLinkKey(BP_SECRET, url[1], false, url[2]));
      assert.equal(await deliverBlueprintEmail(deps, ORDER_ID, "buyer@example.com"), "already_sent");
      assert.equal(mail.sent.length, 1);
    } finally {
      logs.restore();
    }
  });

  it("a failed send is retried by the daily job, once, and then not again", async () => {
    const logs = silenceLogs();
    try {
      const repo = new FakeRepo();
      const mail = new FakeMailer();
      mail.fail = true;
      const deps = { config: CONFIG, repo, mailer: mail.mailer, blueprintLinkSecret: BP_SECRET };
      assert.equal(await deliverBlueprintEmail(deps, ORDER_ID, "buyer@example.com"), "failed");
      mail.fail = false;
      assert.deepEqual(await runEmailMaintenance({ repo, delivery: deps }), { retried: 1, failed: 0, deleted: 0 });
      assert.deepEqual(await runEmailMaintenance({ repo, delivery: deps }), { retried: 0, failed: 0, deleted: 0 });
      assert.equal(mail.sent.filter((m) => m.subject === "Your Performance Blueprint").length, 2, "one failed attempt, one delivered");
    } finally {
      logs.restore();
    }
  });

  it("no email for an ineligible order, or without the saved-link secret", async () => {
    const logs = silenceLogs();
    try {
      const repo = new FakeRepo();
      repo.eligible.clear();
      const mail = new FakeMailer();
      assert.equal(await deliverBlueprintEmail({ config: CONFIG, repo, mailer: mail.mailer, blueprintLinkSecret: BP_SECRET }, ORDER_ID, "b@example.com"), "not_eligible");
      assert.equal(await deliverBlueprintEmail({ config: CONFIG, repo: new FakeRepo(), mailer: mail.mailer, blueprintLinkSecret: null }, ORDER_ID, "b@example.com"), "no_secret");
      assert.equal(mail.sent.length, 0);
    } finally {
      logs.restore();
    }
  });
});

// ---- Every email ---------------------------------------------------------------------------

describe("every email", () => {
  it("has HTML and plain text, the business name, the contact address, a preferences link and one-click headers", async () => {
    const logs = silenceLogs();
    try {
      const { mail, deps, runDeferred } = setup();
      await handleEmailResults(post("/api/email/results", resultsBody()), deps);
      await runDeferred();
      const sent = mail.sent[0];
      for (const body of [sent.html, sent.text]) {
        assert.match(body, /Strendex/);
        assert.match(body, /ryan@strendex\.fit/);
        assert.ok(body.includes(preferencesUrl(SITE, SECRET, CONTACT_ID).replace(/&/g, body === sent.html ? "&amp;" : "&")));
        assert.ok(body.includes(resultLinkUrl(SITE, SECRET, LINK_ID)));
      }
      assert.equal(sent.headers?.["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
      assert.ok(sent.headers?.["List-Unsubscribe"].includes(oneClickUnsubscribeUrl(SITE, SECRET, CONTACT_ID)));
      assert.doesNotMatch(sent.text, /<[a-z]/i);
      assert.doesNotMatch(sent.html + sent.text, /185\.5|225|315|405|male/, "no body weight, lifts or sex in the email");
    } finally {
      logs.restore();
    }
  });

  it("escapes anything that comes from data", () => {
    assert.equal(escapeHtml(`<a href="x">'&`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
    const email = resultsEmail({
      result: { hybridScore: 50, tier: "<script>", archetype: "A&B" },
      linkUrl: `${SITE}/tool#saved=x"onmouseover="y`,
      confirmUrl: null,
      footer: { siteOrigin: SITE, preferencesUrl: `${SITE}/email/preferences#c=1&k=2` },
    });
    assert.doesNotMatch(email.html, /<script>|"onmouseover=/);
  });

  it("is sent from results@strendex.fit with replies to ryan@strendex.fit, through Resend", async () => {
    const requests: Array<{ url: string; init: RequestInit }> = [];
    const mailer = createResendMailer(CONFIG, async (url, init) => {
      requests.push({ url: String(url), init: init! });
      return new Response(JSON.stringify({ id: "re_msg_1" }), { status: 200 });
    });
    const result = await mailer({ to: "a@example.com", subject: "s", html: "<p>h</p>", text: "t", idempotencyKey: "k-1" });
    assert.deepEqual(result, { ok: true, id: "re_msg_1" });
    assert.equal(requests[0].url, "https://api.resend.com/emails");
    const body = JSON.parse(String(requests[0].init.body));
    assert.equal(body.from, "Strendex <results@strendex.fit>");
    assert.equal(body.reply_to, "ryan@strendex.fit");
    assert.deepEqual(body.to, ["a@example.com"]);
    assert.equal((requests[0].init.headers as Record<string, string>)["Idempotency-Key"], "k-1");

    const failing = createResendMailer(CONFIG, async () => new Response("recipient a@example.com rejected", { status: 422 }));
    assert.deepEqual(await failing({ to: "a@example.com", subject: "s", html: "h", text: "t" }), { ok: false, code: "provider_422" });
  });
});

// ---- Config -------------------------------------------------------------------------------

describe("email configuration fails closed", () => {
  const base = {
    NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING}.supabase.co`,
    BLUEPRINT_SITE_ORIGIN: SITE,
    EMAIL_SENDING_ENABLED: "true",
    RESEND_API_KEY: "re_abcdefgh123",
    EMAIL_LINK_SECRET: SECRET,
    EMAIL_DAILY_CAP: "20",
    EMAIL_TEST_RECIPIENTS: "Me@Example.com, not-an-email",
    VERCEL_ENV: "preview",
  };

  it("works with everything set, and on a preview allows only the test recipients", () => {
    const config = loadEmailConfig(base);
    assert.ok(config.ok);
    assert.deepEqual([...config.value.testRecipients!], ["me@example.com"]);
    assert.ok(mayEmail(config.value, "me@example.com"));
    assert.ok(!mayEmail(config.value, "someone@example.com"));
    assert.equal(config.value.from, "Strendex <results@strendex.fit>");
    assert.equal(config.value.replyTo, "ryan@strendex.fit");
  });

  it("is off unless switched on, and off when anything is missing or wrong", () => {
    for (const [change, reason] of [
      [{ EMAIL_SENDING_ENABLED: undefined }, "email_disabled"],
      [{ EMAIL_SENDING_ENABLED: "yes" }, "email_disabled"],
      [{ RESEND_API_KEY: undefined }, "resend_key_missing"],
      [{ RESEND_API_KEY: "sk_live_x" }, "resend_key_missing"],
      [{ EMAIL_LINK_SECRET: "short" }, "email_link_secret_missing"],
      [{ EMAIL_DAILY_CAP: "0" }, "email_daily_cap_invalid"],
      [{ EMAIL_DAILY_CAP: "lots" }, "email_daily_cap_invalid"],
      [{ EMAIL_TEST_RECIPIENTS: "" }, "test_recipients_missing"],
      [{ NEXT_PUBLIC_SUPABASE_URL: "https://elsewhere.example" }, "unknown_supabase_project"],
    ] as const) {
      const config = loadEmailConfig({ ...base, ...change });
      assert.equal(config.ok ? "ok" : config.reason, reason, JSON.stringify(change));
    }
  });

  it("emails anyone only on a production deployment", () => {
    const config = loadEmailConfig({ ...base, VERCEL_ENV: "production", EMAIL_TEST_RECIPIENTS: undefined });
    assert.ok(config.ok);
    assert.equal(config.value.testRecipients, null);
  });

  it("normalises addresses and refuses anything that could add a second recipient or a header", () => {
    assert.equal(normalizeEmail("  Sam@Example.COM "), "sam@example.com");
    for (const bad of ["", "sam", "sam@", "@example.com", "sam@example", "a@b.c", "a b@example.com", "a@example.com\nBcc:x@y.com", "a@example.com,b@example.com", "a..b@example.com", "<a@example.com>", 42, null, `${"a".repeat(250)}@example.com`]) {
      assert.equal(normalizeEmail(bad), null, String(bad));
    }
  });
});

// ---- PostHog --------------------------------------------------------------------------------

describe("PostHog never records an email address", () => {
  it("before_send redacts email addresses anywhere in an event", () => {
    assert.equal(redactEmails("sent to sam@example.com today"), "sent to [email] today");
    const event = sanitizeCaptureResult({
      uuid: "u",
      event: "$autocapture",
      properties: {
        $el_text: "Sam.Smith+test@Example.co.uk",
        $elements: [{ attr__value: "x@y.io" }],
        $current_url: "https://www.strendex.fit/tool#saved=abc",
      },
      $set: { email: "a@b.com" },
    } as unknown as Parameters<typeof sanitizeCaptureResult>[0]);
    const text = JSON.stringify(event);
    assert.doesNotMatch(text, /@/);
    assert.doesNotMatch(text, /#saved/);
  });

  it("session recording is off in code, inputs masked, and nothing in the email code calls PostHog", () => {
    const init = readFileSync(new URL("../instrumentation-client.ts", import.meta.url), "utf8");
    assert.match(init, /disable_session_recording: true/);
    assert.match(init, /maskAllInputs: true/);
    for (const file of [
      "../app/tool/EmailResults.tsx",
      "../components/email/EmailLookupForm.tsx",
      "../components/email/MarketingLinkAction.tsx",
      "../lib/email/client.ts",
    ]) {
      assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), "utf8"), /from "posthog-js"|posthog\.|trackAthleteReview|lib\/athleteReview\/analytics/, file);
    }
  });
});

describe("where the box sits on the results page", () => {
  it("is shown with the result, not inside a dropdown", () => {
    const view = readFileSync(new URL("../app/tool/components/ResultsView.tsx", import.meta.url), "utf8");
    const box = view.indexOf("{emailKey ? <EmailResults ");
    assert.ok(box > view.indexOf("</TiersCard>") && box < view.indexOf("<AthleteReviewEndCTA {"));
    assert.doesNotMatch(view, /<details/);
  });
});
