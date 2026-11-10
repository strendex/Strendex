// The Performance Blueprint's display price. Pure constants — no I/O and no
// imports, so any surface (including the static homepage) can show it.
//
// Display only. Nothing here charges, gates or links to a checkout; payment
// arrives in a later release.
//
// Tax is included: Stripe Managed Payments takes any sales tax, VAT or GST out of
// the US$5.00 rather than adding it on top (lib/server/payments/product.ts).

export const BLUEPRINT_PRICE = "US$5.00";

/** The one way the price is phrased wherever it appears. */
export const BLUEPRINT_PRICE_TERMS = "One-time payment · tax included · no subscription";

/** Compact form for tight spaces: "US$5.00 one-time, tax included · no subscription". */
export const BLUEPRINT_PRICE_LINE = `${BLUEPRINT_PRICE} one-time, tax included · no subscription`;
