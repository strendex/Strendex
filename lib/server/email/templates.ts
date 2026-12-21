// The emails themselves: HTML and plain text, built from one layout.
//
// Light background, dark text, one lime button (dark text on lime reads well;
// lime text on white does not). Table layout and inline styles, because that is
// what email clients render reliably. Every value that comes from data is
// escaped. Every email carries the business name, the contact address and a
// link to manage email preferences.

import { BUSINESS_IDENTITY, BUSINESS_NAME, CONTACT_EMAIL } from "@/lib/site";

export type RenderedEmail = { subject: string; html: string; text: string };

export type Footer = { preferencesUrl: string; siteOrigin: string };

const INK = "#0E1014";
const MUTED = "#5B616B";
const HAIRLINE = "#E4E7EB";
const PAGE = "#F3F4F6";
const LIME = "#DFFF00";
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function siteHost(siteOrigin: string): string {
  return siteOrigin.replace(/^https?:\/\//, "");
}

function button(href: string, label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 8px"><tr><td style="border-radius:14px;background:${LIME}"><a href="${escapeHtml(href)}" style="display:inline-block;padding:15px 28px;font-family:${FONT};font-size:16px;font-weight:600;color:${INK};text-decoration:none;border-radius:14px">${escapeHtml(label)}</a></td></tr></table>`;
}

function secondaryButton(href: string, label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0 4px"><tr><td style="border-radius:12px;border:1px solid ${INK}"><a href="${escapeHtml(href)}" style="display:inline-block;padding:11px 20px;font-family:${FONT};font-size:15px;font-weight:600;color:${INK};text-decoration:none">${escapeHtml(label)}</a></td></tr></table>`;
}

function paragraph(html: string, color = MUTED, size = 15): string {
  return `<p style="margin:0 0 14px;font-family:${FONT};font-size:${size}px;line-height:1.55;color:${color}">${html}</p>`;
}

function heading(text: string): string {
  return `<h1 style="margin:0 0 12px;font-family:${FONT};font-size:24px;line-height:1.25;font-weight:700;color:${INK};letter-spacing:-0.01em">${escapeHtml(text)}</h1>`;
}

function layout(preheader: string, body: string, footer: Footer): string {
  const host = siteHost(footer.siteOrigin);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(BUSINESS_NAME)}</title>
</head>
<body style="margin:0;padding:0;background:${PAGE}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${PAGE}">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
<tr><td style="padding:0 4px 16px;font-family:${FONT};font-size:13px;font-weight:800;letter-spacing:0.22em;color:${INK}">STRENDEX</td></tr>
<tr><td style="background:#FFFFFF;border:1px solid ${HAIRLINE};border-radius:16px;overflow:hidden">
<div style="height:4px;background:${LIME};line-height:4px;font-size:0">&nbsp;</div>
<div style="padding:32px 28px 24px">${body}</div>
</td></tr>
<tr><td style="padding:20px 4px 0;font-family:${FONT};font-size:12px;line-height:1.6;color:${MUTED}">
${escapeHtml(BUSINESS_NAME)} · ${escapeHtml(BUSINESS_IDENTITY)} · <a href="${escapeHtml(footer.siteOrigin)}" style="color:${MUTED}">${escapeHtml(host)}</a><br>
Questions? Reply to this email or write to <a href="mailto:${CONTACT_EMAIL}" style="color:${MUTED}">${CONTACT_EMAIL}</a>.<br>
<a href="${escapeHtml(footer.preferencesUrl)}" style="color:${MUTED}">Manage email preferences</a> (unsubscribe from updates in one click).
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

function textFooter(footer: Footer): string {
  return [
    "--",
    `${BUSINESS_NAME} · ${BUSINESS_IDENTITY} · ${siteHost(footer.siteOrigin)}`,
    `Questions? Reply to this email or write to ${CONTACT_EMAIL}.`,
    `Manage email preferences (unsubscribe from updates in one click): ${footer.preferencesUrl}`,
  ].join("\n");
}

const NOT_YOU =
  "If you didn’t ask for this, you can ignore it. We won’t email you again unless someone asks on strendex.fit.";

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

// ---- Results ---------------------------------------------------------------

export type ResultSummary = { hybridScore: number; tier: string; archetype: string };

export function resultsEmail(input: {
  result: ResultSummary;
  linkUrl: string;
  /** Present only when the marketing box was ticked and not yet confirmed. */
  confirmUrl: string | null;
  footer: Footer;
}): RenderedEmail {
  const { result, linkUrl, confirmUrl, footer } = input;
  const score = String(Math.round(result.hybridScore));
  const subject = `Your Hybrid Score: ${score}`;
  const preheader = `${score} / 100 · ${result.tier}. Open your full results on any device.`;

  const scoreBlock = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:8px 0 4px;border-top:1px solid ${HAIRLINE};border-bottom:1px solid ${HAIRLINE}"><tr>
<td style="padding:18px 0;font-family:${FONT}"><div style="font-size:13px;color:${MUTED}">Hybrid Score</div><div style="font-size:44px;line-height:1.1;font-weight:800;color:${INK}">${escapeHtml(score)}<span style="font-size:16px;font-weight:500;color:${MUTED}"> / 100</span></div></td>
<td align="right" style="padding:18px 0;font-family:${FONT}"><div style="font-size:13px;color:${MUTED}">Tier</div><div style="margin-top:6px;font-size:13px;font-weight:700;letter-spacing:0.08em;color:${INK}">${escapeHtml(result.tier)}</div><div style="margin-top:10px;font-size:13px;color:${MUTED}">${escapeHtml(result.archetype)}</div></td>
</tr></table>`;

  const confirmHtml = confirmUrl
    ? `<div style="margin-top:28px;padding-top:20px;border-top:1px solid ${HAIRLINE}">${paragraph(
        `<strong style="color:${INK}">One more step.</strong> You asked us to send you tips to improve your Hybrid Score and occasional Strendex updates. Confirm it’s you and we’ll add you. Ignore this and we won’t.`,
      )}${secondaryButton(confirmUrl, "Yes, send me tips")}</div>`
    : "";

  const html = layout(
    preheader,
    heading("Your Strendex results") +
      paragraph("Here’s the result you asked us to send.") +
      scoreBlock +
      button(linkUrl, "Open my results") +
      paragraph("This link opens your saved result on any device. Anyone with it can see your result, so keep it private.", MUTED, 13) +
      confirmHtml +
      `<div style="margin-top:20px">${paragraph(escapeHtml(NOT_YOU), MUTED, 13)}</div>`,
    footer,
  );

  const text = [
    "Your Strendex results",
    "",
    `Hybrid Score: ${score} / 100`,
    `Tier: ${result.tier}`,
    `Athlete type: ${result.archetype}`,
    "",
    "Open my results (works on any device; anyone with the link can see your result, so keep it private):",
    linkUrl,
    ...(confirmUrl
      ? [
          "",
          "You asked us to send you tips to improve your Hybrid Score and occasional Strendex updates. Confirm it's you and we'll add you. Ignore this and we won't:",
          confirmUrl,
        ]
      : []),
    "",
    NOT_YOU,
    "",
    textFooter(footer),
  ].join("\n");

  return { subject, html, text };
}

export type LinkedResult = { url: string; hybridScore: number; tier: string; calculatedAt: string };

export function findResultsEmail(input: { results: LinkedResult[]; footer: Footer }): RenderedEmail {
  const { results, footer } = input;
  const subject = results.length === 1 ? "Your Strendex results link" : "Your Strendex results links";
  const rows = results
    .map(
      (r) => `<tr><td style="padding:14px 0;border-top:1px solid ${HAIRLINE};font-family:${FONT}">
<div style="font-size:15px;font-weight:600;color:${INK}">Hybrid Score ${escapeHtml(String(Math.round(r.hybridScore)))} · ${escapeHtml(r.tier)}</div>
<div style="margin-top:2px;font-size:13px;color:${MUTED}">${escapeHtml(formatDate(r.calculatedAt))}</div>
<div style="margin-top:6px"><a href="${escapeHtml(r.url)}" style="font-size:15px;font-weight:600;color:${INK}">Open these results</a></div>
</td></tr>`,
    )
    .join("");

  const html = layout(
    "The links to your saved Strendex results.",
    heading("Your saved results") +
      paragraph(`Someone asked us to resend the results saved for this email address. ${results.length === 1 ? "Here it is." : "Here they are, newest first."}`) +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 16px">${rows}</table>` +
      paragraph("Each link opens that result on any device. Anyone with a link can see that result, so keep them private.", MUTED, 13) +
      paragraph(escapeHtml(NOT_YOU), MUTED, 13),
    footer,
  );

  const text = [
    "Your saved results",
    "",
    "Someone asked us to resend the results saved for this email address.",
    "",
    ...results.flatMap((r) => [`Hybrid Score ${Math.round(r.hybridScore)} · ${r.tier} · ${formatDate(r.calculatedAt)}`, r.url, ""]),
    "Each link opens that result on any device. Anyone with a link can see that result, so keep them private.",
    "",
    NOT_YOU,
    "",
    textFooter(footer),
  ].join("\n");

  return { subject, html, text };
}

// ---- Blueprint -------------------------------------------------------------

export function blueprintDeliveryEmail(input: { linkUrl: string; footer: Footer }): RenderedEmail {
  const { linkUrl, footer } = input;
  const subject = "Your Performance Blueprint";
  const html = layout(
    "Your Blueprint link: open it on any device.",
    heading("Your Performance Blueprint") +
      paragraph("Thanks for your purchase. Your payment is confirmed and your Blueprint is ready to open.") +
      button(linkUrl, "Open my Blueprint") +
      paragraph("Keep this email: the link opens your Blueprint on any device, any time. Anyone with the link can open your Blueprint, so keep it private.", MUTED, 13) +
      paragraph(`Not what you expected? Reply within 14 days of buying for a full refund.`, MUTED, 13),
    footer,
  );
  const text = [
    "Your Performance Blueprint",
    "",
    "Thanks for your purchase. Your payment is confirmed and your Blueprint is ready to open.",
    "",
    "Open my Blueprint:",
    linkUrl,
    "",
    "Keep this email: the link opens your Blueprint on any device, any time. Anyone with the link can open your Blueprint, so keep it private.",
    "Not what you expected? Reply within 14 days of buying for a full refund.",
    "",
    textFooter(footer),
  ].join("\n");
  return { subject, html, text };
}

export type LinkedBlueprint = { url: string; paidAt: string };

export function lostPlanEmail(input: { blueprints: LinkedBlueprint[]; footer: Footer }): RenderedEmail {
  const { blueprints, footer } = input;
  const subject = blueprints.length === 1 ? "Your Performance Blueprint link" : "Your Performance Blueprint links";
  const rows = blueprints
    .map(
      (b) => `<tr><td style="padding:14px 0;border-top:1px solid ${HAIRLINE};font-family:${FONT}">
<div style="font-size:15px;font-weight:600;color:${INK}">Performance Blueprint</div>
<div style="margin-top:2px;font-size:13px;color:${MUTED}">Bought ${escapeHtml(formatDate(b.paidAt))}</div>
<div style="margin-top:6px"><a href="${escapeHtml(b.url)}" style="font-size:15px;font-weight:600;color:${INK}">Open this Blueprint</a></div>
</td></tr>`,
    )
    .join("");
  const html = layout(
    "The link to your Performance Blueprint.",
    heading("Your Blueprint link") +
      paragraph("Someone asked us to resend the Blueprint bought with this email address.") +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 16px">${rows}</table>` +
      paragraph("Each link opens that Blueprint on any device. Anyone with a link can open it, so keep it private.", MUTED, 13) +
      paragraph(escapeHtml(NOT_YOU), MUTED, 13),
    footer,
  );
  const text = [
    "Your Blueprint link",
    "",
    "Someone asked us to resend the Blueprint bought with this email address.",
    "",
    ...blueprints.flatMap((b) => [`Performance Blueprint, bought ${formatDate(b.paidAt)}`, b.url, ""]),
    "Each link opens that Blueprint on any device. Anyone with a link can open it, so keep it private.",
    "",
    NOT_YOU,
    "",
    textFooter(footer),
  ].join("\n");
  return { subject, html, text };
}
