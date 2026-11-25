// The Performance Blueprint's display price. Pure constants — no I/O and no
// imports. Shown in exactly one place: the paywall after the completed
// questionnaire (app/athlete-review/components/PaywallScreen.tsx). Earlier
// screens may say the Blueprint is paid, but never the amount.
//
// Display only. Nothing here charges, gates or links to a checkout; payment
// arrives in a later release.
//
// Tax is included: Stripe Managed Payments takes any sales tax, VAT or GST out of
// the US$5.00 rather than adding it on top (lib/server/payments/product.ts).

export const BLUEPRINT_PRICE = "US$5.00";

/** The terms shown with the price. */
export const BLUEPRINT_PRICE_TERMS = "One-time payment · tax included · no subscription";
