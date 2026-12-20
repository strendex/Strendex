// Wires the email handlers to the real world: env, Supabase, Resend, the shared
// rate limiter and next/server `after`. Routes call these; tests don't.

import { after } from "next/server";

import { loadLinkSecret } from "@/lib/server/blueprint/savedLink";
import { enforceRateLimit } from "@/lib/server/rateLimit";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import type { ConfigResult, PaymentEnv } from "@/lib/server/payments/config";

import { loadEmailConfig, loadEmailLinkConfig } from "./config";
import { createSupabaseEmailRepository } from "./repository";
import { createResendMailer } from "./resend";
import type { DeliveryDeps, EmailLimits, IpScope, LinkDeps, SendDeps } from "./service";

const IP_LIMITS: Record<IpScope, { perMinute: number; perDay: number }> = {
  email: { perMinute: 5, perDay: 20 },
  "email-open": { perMinute: 10, perDay: 60 },
  "email-prefs": { perMinute: 10, perDay: 50 },
};

/** Emails to one address across every form: 3 a day, 2 a minute. Purchase emails aren't counted. */
export const ADDRESS_LIMIT = { perMinute: 2, perDay: 3 };

const MESSAGES = { minuteMessage: "Please wait a minute and try again.", dayMessage: "Daily limit reached." };

function limitsFor(dailyCap: number): EmailLimits {
  const supabase = getSupabaseAdmin();
  return {
    ip: (scope, ip) => enforceRateLimit(supabase, { scope, ip, ...IP_LIMITS[scope], ...MESSAGES }),
    address: (key) => enforceRateLimit(supabase, { scope: "email-to", ip: key, ...ADDRESS_LIMIT, ...MESSAGES }),
    daily: () =>
      enforceRateLimit(supabase, { scope: "email-send", ip: "global", perMinute: dailyCap, perDay: dailyCap, ...MESSAGES }),
  };
}

export function sendDeps(env: PaymentEnv): ConfigResult<SendDeps> {
  const config = loadEmailConfig(env);
  if (!config.ok) return config;
  return {
    ok: true,
    value: {
      config: config.value,
      repo: createSupabaseEmailRepository(getSupabaseAdmin()),
      mailer: createResendMailer(config.value),
      limits: limitsFor(config.value.dailyCap),
      defer: (task) => after(task),
      blueprintLinkSecret: loadLinkSecret(env),
    },
  };
}

export function linkDeps(env: PaymentEnv): ConfigResult<LinkDeps> {
  const config = loadEmailLinkConfig(env);
  if (!config.ok) return config;
  const supabase = getSupabaseAdmin();
  return {
    ok: true,
    value: {
      config: config.value,
      repo: createSupabaseEmailRepository(supabase),
      limits: { ip: (scope, ip) => enforceRateLimit(supabase, { scope, ip, ...IP_LIMITS[scope], ...MESSAGES }) },
    },
  };
}

export function deliveryDeps(env: PaymentEnv): ConfigResult<DeliveryDeps> {
  const config = loadEmailConfig(env);
  if (!config.ok) return config;
  return {
    ok: true,
    value: {
      config: config.value,
      repo: createSupabaseEmailRepository(getSupabaseAdmin()),
      mailer: createResendMailer(config.value),
      blueprintLinkSecret: loadLinkSecret(env),
    },
  };
}
