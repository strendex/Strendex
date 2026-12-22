// Site-wide facts shown to people: change them here and every page follows.

/** The public calculator: what "Copy link" on a result copies. Never with anyone's numbers in it. */
export const CALCULATOR_URL = "https://www.strendex.fit/tool";

/** The one address for questions, privacy requests and refunds. Also the reply-to of every email we send. */
export const CONTACT_EMAIL = "ryan@strendex.fit";

/** The address our emails come from (Resend, on strendex.fit). Replies go to CONTACT_EMAIL. */
export const EMAIL_SENDER = "results@strendex.fit";

/** The business name every email carries. */
export const BUSINESS_NAME = "Strendex";

/** Where the business is run from, as the consent wording and emails state it. */
export const BUSINESS_IDENTITY = "Ryan Woods, Ontario, Canada";

/** When the Privacy Policy, Terms and Refund Policy take effect. */
// TODO(legal-effective-date): set to the date commercial/blueprint-v2 is merged to main.
export const LEGAL_EFFECTIVE_DATE = "December 7, 2026";

/** How long the buying browser's order cookie lasts: the browser maximum, renewed on each visit. */
export const ORDER_COOKIE_DAYS = 400;
