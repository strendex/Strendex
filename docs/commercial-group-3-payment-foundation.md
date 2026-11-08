# Commercial Group 3 — Stripe payment foundation

**Status: local only.** Nothing is deployed, and the migration is applied nowhere.

This foundation lets the server freeze a validated questionnaire, open a $5.00 USD one-time, card-only Checkout Session bound to the buyer's browser, and record verified payments, refunds and disputes. Each paid order gets a separate eligibility record. Nothing reads that eligibility yet.

**Not in this slice:** the checkout button, a page that shows an order to its browser, report generation, email and email-based recovery.

## Routes

| Route | Behaviour |
|---|---|
| `POST /api/blueprint/checkout` | Takes `{ idempotency_key, benchmark, answers, new_purchase? }` and returns `{ "checkoutUrl": "..." }`. Validates the questionnaire with the Group 1 and 2 rules, freezes it, and binds the order to the browser's cookie. The server sets the product and price. Requires `Content-Type: application/json` exactly, and refuses a foreign `Origin`. Returns 503 unless enabled and correctly configured. |
| `GET /api/cron/blueprint-cleanup` | Daily, from `vercel.json`. Requires `Authorization: Bearer $CRON_SECRET`. Reconciles expired sessions with Stripe, which also recovers a payment whose webhook never arrived, then deletes abandoned snapshots. Returns 500 if any order could not be reconciled. |
| `POST /api/stripe/webhook` | Verifies the signature against the raw body, then reads the current Checkout Session or PaymentIntent from Stripe before recording anything. Returns 5xx so Stripe retries on a Stripe or database failure, or when an order this environment created is missing. |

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
| `STRIPE_WEBHOOK_SECRET` | The `whsec_` signing secret for this endpoint. |
| `BLUEPRINT_SITE_ORIGIN` | Origin for the return URLs, the `Origin` check and the cookie's security attributes. |
| `CRON_SECRET` | At least 32 characters, letters and digits. Vercel sends it to the cleanup job. |

## Stripe event destination

- **Payload:** snapshot, at API version `2026-10-28.endive`, the version pinned by `stripe@23.1.0`. The snapshot only triggers a fresh read, so stale fields are never used.
- **Checkout events:** `checkout.session.completed` and `checkout.session.expired`.
- **Refund events:** `charge.refunded`, `refund.created`, `refund.updated` and `refund.failed`.
- **Dispute events:** `charge.dispute.created`, `.updated`, `.closed`, `.funds_withdrawn` and `.funds_reinstated`.
- **Preview deployments:** Vercel Authentication blocks Stripe's delivery, so test locally with `stripe listen` or set up a protection bypass deliberately.

## Browser binding

- **The token:** the server issues a random 256-bit token in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie named `__Host-strendex_bp`, which keeps it host-only. It lasts 30 days and is renewed on each checkout request. On `http://localhost` only, the cookie is `strendex_bp_local` without `Secure`.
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
- **Retrying:** after `CHECKOUT_UNAVAILABLE` (502) or `ORDER_NOT_OPEN` (409), the page retries with a new idempotency key, which returns the open order if there is one. The old key stays tied to its set-aside order.
- **Repeat purchases:** buying the same questionnaire again needs `new_purchase: true`, so the page can ask first.
- **Not covered:** separate devices and browsers can still each buy, intentionally or not.

## Questionnaire snapshot

- **Contents:** `{ benchmark, answers }` exactly as `validateBenchmark` and `validateAnswers` return them, in schema version 1. No name, email or IP. The optional free-text answers are kept because the report needs them. They are length-limited, cleaned, and never sent to Stripe or written to URLs or logs.
- **Immutability:** a trigger refuses any update, even by the owner.
- **Retention:** a snapshot is deleted only when its order is `expired`, at least 24 hours old, and has no payment, PaymentIntent, refund or dispute, again enforced by trigger. Order and ledger rows are never deleted, and `snapshot_deleted_at` records the deletion.
- **Orders that never stored a checkout URL:** never shown, so expired after 2 hours, by which time any session Stripe made for them has expired. Their snapshot then goes at the first daily run 24 hours after the order was created.
- **Kept:** snapshots of paid, refunded, disputed and `needs_review` orders, and of open orders until Stripe confirms the session expired. The daily job asks Stripe about those first.

## How orders are matched

- **Checkout session metadata:** carries `order_id`, `product` and `supabase_ref`. The same metadata goes on the PaymentIntent, and Stripe copies it to the Charge.
- **Refunds and disputes:** read through the PaymentIntent.
- **Other environments:** another environment's ref means the event belongs to it, and gets a 200 with no change.
- **Missing orders:** if the ref is ours but the order is missing, the webhook returns 5xx and logs an error.

## Payment and eligibility

| Payment record | Meaning |
|---|---|
| `awaiting_payment` | Checkout created and not finished. |
| `paid` | Stripe reports the session complete and paid, with one item at $5.00 USD. Refunds and disputes are recorded beside it, not instead of it. |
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
- **Price:** fixed in the database at `500` and `usd`. Adaptive Pricing is off, and payment methods are limited to `card`, which covers eligible Apple Pay and Google Pay.
- **Stored data:** no customer details are stored, and logs contain no keys or Stripe or order identifiers.

## Testing

```zsh
node --import tsx --test tests/blueprintPayments.test.ts   # no network, fake Stripe and database
tests/sql/run-disposable.sh                                # throwaway local Postgres; never Supabase
```

`run-disposable.sh` creates a local Postgres on `127.0.0.1` with Supabase-like roles and default grants, then applies the migration as a non-superuser. It runs the transition and permission tests, plus concurrent and out-of-order deliveries, and deletes the server afterwards.

## Before this can go live

1. Apply the migration to staging and run an end-to-end Stripe sandbox test. That test must check that a card-only session shows Apple Pay and Google Pay, and that a refund, a partial refund and a dispute behave as above.
2. Gate `/api/athlete-review` behind an eligible order, generating from the stored snapshot. **Until then, don't add an OpenAI key to any environment that also has `SUPABASE_SERVICE_ROLE_KEY`.**
3. Add the return page, which reads the order through the browser's cookie, and the email recovery link. Decide how long paid snapshots are kept, and update the privacy policy and terms.
