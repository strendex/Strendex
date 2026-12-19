// Server-only Stripe access. Created per request from validated configuration,
// so importing this module neither reads a secret nor needs one at build time.
//
// A restricted key needs: Checkout Sessions write, PaymentIntents read and
// Charges read.

import Stripe from "stripe";

import type { CreateSession } from "./checkout";
import type { StripeReader } from "./webhook";

function client(secretKey: string) {
  return new Stripe(secretKey, {
    maxNetworkRetries: 2,
    timeout: 15_000,
    telemetry: false,
  });
}

export function createStripeSessionCreator(secretKey: string): CreateSession {
  const stripe = client(secretKey);
  return (params, options) => stripe.checkout.sessions.create(params, options);
}

export function createStripeReader(secretKey: string): StripeReader {
  const stripe = client(secretKey);
  return {
    retrieveSession: (id) => stripe.checkout.sessions.retrieve(id, { expand: ["line_items"] }),
    retrievePaymentIntent: (id) => stripe.paymentIntents.retrieve(id, { expand: ["latest_charge"] }),
  };
}
