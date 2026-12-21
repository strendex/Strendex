// Email configuration, read per request and failing closed.
//
// Nothing is sent unless EMAIL_SENDING_ENABLED is "true" AND every other value
// below is valid. Outside a Vercel production deployment, mail only goes to the
// addresses in EMAIL_TEST_RECIPIENTS (and nowhere when that list is empty), so
// a preview can never email a real person.
//
// Opening an emailed link, confirming and unsubscribing need only the link
// secret and the database: they keep working while sending is switched off.

import { CONTACT_EMAIL, EMAIL_SENDER, BUSINESS_NAME } from "@/lib/site";
import { normalizeEmail } from "@/lib/email/consent";
import { loadDeliveryConfig, type ConfigResult, type PaymentEnv } from "@/lib/server/payments/config";

/** 32 characters at least: anything shorter is treated as not set. */
export const MIN_EMAIL_SECRET_LENGTH = 32;

export const EMAIL_FROM = `${BUSINESS_NAME} <${EMAIL_SENDER}>`;
export const EMAIL_REPLY_TO = CONTACT_EMAIL;

export type EmailConfig = {
  apiKey: string;
  linkSecret: string;
  siteOrigin: string;
  livemode: boolean;
  from: string;
  replyTo: string;
  /** Emails a day across the whole site, purchase emails excepted. */
  dailyCap: number;
  /** Null on a production deployment: anyone. Otherwise the only addresses mail may go to. */
  testRecipients: ReadonlySet<string> | null;
};

export type EmailLinkConfig = { linkSecret: string; siteOrigin: string; livemode: boolean };

/** The secret, or null when missing or too short. Separate from BLUEPRINT_LINK_SECRET on purpose. */
export function loadEmailLinkSecret(env: PaymentEnv): string | null {
  const secret = env.EMAIL_LINK_SECRET?.trim();
  return secret && secret.length >= MIN_EMAIL_SECRET_LENGTH ? secret : null;
}

/** What opening a link, confirming and unsubscribing need. */
export function loadEmailLinkConfig(env: PaymentEnv): ConfigResult<EmailLinkConfig> {
  const delivery = loadDeliveryConfig(env);
  if (!delivery.ok) return delivery;
  const linkSecret = loadEmailLinkSecret(env);
  if (!linkSecret) return { ok: false, reason: "email_link_secret_missing" };
  return { ok: true, value: { linkSecret, siteOrigin: delivery.value.siteOrigin, livemode: delivery.value.livemode } };
}

function parseDailyCap(value: string | undefined): number | null {
  if (!value || !/^\d{1,5}$/.test(value.trim())) return null;
  const cap = Number(value.trim());
  return cap >= 1 && cap <= 10_000 ? cap : null;
}

function parseRecipients(value: string | undefined): ReadonlySet<string> {
  const out = new Set<string>();
  for (const part of (value ?? "").split(",")) {
    const email = normalizeEmail(part);
    if (email) out.add(email);
  }
  return out;
}

/** Everything sending needs. */
export function loadEmailConfig(env: PaymentEnv): ConfigResult<EmailConfig> {
  if (env.EMAIL_SENDING_ENABLED !== "true") return { ok: false, reason: "email_disabled" };

  const links = loadEmailLinkConfig(env);
  if (!links.ok) return links;

  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey || !/^re_[A-Za-z0-9_-]{8,}$/.test(apiKey)) return { ok: false, reason: "resend_key_missing" };

  const dailyCap = parseDailyCap(env.EMAIL_DAILY_CAP);
  if (dailyCap === null) return { ok: false, reason: "email_daily_cap_invalid" };

  const production = env.VERCEL_ENV === "production";
  const testRecipients = production ? null : parseRecipients(env.EMAIL_TEST_RECIPIENTS);
  if (testRecipients && testRecipients.size === 0) return { ok: false, reason: "test_recipients_missing" };

  return {
    ok: true,
    value: {
      ...links.value,
      apiKey,
      from: EMAIL_FROM,
      replyTo: EMAIL_REPLY_TO,
      dailyCap,
      testRecipients,
    },
  };
}

/** Whether this address may be emailed from this deployment. */
export function mayEmail(config: Pick<EmailConfig, "testRecipients">, email: string): boolean {
  return config.testRecipients === null || config.testRecipients.has(email);
}
