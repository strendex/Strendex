// What a Performance Blueprint costs when it is actually charged. The display
// price lives in lib/athleteReview/pricing.ts; tests hold the two together.

export const BLUEPRINT_PRODUCT = "performance_blueprint";
export const BLUEPRINT_PRODUCT_NAME = "Strendex Performance Blueprint";
export const BLUEPRINT_AMOUNT_CENTS = 500;
export const BLUEPRINT_CURRENCY = "usd";

// Sold through Stripe Managed Payments, which needs an eligible tax code on the
// product: Electronically Delivered Information Services, Personal Use.
export const BLUEPRINT_TAX_CODE = "txcd_10701411";
// Tax comes out of the US$5.00, never on top of it, so the amount charged, and
// every amount check in the webhook and the database, stays at 500.
export const BLUEPRINT_TAX_BEHAVIOR = "inclusive";
