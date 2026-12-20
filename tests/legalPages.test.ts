// The legal pages (/privacy, /terms, /refunds), the one contact email and
// effective date, the footer links, and the order cookie's lifetime.

import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import ContactPage from "../app/contact/page";
import PrivacyPage from "../app/privacy/page";
import RefundsPage from "../app/refunds/page";
import TermsPage from "../app/terms/page";
import Footer from "../components/Footer";
import {
  BROWSER_COOKIE_MAX_AGE_SECONDS,
  SECURE_COOKIE_NAME,
  browserCookieHeader,
} from "../lib/server/payments/browserSession";
import { CONTACT_EMAIL, EMAIL_SENDER, LEGAL_EFFECTIVE_DATE, ORDER_COOKIE_DAYS } from "../lib/site";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

const PAGES = { privacy: PrivacyPage, terms: TermsPage, refunds: RefundsPage } as const;

describe("the legal pages", () => {
  for (const [name, Page] of Object.entries(PAGES)) {
    it(`/${name}: the contact email and effective date from one place, and no draft markers`, () => {
      const html = renderToStaticMarkup(createElement(Page));
      assert.ok(html.includes(`href="mailto:${CONTACT_EMAIL}"`), "mailto link");
      assert.ok(text(html).includes(`Effective date: ${LEGAL_EFFECTIVE_DATE}`));
      assert.doesNotMatch(html, /\[VERIFY|VERIFY\]|\{CONTACT_EMAIL\}|\{EFFECTIVE_DATE\}|TODO/);
    });
  }

  it("the privacy policy states what the code does", () => {
    const page = text(renderToStaticMarkup(createElement(PrivacyPage)));
    for (const claim of [
      "An optional display name, saved with your result. It appears on the leaderboard only if you choose to publish your result.",
      "We store only a scrambled (hashed) version of that code, never the code itself.",
      "Your order records don’t include your name or card details.",
      "Resend: sending our emails (USA)",
      "The box is never ticked for you.",
      "whether or not we have anything for the address you enter",
      "deleted automatically 24 months after the last email we sent you, or as soon as you ask",
      "Nothing you type into an email box is sent to PostHog.",
      "one click, no login",
      "We never send your name, email, payment details, your scores or percentiles, or whether you reported an injury.",
      "how many days you can train",
      "When it applies, we also say that your time or recovery is limited, that your runs start as run/walk, or that you’ve been training without a consistent plan.",
      "Supabase: database (servers in Canada)",
      "PostHog: analytics (USA)",
      "Your sex (male or female), bodyweight, lifts (bench, squat, deadlift)",
      "session recording is off",
      "our analytics settings discard it: IP addresses are not stored by our analytics",
      "These counts are deleted automatically after 30 days.",
      "Request counts by IP address are deleted automatically after 30 days.",
      "deleted automatically, usually within two days",
      `lasts ${ORDER_COOKIE_DAYS} days`,
    ]) {
      assert.ok(page.includes(claim), claim);
    }
    assert.doesNotMatch(page, /age range and sex|Three short paragraphs|Leaderboard data currently includes simulated|keeps it with the events|we send only “yes”|any notes you type|until we clear them/i);
  });

  it("the terms describe the reference dataset, not the leaderboard, as a model built from public data", () => {
    const page = text(renderToStaticMarkup(createElement(TermsPage)));
    assert.ok(page.includes("That dataset is a model built from public powerlifting results, published strength studies and 5K race results"));
    assert.ok(page.includes(`a cookie that lasts ${ORDER_COOKIE_DAYS} days and is renewed each time you open your Blueprint`));
    assert.match(renderToStaticMarkup(createElement(TermsPage)), /href="\/refunds"/);
  });

  it("the refund policy offers 14 days and the full price", () => {
    const page = text(renderToStaticMarkup(createElement(RefundsPage)));
    assert.ok(page.includes("within 14 days of buying it"));
    assert.ok(page.includes("We’ll refund the full US$5.00"));
  });

  it("the effective date is one constant, marked for the merge", () => {
    assert.match(read("../lib/site.ts"), /TODO\(legal-effective-date\)/);
    assert.equal(CONTACT_EMAIL, "ryan@strendex.fit");
    assert.equal(EMAIL_SENDER, "results@strendex.fit");
  });

  it("no other email address appears anywhere in the site's code, and none on strendex.com", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name)) files.push(path);
      }
    };
    for (const dir of ["app", "components", "lib"]) walk(new URL(`../${dir}`, import.meta.url).pathname);
    for (const file of files) {
      const emails = (readFileSync(file, "utf8").match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/g) ?? []).filter((e) => !/^@/.test(e));
      const others = emails.filter((e) => e !== CONTACT_EMAIL && e !== EMAIL_SENDER);
      assert.deepEqual(others, [], file);
      if (!file.endsWith(join("lib", "site.ts"))) {
        assert.ok(!emails.includes(CONTACT_EMAIL), `${file}: use CONTACT_EMAIL`);
        assert.ok(!emails.includes(EMAIL_SENDER), `${file}: use EMAIL_SENDER`);
      }
      assert.doesNotMatch(readFileSync(file, "utf8"), /strendex\.com/, `${file}: strendex.com`);
    }
    const contact = renderToStaticMarkup(createElement(ContactPage));
    assert.ok(contact.includes(`mailto:${CONTACT_EMAIL}?subject=`) && contact.includes(`>${CONTACT_EMAIL}<`));
  });
});

describe("the footer", () => {
  it("links Privacy, Terms and Refunds, in that order", () => {
    const html = renderToStaticMarkup(createElement(Footer));
    const at = ["/privacy", "/terms", "/refunds"].map((href) => html.indexOf(`href="${href}"`));
    assert.ok(at.every((i) => i > 0));
    assert.ok(at[0] < at[1] && at[1] < at[2]);
    assert.match(html, /href="\/refunds">Refunds</);
  });
});

describe("the order cookie", () => {
  it("lasts 400 days, the browser maximum, so access outlasts the eight-week plan", () => {
    assert.equal(ORDER_COOKIE_DAYS, 400);
    assert.equal(BROWSER_COOKIE_MAX_AGE_SECONDS, 400 * 24 * 60 * 60);
    assert.ok(BROWSER_COOKIE_MAX_AGE_SECONDS > 8 * 7 * 24 * 60 * 60);
  });

  it("keeps every security flag", () => {
    const token = "a".repeat(43);
    const header = browserCookieHeader(token, "https://www.strendex.fit");
    assert.equal(header, `${SECURE_COOKIE_NAME}=${token}; Path=/; Max-Age=34560000; HttpOnly; SameSite=Lax; Secure`);
    assert.doesNotMatch(header, /Domain=/i);
  });
});
