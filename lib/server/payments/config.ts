// Payment configuration, read per request and failing closed.
//
// The Supabase project decides the Stripe mode, and nothing else does:
//   production project -> live keys only, and only on a production deployment
//   staging project    -> test keys only
//   anything else      -> payments are off
// So a live key can never take real money against staging, a test key can never
// mark real orders paid in production, and a preview pointed at the production
// database is refused even with the right key.
//
// Checkout also needs an explicit switch, so deploying this code changes nothing
// until someone turns it on. The webhook has no switch: while it is configured,
// payments already taken must still be recorded.
//
// Three things are separate on purpose:
//   loadCheckoutConfig    selling a new Blueprint
//   loadGenerationConfig  starting an AI attempt for a paid order
//   loadDeliveryConfig    reading an order and its finished report. It needs no
//                         switch, no Stripe key and no OpenAI key, so turning
//                         sales or generation off never blocks a customer.

import { parseReviewDailyCap } from "@/lib/server/reviewCap";

export type PaymentEnv = Readonly<Record<string, string | undefined>>;

export type ConfigResult<T> = { ok: true; value: T } | { ok: false; reason: string };

/** Project refs are public: they are in every page's Supabase URL. */
export const SUPABASE_PROJECTS = {
  rgnwrlivldzqeaxhhvet: { name: "production", livemode: true },
  rnifjhxnxopyrueakxpz: { name: "staging", livemode: false },
} as const;

export const PRODUCTION_SITE_ORIGIN = "https://www.strendex.fit";

export type ProjectEnvironment = {
  supabaseRef: keyof typeof SUPABASE_PROJECTS;
  livemode: boolean;
};

export type PaymentEnvironment = ProjectEnvironment & { secretKey: string };

export type CheckoutConfig = PaymentEnvironment & { siteOrigin: string };
export type WebhookConfig = PaymentEnvironment & { webhookSecret: string };
export type DeliveryConfig = ProjectEnvironment & { siteOrigin: string };
export type GenerationConfig = { openaiApiKey: string; dailyCap: number };

function supabaseRefOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const match = parsed.hostname.match(/^([a-z0-9]{20})\.supabase\.co$/);
    return parsed.protocol === "https:" && match ? match[1] : null;
  } catch {
    return null;
  }
}

function isKnownProject(ref: string): ref is keyof typeof SUPABASE_PROJECTS {
  return Object.prototype.hasOwnProperty.call(SUPABASE_PROJECTS, ref);
}

function resolveProject(env: PaymentEnv): ConfigResult<ProjectEnvironment> {
  const ref = supabaseRefOf(env.NEXT_PUBLIC_SUPABASE_URL);
  if (!ref || !isKnownProject(ref)) return { ok: false, reason: "unknown_supabase_project" };

  const { livemode } = SUPABASE_PROJECTS[ref];
  if (livemode && env.VERCEL_ENV !== "production") {
    return { ok: false, reason: "production_database_outside_production" };
  }
  return { ok: true, value: { supabaseRef: ref, livemode } };
}

export function resolvePaymentEnvironment(env: PaymentEnv): ConfigResult<PaymentEnvironment> {
  const project = resolveProject(env);
  if (!project.ok) return project;
  const { livemode } = project.value;

  const secretKey = env.STRIPE_SECRET_KEY;
  if (!secretKey) return { ok: false, reason: "secret_key_missing" };
  const keyPattern = livemode ? /^(sk|rk)_live_\S+$/ : /^(sk|rk)_test_\S+$/;
  if (!keyPattern.test(secretKey)) return { ok: false, reason: "secret_key_wrong_mode" };

  return { ok: true, value: { ...project.value, secretKey } };
}

function parseSiteOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const isLocal = url.protocol === "http:" && url.hostname === "localhost";
    if (url.protocol !== "https:" && !isLocal) return null;
    return url.origin === value ? url.origin : null;
  } catch {
    return null;
  }
}

/** The configured origin, or null. Production money is only ever tied to the production site. */
function siteOriginFor(env: PaymentEnv, livemode: boolean): string | null {
  const siteOrigin = parseSiteOrigin(env.BLUEPRINT_SITE_ORIGIN);
  return livemode && siteOrigin !== PRODUCTION_SITE_ORIGIN ? null : siteOrigin;
}

export function loadCheckoutConfig(env: PaymentEnv): ConfigResult<CheckoutConfig> {
  if (env.BLUEPRINT_CHECKOUT_ENABLED !== "true") {
    return { ok: false, reason: "checkout_disabled" };
  }

  const environment = resolvePaymentEnvironment(env);
  if (!environment.ok) return environment;

  const siteOrigin = siteOriginFor(env, environment.value.livemode);
  if (!siteOrigin) return { ok: false, reason: "site_origin_invalid" };

  return { ok: true, value: { ...environment.value, siteOrigin } };
}

/** Reading an order and its finished report. Deliberately needs no key and no switch. */
export function loadDeliveryConfig(env: PaymentEnv): ConfigResult<DeliveryConfig> {
  const project = resolveProject(env);
  if (!project.ok) return project;

  const siteOrigin = siteOriginFor(env, project.value.livemode);
  if (!siteOrigin) return { ok: false, reason: "site_origin_invalid" };

  return { ok: true, value: { ...project.value, siteOrigin } };
}

/**
 * Starting an AI attempt. Off unless switched on, with an OpenAI key and an
 * explicit daily attempt cap: a missing or invalid cap means no attempts.
 *
 * The key has its own name on purpose. Older commits and branches still contain
 * unpaid endpoints that read OPENAI_API_KEY, and Vercel gives every new Preview
 * build the same variables, so a key under that name would switch them on. Never
 * set OPENAI_API_KEY in this project.
 */
export function loadGenerationConfig(env: PaymentEnv): ConfigResult<GenerationConfig> {
  if (env.BLUEPRINT_GENERATION_ENABLED !== "true") return { ok: false, reason: "generation_disabled" };

  const openaiApiKey = env.BLUEPRINT_OPENAI_API_KEY?.trim();
  if (!openaiApiKey) return { ok: false, reason: "openai_key_missing" };

  const cap = parseReviewDailyCap(env.ATHLETE_REVIEW_DAILY_CAP);
  if (!cap.enabled) return { ok: false, reason: `daily_cap_${cap.reason}` };

  return { ok: true, value: { openaiApiKey, dailyCap: cap.cap } };
}

export function loadWebhookConfig(env: PaymentEnv): ConfigResult<WebhookConfig> {
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) return { ok: false, reason: "webhook_secret_missing" };
  if (!/^whsec_\S+$/.test(webhookSecret)) return { ok: false, reason: "webhook_secret_invalid" };

  const environment = resolvePaymentEnvironment(env);
  if (!environment.ok) return environment;

  return { ok: true, value: { ...environment.value, webhookSecret } };
}
