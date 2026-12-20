// Saved Blueprint links: the claim route, what a link opens, and the report
// API handing the link to the order's owner only. Supabase is a fake; the real
// handlers, HMAC and cookie code run. No network.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import SavedLinkBox, { SAVED_LINK_WARNING } from "../app/athlete-review/components/SavedLinkBox";
import { accessNote } from "../app/athlete-review/components/report/ReportActions";
import { REPORT_ENDPOINT, deliveryNotice, interpretDelivery } from "../lib/athleteReview/deliveryClient";
import { CLAIM_ENDPOINT, claimSavedLink, parseSavedLink } from "../lib/athleteReview/savedLinkClient";
import { handleReportGet, type ReportReadDeps } from "../lib/server/blueprint/delivery";
import {
  MIN_SECRET_LENGTH,
  OPEN_PATH,
  handleLinkClaim,
  isValidLinkKey,
  linkKey,
  loadLinkSecret,
  savedLinkUrl,
  type LinkClaimDeps,
} from "../lib/server/blueprint/savedLink";
import { SECURE_COOKIE_NAME, hashBrowserToken } from "../lib/server/payments/browserSession";
import type { DeliveryConfig } from "../lib/server/payments/config";
import { FakeReports } from "./helpers/blueprint";

const SITE = "https://strendex-blueprint-sandbox.vercel.app";
const CONFIG: DeliveryConfig = { supabaseRef: "rnifjhxnxopyrueakxpz", livemode: false, siteOrigin: SITE };
const SECRET = "s".repeat(MIN_SECRET_LENGTH + 11);
const BUYER = "a".repeat(43);
const FRIEND = "f".repeat(43);
const UNKNOWN = "99999999-9999-4999-8999-999999999999";
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

beforeEach(() => {
  for (const level of ["log", "warn", "error"] as const) mock.method(console, level, () => {});
});
afterEach(() => mock.restoreAll());

function setup(opts: { secret?: string | null; limited?: boolean } = {}) {
  const reports = new FakeReports();
  const order = reports.add({ browserTokenHash: hashBrowserToken(BUYER) });
  // The buyer's second order, from the same browser.
  const second = reports.add({ browserTokenHash: hashBrowserToken(BUYER) });
  const limitCalls: string[] = [];
  const claimDeps: LinkClaimDeps = {
    config: CONFIG,
    linkSecret: opts.secret === undefined ? SECRET : opts.secret,
    reports,
    enforceRateLimit: async (ip) => {
      limitCalls.push(ip);
      return opts.limited ? { ok: false, reason: "Please wait a minute and try again.", bucket: "minute" } : { ok: true };
    },
  };
  const readDeps: ReportReadDeps = { config: CONFIG, reports, linkSecret: opts.secret === undefined ? SECRET : opts.secret };
  return { reports, order, second, claimDeps, readDeps, limitCalls };
}

const claimRequest = (payload: unknown, token: string | null = FRIEND, headers: Record<string, string> = {}) =>
  new Request(`${SITE}${CLAIM_ENDPOINT}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      origin: SITE,
      ...(token ? { cookie: `${SECURE_COOKIE_NAME}=${token}` } : {}),
      ...headers,
    },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });

const reportGet = (token: string, order?: string) =>
  new Request(`${SITE}${REPORT_ENDPOINT}${order ? `?order=${order}` : ""}`, {
    headers: { cookie: `${SECURE_COOKIE_NAME}=${token}` },
  });

async function stateOf(res: Response) {
  return ((await res.json()) as { state: string }).state;
}

describe("the link key", () => {
  it("is 43 base64url characters, bound to the order and to test or live mode", () => {
    const key = linkKey(SECRET, UNKNOWN, false);
    assert.match(key, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(key, linkKey(SECRET, "11111111-1111-4111-8111-111111111111", false));
    assert.notEqual(key, linkKey(SECRET, UNKNOWN, true));
    assert.equal(isValidLinkKey(SECRET, UNKNOWN, false, key), true);
    assert.equal(isValidLinkKey(SECRET, UNKNOWN, true, key), false);
  });

  it("puts the order and key in the fragment, which no server or Referer sees", () => {
    const url = new URL(savedLinkUrl(SITE, UNKNOWN, linkKey(SECRET, UNKNOWN, false)));
    assert.equal(url.pathname, OPEN_PATH);
    assert.equal(url.search, "");
    assert.deepEqual(parseSavedLink(url.hash), { order: UNKNOWN, key: linkKey(SECRET, UNKNOWN, false) });
  });

  it("is off without a secret of at least 32 characters", () => {
    assert.equal(loadLinkSecret({}), null);
    assert.equal(loadLinkSecret({ BLUEPRINT_LINK_SECRET: "   " }), null);
    assert.equal(loadLinkSecret({ BLUEPRINT_LINK_SECRET: "x".repeat(MIN_SECRET_LENGTH - 1) }), null);
    assert.equal(loadLinkSecret({ BLUEPRINT_LINK_SECRET: ` ${SECRET} ` }), SECRET);
  });
});

describe("POST /api/blueprint/claim", () => {
  it("valid link: opens that order in another browser, and sets that browser's cookie", async () => {
    const s = setup();
    const res = await handleLinkClaim(claimRequest({ order: s.order.id, key: linkKey(SECRET, s.order.id, false) }), s.claimDeps);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { state: "opened", orderId: s.order.id });
    assert.match(res.headers.get("set-cookie") ?? "", new RegExp(`^${SECURE_COOKIE_NAME}=${FRIEND};`));
    assert.equal(res.headers.get("cache-control"), "no-store");

    const view = await handleReportGet(reportGet(FRIEND, s.order.id), s.readDeps);
    assert.equal(view.status, 200);
    assert.equal(((await view.json()) as { orderId: string }).orderId, s.order.id);
  });

  it("a browser with no cookie yet gets a new one, and that one opens the order", async () => {
    const s = setup();
    const res = await handleLinkClaim(claimRequest({ order: s.order.id, key: linkKey(SECRET, s.order.id, false) }, null), s.claimDeps);
    assert.equal(res.status, 200);
    const token = (res.headers.get("set-cookie") ?? "").match(new RegExp(`^${SECURE_COOKIE_NAME}=([A-Za-z0-9_-]{43});`))?.[1];
    assert.ok(token && token !== BUYER);
    assert.equal(await stateOf(await handleReportGet(reportGet(token, s.order.id), s.readDeps)), "ready");
  });

  it("opens the right order only: the buyer's second order stays hidden from the linked browser", async () => {
    const s = setup();
    await handleLinkClaim(claimRequest({ order: s.order.id, key: linkKey(SECRET, s.order.id, false) }), s.claimDeps);

    // Asked for by id: not found, exactly like an unknown order.
    const asked = await handleReportGet(reportGet(FRIEND, s.second.id), s.readDeps);
    assert.equal(asked.status, 404);
    assert.deepEqual(await asked.json(), { state: "not_found" });
    // Its newest order is the linked one, never the buyer's newer second order.
    const newest = await handleReportGet(reportGet(FRIEND), s.readDeps);
    assert.equal(((await newest.json()) as { orderId: string }).orderId, s.order.id);
    // Starting an attempt on the second order is refused too.
    const claim = await s.reports.claim({ browserTokenHash: hashBrowserToken(FRIEND), livemode: false }, s.second.id, 360);
    assert.equal(claim.outcome, "refused");
    // The buyer keeps both.
    assert.equal((await handleReportGet(reportGet(BUYER, s.second.id), s.readDeps)).status, 200);
  });

  it("a key for one order never opens another, even from the same buyer", async () => {
    const s = setup();
    const res = await handleLinkClaim(claimRequest({ order: s.second.id, key: linkKey(SECRET, s.order.id, false) }), s.claimDeps);
    assert.deepEqual([res.status, await res.json()], [404, { state: "invalid" }]);
    assert.equal(s.reports.linked.size, 0);
  });

  it("wrong or forged key: refused the same way, and nothing is added", async () => {
    const s = setup();
    const right = linkKey(SECRET, s.order.id, false);
    const forged = [
      "A".repeat(43),
      right.slice(0, 42) + (right[42] === "A" ? "B" : "A"),
      linkKey("another-secret-that-is-long-enough-000", s.order.id, false),
      linkKey(SECRET, s.order.id, true),
    ];
    for (const key of forged) {
      const res = await handleLinkClaim(claimRequest({ order: s.order.id, key }), s.claimDeps);
      assert.deepEqual([res.status, await res.json()], [404, { state: "invalid" }], key);
      assert.equal(res.headers.get("set-cookie"), null);
    }
    assert.equal(s.reports.linked.size, 0);
    assert.equal((await handleReportGet(reportGet(FRIEND, s.order.id), s.readDeps)).status, 404);
  });

  it("malformed: refused the same way", async () => {
    const s = setup();
    const key = linkKey(SECRET, s.order.id, false);
    for (const body of [
      "not json",
      {},
      { order: s.order.id },
      { key },
      { order: "not-a-uuid", key },
      { order: s.order.id, key: key.slice(1) },
      { order: s.order.id, key: `${key}=` },
      { order: s.order.id, key, extra: 1 },
      { order: 1, key },
    ]) {
      const res = await handleLinkClaim(claimRequest(body), s.claimDeps);
      assert.deepEqual([res.status, await res.json()], [404, { state: "invalid" }], JSON.stringify(body));
    }
    // From another site: refused before anything else is read.
    const cross = await handleLinkClaim(claimRequest({ order: s.order.id, key }, FRIEND, { origin: "https://evil.example" }), s.claimDeps);
    assert.equal(cross.status, 404);
    assert.equal(s.reports.linked.size, 0);
  });

  it("unknown order, or one that is not paid: refused the same way", async () => {
    const s = setup();
    const unpaid = s.reports.add({ browserTokenHash: hashBrowserToken(BUYER), paymentStatus: "awaiting_payment" });
    for (const id of [UNKNOWN, unpaid.id]) {
      const res = await handleLinkClaim(claimRequest({ order: id, key: linkKey(SECRET, id, false) }), s.claimDeps);
      assert.deepEqual([res.status, await res.json()], [404, { state: "invalid" }], id);
    }
    assert.equal(s.reports.linked.size, 0);
  });

  it("changing the secret invalidates every link issued with the old one", async () => {
    const before = setup();
    const oldKey = linkKey(SECRET, before.order.id, false);
    const rotated = { ...before.claimDeps, linkSecret: "r".repeat(48) };
    const res = await handleLinkClaim(claimRequest({ order: before.order.id, key: oldKey }), rotated);
    assert.deepEqual([res.status, await res.json()], [404, { state: "invalid" }]);
    const fresh = linkKey("r".repeat(48), before.order.id, false);
    assert.equal((await handleLinkClaim(claimRequest({ order: before.order.id, key: fresh }), rotated)).status, 200);
  });

  it("with no secret set, no link is accepted", async () => {
    const s = setup({ secret: null });
    const res = await handleLinkClaim(claimRequest({ order: s.order.id, key: linkKey(SECRET, s.order.id, false) }), s.claimDeps);
    assert.deepEqual([res.status, await res.json()], [404, { state: "invalid" }]);
  });

  it("is rate limited before any key is checked", async () => {
    const s = setup({ limited: true });
    const res = await handleLinkClaim(claimRequest({ order: s.order.id, key: linkKey(SECRET, s.order.id, false) }), s.claimDeps);
    assert.deepEqual([res.status, await res.json()], [429, { state: "rate_limited" }]);
    assert.equal(s.limitCalls.length, 1);
    assert.equal(s.reports.linked.size, 0);
    // Malformed requests count too.
    await handleLinkClaim(claimRequest("junk"), s.claimDeps);
    assert.equal(s.limitCalls.length, 2);
  });

  it("the route uses its own rate-limit scope, the delivery config and the env secret", () => {
    const route = read("../app/api/blueprint/claim/route.ts");
    assert.match(route, /scope: "claim"/);
    assert.match(route, /perMinute: 5,/);
    assert.match(route, /loadLinkSecret\(process\.env\)/);
    assert.match(route, /export const dynamic = "force-dynamic"/);
  });
});

describe("the report API gives the link to the order's owner only", () => {
  it("includes the saved link for a paid order when the secret is set", async () => {
    const s = setup();
    const body = (await (await handleReportGet(reportGet(BUYER, s.order.id), s.readDeps)).json()) as { savedLink?: string };
    assert.equal(body.savedLink, savedLinkUrl(SITE, s.order.id, linkKey(SECRET, s.order.id, false)));
    assert.equal(interpretDelivery(body).savedLink, body.savedLink);
  });

  it("leaves it out without a secret, and for orders that are not paid", async () => {
    const off = setup({ secret: null });
    const body = (await (await handleReportGet(reportGet(BUYER, off.order.id), off.readDeps)).json()) as Record<string, unknown>;
    assert.equal("savedLink" in body, false);
    assert.equal(interpretDelivery(body).savedLink, undefined);

    const s = setup();
    const unpaid = s.reports.add({ browserTokenHash: hashBrowserToken(BUYER), paymentStatus: "awaiting_payment" });
    const pending = (await (await handleReportGet(reportGet(BUYER, unpaid.id), s.readDeps)).json()) as Record<string, unknown>;
    assert.equal(pending.state, "confirming");
    assert.equal("savedLink" in pending, false);
  });

  it("the client accepts only a link to this site's open page", () => {
    for (const savedLink of ["javascript:alert(1)", "https://evil.example/phish", `${SITE}/athlete-review/open`, 42]) {
      assert.equal(interpretDelivery({ state: "ready", orderId: UNKNOWN, savedLink }).savedLink, undefined, String(savedLink));
    }
  });
});

describe("the open page and the saved link box", () => {
  it("claims with a POST body, never in the URL", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const outcome = await claimSavedLink(
      { order: UNKNOWN, key: "k".repeat(43) },
      {
        fetchImpl: async (url, init) => {
          seen.push({ url, init });
          return new Response(JSON.stringify({ state: "opened", orderId: UNKNOWN }), { status: 200 });
        },
      },
    );
    assert.deepEqual(outcome, { kind: "opened", orderId: UNKNOWN });
    assert.equal(seen[0].url, CLAIM_ENDPOINT);
    assert.equal(seen[0].init.method, "POST");
    assert.deepEqual(JSON.parse(String(seen[0].init.body)), { order: UNKNOWN, key: "k".repeat(43) });
  });

  it("treats a malformed fragment as not a link", () => {
    for (const hash of ["", "#", "#order=x&key=y", `#order=${UNKNOWN}`, `#key=${"k".repeat(43)}`, `#order=${UNKNOWN}&key=${"k".repeat(42)}`]) {
      assert.equal(parseSavedLink(hash), null, hash);
    }
  });

  it("the open page removes the key from the address bar and shows one generic message", () => {
    const page = read("../app/athlete-review/open/OpenSavedLink.tsx");
    assert.match(page, /history\.replaceState\(window\.history\.state, "", window\.location\.pathname\)/);
    assert.match(page, /This link isn’t valid/);
    assert.match(read("../app/athlete-review/open/page.tsx"), /robots: \{ index: false, follow: false \}/);
  });

  it("the box shows the link, a copy button and the warning, and no lime", () => {
    const html = renderToStaticMarkup(createElement(SavedLinkBox, { link: `${SITE}${OPEN_PATH}#order=${UNKNOWN}&key=${"k".repeat(43)}` }));
    assert.match(html, /Save your Blueprint link/);
    assert.match(html, /Copy link/);
    assert.ok(html.includes(SAVED_LINK_WARNING));
    assert.equal(SAVED_LINK_WARNING, "Anyone with this link can open your Blueprint. Keep it private.");
    assert.doesNotMatch(html, /DFFF00|bg-accent/);
  });

  it("the access note mentions the saved link only when there is one", () => {
    assert.match(accessNote(true), /saved Blueprint link/);
    assert.match(accessNote(false), /opens only in this browser/);
    assert.match(deliveryNotice({ state: "not_found", orderId: null, retryAfterSeconds: null, result: null }).message, /saved Blueprint link/);
  });

  it("the privacy policy's cookie section mentions the saved link", () => {
    assert.match(read("../app/privacy/page.tsx"), /save a Blueprint link/);
  });
});

describe("the migration", () => {
  const sql = read("../migrations/20261211_01_blueprint_order_links.sql");

  it("says where it is applied, with its rollback at the top", () => {
    assert.match(sql.slice(0, 500), /Applied to staging \(rnifjhxnxopyrueakxpz\)/);
    assert.match(sql.slice(0, 500), /Applied to production\n-- on 2026-12-19 \(step 5 of docs\/launch-runbook\.md/);
    assert.doesNotMatch(sql.slice(0, 500), /NOT yet applied/);
    assert.doesNotMatch(sql, /NOT APPLIED ANYWHERE/);
    assert.ok(sql.indexOf("ROLLBACK") < sql.indexOf("\nBEGIN;"));
    assert.match(sql, /--   DROP TABLE public\.blueprint_order_browsers;/);
  });

  it("changes only the ownership matches of the view and the claim", () => {
    const original = read("../migrations/20261125_01_blueprint_reports.sql");
    const body = (name: string, text: string, marker: string) => {
      const i = text.indexOf(`${marker} public.${name}(`, text.indexOf("\nBEGIN;"));
      return text.slice(i, text.indexOf("$$;\n", text.indexOf("AS $$", i)));
    };
    for (const name of ["blueprint_report_view", "blueprint_claim_report"]) {
      const before = body(name, original, "CREATE FUNCTION").replace("CREATE FUNCTION", "");
      const after = body(name, sql, "CREATE OR REPLACE FUNCTION").replace("CREATE OR REPLACE FUNCTION", "");
      const removed = before.split("\n").filter((l) => !after.split("\n").includes(l));
      assert.ok(removed.length > 0 && removed.length <= 2, `${name}: ${removed.join(" | ")}`);
      for (const line of removed) assert.match(line, /browser_token_hash = p_browser_token_hash/, line);
    }
  });

  it("grants the new function to service_role only, and no role any table access", () => {
    assert.match(sql, /REVOKE ALL ON TABLE public\.blueprint_order_browsers FROM PUBLIC, anon, authenticated, service_role;/);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.blueprint_add_order_browser\(uuid, text, boolean\) TO service_role;/);
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  });
});
