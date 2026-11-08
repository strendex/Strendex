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

export type PaymentEnv = Readonly<Record<string, string | undefined>>;

export type ConfigResult<T> = { ok: true; value: T } | { ok: false; reason: string };

/** Project refs are public: they are in every page's Supabase URL. */
export const SUPABASE_PROJECTS = {
  rgnwrlivldzqeaxhhvet: { name: "production", livemode: true },
  rnifjhxnxopyrueakxpz: { name: "staging", livemode: false },
} as const;

export const PRODUCTION_SITE_ORIGIN = "https://www.strendex.fit";

export type PaymentEnvironment = {
  supabaseRef: keyof typeof SUPABASE_PROJECTS;
  livemode: boolean;
  secretKey: string;
};

export type CheckoutConfig = PaymentEnvironment & { siteOrigin: string };
export type WebhookConfig = PaymentEnvironment & { webhookSecret: string };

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

export function resolvePaymentEnvironment(env: PaymentEnv): ConfigResult<PaymentEnvironment> {
  const ref = supabaseRefOf(env.NEXT_PUBLIC_SUPABASE_URL);
  if (!ref || !isKnownProject(ref)) return { ok: false, reason: "unknown_supabase_project" };

  const { livemode } = SUPABASE_PROJECTS[ref];
  if (livemode && env.VERCEL_ENV !== "production") {
    return { ok: false, reason: "production_database_outside_production" };
  }

  const secretKey = env.STRIPE_SECRET_KEY;
  if (!secretKey) return { ok: false, reason: "secret_key_missing" };
  const keyPattern = livemode ? /^(sk|rk)_live_\S+$/ : /^(sk|rk)_test_\S+$/;
  if (!keyPattern.test(secretKey)) return { ok: false, reason: "secret_key_wrong_mode" };

  return { ok: true, value: { supabaseRef: ref, livemode, secretKey } };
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

export function loadCheckoutConfig(env: PaymentEnv): ConfigResult<CheckoutConfig> {
  if (env.BLUEPRINT_CHECKOUT_ENABLED !== "true") {
    return { ok: false, reason: "checkout_disabled" };
  }

  const environment = resolvePaymentEnvironment(env);
  if (!environment.ok) return environment;

  const siteOrigin = parseSiteOrigin(env.BLUEPRINT_SITE_ORIGIN);
  if (!siteOrigin) return { ok: false, reason: "site_origin_invalid" };
  if (environment.value.livemode && siteOrigin !== PRODUCTION_SITE_ORIGIN) {
    return { ok: false, reason: "site_origin_invalid" };
  }

  return { ok: true, value: { ...environment.value, siteOrigin } };
}

export function loadWebhookConfig(env: PaymentEnv): ConfigResult<WebhookConfig> {
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) return { ok: false, reason: "webhook_secret_missing" };
  if (!/^whsec_\S+$/.test(webhookSecret)) return { ok: false, reason: "webhook_secret_invalid" };

  const environment = resolvePaymentEnvironment(env);
  if (!environment.ok) return environment;

  return { ok: true, value: { ...environment.value, webhookSecret } };
}
