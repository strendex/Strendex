# Commercial Group 3 — payment and paid Blueprint delivery

**Status:** payments have been tested end to end once in the Stripe sandbox against staging. The payments migration is applied to staging only. The delivery code and `20261125_01_blueprint_reports.sql` are local: not applied, not deployed, and no real report has been generated.

This foundation lets the server freeze a validated questionnaire, open a US$5.00 one-time, tax-inclusive Stripe Managed Payments Checkout Session bound to the buyer's browser, and record verified payments, refunds and disputes. Each paid order gets a separate eligibility record, which `/api/blueprint/report` requires before it generates or shows a report.

## Stripe Managed Payments

Stripe, appearing to buyers as Link, is the merchant of record: it calculates, collects and remits sales tax, VAT and GST, sends receipts, and handles disputes and transaction support. Buyers' statements read `LINK.COM* …`.

| Setting | Value | Why |
|---|---|---|
| `managed_payments` | `{ enabled: true }` | Turns Managed Payments on for the session. Requires API version `2025-03-31.basil` or later; `stripe@23.1.0` pins `2026-10-28.endive`. |
| `price_data.tax_behavior` | `inclusive` | Tax comes out of the US$5.00, so the buyer pays US$5.00 and the session and line-item totals stay `500` `usd`. The webhook and database checks depend on this. |
| `product_data.tax_code` | `txcd_10701411` | Electronically Delivered Information Services, Personal Use. On Stripe's list of codes eligible for Managed Payments. Products are inline, so nothing is created in the Stripe Dashboard. |
| `adaptive_pricing` | not sent | Managed Payments refuses it: Adaptive Pricing is always on. The buyer may pay in local currency, at a 2–4% conversion fee they pay. The session and PaymentIntent still report the integration amount and currency, `500` `usd`, with the local amount in `presentment_details`. |
| payment method parameters | not sent | Stripe chooses the methods. Cards, Apple Pay, Google Pay and Link can't be turned off. |

**Payment methods.** Until Stripe Support switches the account to its "No local payment methods" configuration, Stripe's default Managed Payments configuration offers local methods, such as Cash App Pay, Pix, UPI, Bancontact, and Korean cards and wallets, to eligible buyers. Klarna and Afterpay are off by default. Request the change before launch. If a delayed method is used anyway, its completed-but-unpaid session goes to `needs_review` and is never marked paid, because `async_payment_succeeded` isn't handled.

**Refunds and disputes.** Stripe can refund a buyer within 60 days, including when you don't answer a Link support escalation within 48 hours, and it handles disputes itself, possibly by accepting them. Both still arrive as `charge.refunded`, `refund.*` and `charge.dispute.*` events and are handled as below. A refund returns the tax the buyer paid; in some jurisdictions Stripe still deducts that tax from your balance.

**Not in this slice:** email and email-based recovery.

## Routes

| Route | Behaviour |
|---|---|
| `POST /api/blueprint/checkout` | Takes `{ idempotency_key, benchmark, answers, new_purchase? }` and returns `{ "checkoutUrl": "..." }`. Validates the questionnaire with the Group 1 and 2 rules, freezes it, and binds the order to the browser's cookie. The server sets the product and price. Requires `Content-Type: application/json` exactly, and refuses a foreign `Origin`. Refuses, before any order exists, a questionnaire whose dataset or score version can't be generated. Returns 503 unless checkout, the webhook and generation are all configured. |
| `GET /api/blueprint/report?order=` | This browser's order: its state, and the finished report if it is entitled to one. Without `order`, its newest paid order. Starts nothing. Needs no switch, Stripe key or OpenAI key. |
| `POST /api/blueprint/report` | Takes `{ order }` and nothing else. Starts one attempt for a paid, eligible order and answers 202. |
| `POST /api/athlete-review` | Retired: always 410. |
| `GET /api/cron/blueprint-cleanup` | Daily, from `vercel.json`. Requires `Authorization: Bearer $CRON_SECRET`. Reconciles expired sessions with Stripe, which also recovers a payment whose webhook never arrived, then deletes abandoned snapshots. Returns 500 if any order could not be reconciled. |
| `POST /api/stripe/webhook` | Verifies the signature against the raw body, then reads the current Checkout Session or PaymentIntent from Stripe before recording anything. Returns 5xx so Stripe retries on a Stripe or database failure, or when an order this environment created is missing. |

## Paywall

- **Offering payment:** `GET /api/blueprint/checkout` returns only `{ "available": boolean }`, read from configuration. It is true when checkout, the webhook and generation are all configured. The paywall's button is disabled otherwise, and `POST` returns 503 under the same rule.
- **Attempt key:** one per questionnaire per tab, reused across clicks, refreshes and cancelled checkouts. It is replaced after `CHECKOUT_UNAVAILABLE` (502), `IDEMPOTENCY_CONFLICT` or `INVALID_IDEMPOTENCY_KEY`, where its order cannot have been paid. It is kept after `CHECKOUT_CLOSING` and `ORDER_NOT_OPEN`: after 65 minutes a new key can open a second payable checkout while the first payment's confirmation is late. The page never retries by itself. After `ORDER_NOT_OPEN` it warns anyone who already paid and offers "Start a new checkout". `new_purchase` is never sent.
- **Redirect:** only to `https://checkout.stripe.com`. Any other host is refused and reported as `athlete_review_checkout_blocked`, with the hostname only. A custom Checkout domain must be added to `TRUSTED_CHECKOUT_HOSTS`.
- **Return URLs:** `?checkout=cancelled` reopens the paywall. The success URL is `?order=<id>`, which opens that order's delivery screen. `?checkout=success` (older checkouts) and `?view=blueprint` open this browser's newest paid order. A URL grants nothing.

## Environment

The Supabase project decides the Stripe mode, and `VERCEL_ENV` and the key prefix must agree with it:

| `NEXT_PUBLIC_SUPABASE_URL` project | Stripe keys | Also required |
|---|---|---|
| `rgnwrlivldzqeaxhhvet` (production) | `sk_live_` or `rk_live_` | `VERCEL_ENV=production` and `BLUEPRINT_SITE_ORIGIN=https://www.strendex.fit` |
| `rnifjhxnxopyrueakxpz` (staging) | `sk_test_` or `rk_test_` | none |
| anything else | payments are off | |

| Variable | Purpose |
|---|---|
| `BLUEPRINT_CHECKOUT_ENABLED` | Must be exactly `true`, or checkout returns 503. |
| `STRIPE_SECRET_KEY` | Needed by both routes. Prefer a restricted key with Checkout Sessions write, PaymentIntents read and Charges read. |
| `STRIPE_WEBHOOK_SECRET` | The `whsec_` signing secret for this endpoint. Checkout returns 503 without it. |
| `BLUEPRINT_SITE_ORIGIN` | Origin for the return URLs, the `Origin` check and the cookie's security attributes. |
| `BLUEPRINT_GENERATION_ENABLED` | Must be exactly `true`, or no attempt starts and checkout is closed. Finished reports stay readable. |
| `BLUEPRINT_OPENAI_API_KEY` | Needed to start attempts. Never needed to read a report. Never set `OPENAI_API_KEY` here: older branches contain unpaid endpoints that read it, and every new Preview build would receive it. |
| `ATHLETE_REVIEW_DAILY_CAP` | AI attempts per UTC day across all customers. No default: missing, `0` or invalid means no attempts. Staging: `10`. |
| `OPENAI_REVIEW_MODEL` | Optional model override. |
| `CRON_SECRET` | At least 32 characters, letters and digits. Vercel sends it to the cleanup job. |

## Stripe event destination

- **Payload:** snapshot, at API version `2026-10-28.endive`, the version pinned by `stripe@23.1.0`. The snapshot only triggers a fresh read, so stale fields are never used.
- **Checkout events:** `checkout.session.completed` and `checkout.session.expired`.
- **Refund events:** `charge.refunded`, `refund.created`, `refund.updated` and `refund.failed`.
- **Dispute events:** `charge.dispute.created`, `.updated`, `.closed`, `.funds_withdrawn` and `.funds_reinstated`.
- **Preview deployments:** Vercel Authentication blocks Stripe's delivery, so test locally with `stripe listen` or set up a protection bypass deliberately.

## Browser binding

- **The token:** the server issues a random 256-bit token in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie named `__Host-strendex_bp`, which keeps it host-only. It lasts 400 days (the browser maximum) and is renewed on each checkout request and each time the buyer opens their Blueprint. On `http://localhost` only, the cookie is `strendex_bp_local` without `Secure`.
- **Stored data:** only the token's SHA-256 is stored, on the order.
- **Scoping:** idempotency keys, the one-open-order rule and the already-purchased check all belong to that hash. An order ID, Checkout Session ID, success URL or copied idempotency key never reaches another browser's order.
- **Forged or missing cookies:** a forged or malformed cookie is treated as a new browser.
- **Lost cookie:** the original order isn't shown in any other browser. Recovery is by a one-time email link, which is a later slice.

## One payable checkout per questionnaire

- **Fingerprint:** the validated questionnaire is fingerprinted with an HMAC keyed by the raw browser token, so the stored fingerprint can't be reversed or matched across browsers.
- **Same browser:** another tab, a double click, a timeout retry or concurrent requests all return the same open order and the same Stripe session. A partial unique index enforces it.
- **Session lifetime:** sessions expire 60 minutes after their order. After 65 minutes an open order can't be paid, and a new one may replace it. A late payment for the old order is still recorded.
- **Stripe failures:** an order whose checkout URL was never stored was never shown, so after a Stripe failure it's set aside and the retry gets a fresh order and Stripe idempotency key.
- **Requests racing a failure:** a set-aside order can never get a Checkout Session afterwards, enforced by trigger on the session ID, URL and expiry. A request still waiting on Stripe when its order was set aside gets `ORDER_NOT_OPEN`, never a URL. The server shows only a URL stored on an order that is still open.
- **Retrying:** after `CHECKOUT_UNAVAILABLE` (502), the next try uses a new idempotency key, which returns the open order if there is one. The old key stays tied to its set-aside order. After `ORDER_NOT_OPEN` (409), a new key is used only if the customer asks for a new checkout, because the old order may have been paid.
- **Repeat purchases:** buying the same questionnaire again needs `new_purchase: true`, so the page can ask first.
- **Not covered:** separate devices and browsers can still each buy, intentionally or not.

## Questionnaire snapshot

- **Contents:** `{ benchmark, answers }` exactly as `validateBenchmark` and `validateAnswers` return them, in schema version 1. No name, email or IP. The optional free-text answers are kept because the report needs them. They are length-limited, cleaned, and never sent to Stripe or written to URLs or logs.
- **Immutability:** a trigger refuses any update, even by the owner.
- **Retention:** a snapshot is deleted only when its order is `expired`, at least 24 hours old, and has no payment, PaymentIntent, refund or dispute, again enforced by trigger. Order and ledger rows are never deleted, and `snapshot_deleted_at` records the deletion.
- **Orders that never stored a checkout URL:** never shown, so expired after 2 hours, by which time any session Stripe made for them has expired. Their snapshot then goes at the first daily run 24 hours after the order was created.
- **Kept:** snapshots of paid, refunded, disputed and `needs_review` orders, and of open orders until Stripe confirms the session expired. The daily job asks Stripe about those first.

## Report delivery

Migration `20261125_01_blueprint_reports.sql` adds one table and five functions, and changes nothing that exists.

- **Ownership:** every read and start matches the cookie's hash, the order, its payment and its eligibility in one database function. Another browser's order and an unknown order look the same. The order ID is not a credential.
- **Input:** the order's own snapshot, revalidated and required to come out identical. The browser sends no answers.
- **One attempt at a time:** a claim locks the order, counts the attempt, and holds a 6-minute lease with a fencing token. Two counted attempts per order. An attempt is given back only when nothing can have been billed, such as a refused request or the daily cap.
- **No automatic retries:** one model call per claim. The page starts the first attempt by itself, and a person taps for the next.
- **Storage:** the finished report is stored once and can't be changed or deleted, enforced by trigger. A retention policy will need its own migration.

| Entitlement | New attempt | Finished report |
|---|---|---|
| `eligible` | Yes | Shown |
| `suspended` by a partial refund | No | Shown |
| `suspended` for anything else | No | Withheld |
| `revoked` (full refund, or any dispute) | No | Withheld |

A report finished after its order was refunded is stored but not shown.

### Execution limit

Vercel ends every function at 300 s, the Hobby maximum, and Next's `after()` runs inside that. It is not a durable queue: the platform can stop it and nothing resumes it. Work is budgeted to end by 285 s, and the lease outlives the function. An interrupted order therefore leaves `generating` within 6 minutes by itself, and the customer can tap to try again.

### Score versions

A paid order keeps its score version. `SOLD_SCORE_VERSIONS` lists every version sold; checkout refuses any other, and a test fails if `SCORE_VERSION` changes before older sold versions can still be generated. At run time an unsupported version logs an error, uses no attempt, and recovers once the code supports it.

### Looking after paid orders

Run these from the Supabase SQL editor.

```sql
-- Paid and eligible, but without a finished report
SELECT o.id, o.paid_at, r.status, r.attempts, r.attempts_allowed, r.last_failure_code, r.lease_expires_at,
       s.snapshot #>> '{benchmark,scoreVersion}' AS score_version
FROM public.blueprint_orders o
JOIN public.blueprint_entitlements e ON e.order_id = o.id AND e.state = 'eligible'
JOIN public.blueprint_order_snapshots s ON s.order_id = o.id
LEFT JOIN public.blueprint_reports r ON r.order_id = o.id
WHERE o.payment_status = 'paid' AND r.status IS DISTINCT FROM 'complete'
ORDER BY o.paid_at;

-- Allow one more attempt, with a note of at least 10 characters
SELECT public.blueprint_release_report('<order id>', 'Checked: ...');
```

## How orders are matched

- **Checkout session metadata:** carries `order_id`, `product` and `supabase_ref`. The same metadata goes on the PaymentIntent, and Stripe copies it to the Charge.
- **Refunds and disputes:** read through the PaymentIntent.
- **Other environments:** another environment's ref means the event belongs to it, and gets a 200 with no change.
- **Missing orders:** if the ref is ours but the order is missing, the webhook returns 5xx and logs an error.

## Payment and eligibility

| Payment record | Meaning |
|---|---|
| `awaiting_payment` | Checkout created and not finished. |
| `paid` | Stripe reports the session complete and paid, with one item totalling $5.00 USD, tax included. Refunds and disputes are recorded beside it, not instead of it. |
| `expired` | The session expired unpaid. |
| `needs_review` | Anything inconsistent, such as a wrong amount or mode, or a payment after expiry. A person resolves it. |

| Eligibility (paid orders only) | Set when |
|---|---|
| `eligible` | Paid, with no refund, dispute or anomaly. |
| `suspended` | A partial refund, or an anomaly after payment. Reported as `review_required`. |
| `revoked` | A full refund, or any dispute, ever. |

Automatic changes only move from `eligible` towards `revoked`, never back. Refund and dispute amounts are recorded monotonically, so a failed refund or a won dispute changes nothing. A refund or dispute that arrives before the payment still applies once the payment is recorded. Database triggers refuse any loosening, even by the table owner, unless `blueprint_resolve_entitlement` is running.

## Manual review

Run these from the Supabase SQL editor; no API role can call the resolution function.

```sql
-- What needs a person
SELECT o.id, o.payment_status, o.review_reason, e.state, e.reason
FROM public.blueprint_orders o
LEFT JOIN public.blueprint_entitlements e ON e.order_id = o.id
WHERE o.payment_status = 'needs_review' OR e.state = 'suspended';

-- Resolve one (eligible, suspended or revoked), with a note of at least 10 characters
SELECT public.blueprint_resolve_entitlement('<order id>', 'eligible', 'Checked in Stripe: ...');
```

Making an order eligible requires a recorded payment that matches the order's price, session and PaymentIntent.

## Security boundaries

- **What `service_role` can't do:** write payment, refund, dispute or eligibility columns, write the event ledger, delete anything, or call manual resolution.
- **What it can do:** call `blueprint_apply_stripe_fact`. So the service key must stay server-only, because whoever holds it can assert a fact. The function still enforces the fixed price and one-way eligibility.
- **Price:** fixed in the database at `500` and `usd`, tax included. Managed Payments' Adaptive Pricing and tax change what the buyer sees, not those totals. A session that totals anything else, such as tax added on top, goes to review.
- **Stored data:** no customer details are stored, and logs contain no keys or Stripe or order identifiers.

## Testing

```zsh
node --import tsx --test tests/blueprintPayments.test.ts   # no network, fake Stripe and database
tests/sql/run-disposable.sh                                # throwaway local Postgres; never Supabase
```

`run-disposable.sh` creates a local Postgres on `127.0.0.1` with Supabase-like roles and default grants, then applies the migration as a non-superuser. It runs the transition and permission tests, plus concurrent and out-of-order deliveries, and deletes the server afterwards. It then does the same for the reports migration, including concurrent claims.

## Before this can go live

1. Enable Managed Payments in the Stripe sandbox, ask Stripe Support for the "No local payment methods" configuration, and set the support email in business details. Then run an end-to-end sandbox test against staging, which already has the migration:
   - Stripe accepts the session parameters.
   - Taxed US and EU billing addresses each pay US$5.00, with session and line-item totals of `500` `usd`.
   - A local-currency payment (a `+location_XX` test email) still reports `500` `usd` on the session, PaymentIntent and Charge.
   - Only cards, Apple Pay, Google Pay and Link are offered once Support has changed the configuration.
   - A refund, a partial refund and a dispute behave as above.
2. Apply `20261125_01_blueprint_reports.sql` to staging, then generate one real report for a paid sandbox order, including closing the tab while it runs. Add the OpenAI key as `BLUEPRINT_OPENAI_API_KEY` only.
3. Add the email recovery link. Check whether Vercel's terms allow selling on the Hobby plan this project is on. Decide how long paid snapshots are kept, and update the privacy policy and terms, including stored questionnaires and reports, OpenAI, and that Link (Stripe) is the merchant of record and collects the buyer's name, email and billing address.
