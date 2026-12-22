# Strendex — Project Memory

## What this is
Hybrid-athlete benchmarking. Inputs: bodyweight, bench, squat, deadlift, 5K time.
Output: Hybrid Score (0-100), strength + endurance percentiles, tier, archetype, leaderboard placement.

## Stack
Next.js (App Router) + TypeScript, Tailwind, Supabase, Vercel, GitHub.

## Hard rules (never break)
- All scoring lives in lib/scoring/core (canonical engine). POST /api/score is the only route that calculates and saves a score; /api/submit and /api/rank are retired (HTTP 410). Never duplicate or inline scoring math.
- Weights are kilograms internally. Convert lb to kg before scoring.
- Hybrid Score = 50% strength percentile + 50% endurance percentile.
- Never trust a score sent from the browser. Server routes recalculate the canonical score from raw inputs.
- Public leaderboard shows only rows where status = approved.
- Hybrid Score >= 90 is saved as status = pending for manual review (REVIEW_THRESHOLD in lib/scoring/core/constants.ts).
- No medical claims. No fake precision. The active dataset (score version 3.0.0) is a fixed model built from public lifting and running data: OpenPowerlifting results, 40 published studies and Swiss 5 km race finishers. It is not made of Strendex users - never imply that it is, or that people are compared with other users.

## Brand / UI
- Background base #0E1014; surface #16191F; elevated #21252D.
- Text primary #F5F7FA; secondary #A0A6B0. Hairline borders rgba(255,255,255,0.09).
- Colour tokens live in app/globals.css. Use the tokens, never the hex values, in components.
  - Lime #DFFF00 (--accent): the primary button, the Hybrid Score number (and the report's score ring) and the logo only. Two approved exceptions on the results page (Ryan, Dec 2026): the small lime details inside the athlete-type emblems, and the athlete's own row in the tier table.
  - Strength blue #6E9BFF (--strength) and endurance orange #FF9F4A (--endurance): only where strength/lifting data is told apart from endurance/running data (percentiles, bars, the performance signature's dots, the share card's two lines, session and pace labels). Never decorative.
  - Everything else, including the leaderboard and the performance signature's shape, is white or grey.
- Fonts (next/font, app/layout.tsx): Archivo Expanded for headings and the Hybrid Score number, Geist for everything else. The home hero headline is ALL CAPS; every other heading is sentence case.
- Type scale: type-hero, type-h1 (page), type-h2 (section), type-h3 (card or step), text-base 16, text-sm 14, text-xs 13, type-label 12 caps. Headings under 18px are Geist 600. Only dense report tables and the downloadable athlete card go smaller.
- Cards: 16px corners (rounded-2xl), padding 20px on phones and 24px from sm. Home sections use section-y. Exceptions, keep as they are: primary buttons (52px tall, 14px corners), the header "Test yourself" button (40px tall, because the header is 56px) and the glass bars (22px corners).
- The calculator and its results (/tool, app/tool/tool.css) follow their own approved design: full-screen photos, buttons 54px tall (56px on desktop) with 16px corners, result cards with 22px corners (24px on desktop). Desktop layout from 1024px; phones and tablets below.
- Brand logo exception: the Strendex logo mark is lime #DFFF00 (header logo, favicon, app icons, share image). Approved by Ryan, Dec 7 2026.
- 8px spacing scale. Mobile-first. Restrained WHOOP / Apple Fitness / Strava feel: lots of negative space.

## Naming
- The metric is "Hybrid Score" in all user-facing text. Do not use "HQ Score" or "Hybrid Quotient".

## Workflow (always)
- Never edit main directly. Branch -> change -> push -> Vercel preview -> verify on mobile AND laptop -> merge -> verify live.
- Keep changes minimal and reversible. No broad rewrites. Touch only files the task needs.
- Before editing, output a plan and wait for approval.
- Never report a task done without verification. "It should work" is not "I saw it work."
