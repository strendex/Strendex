# Analytics events (PostHog)

Every funnel event goes through one helper, `trackAthleteReview(event, props)` in
`lib/athleteReview/analytics.ts`. Analytics failures never break the page.

**Property rule.** New and extended events carry only step numbers, placements and
flags: never weights, times, names, answers or other personal values. Some older
events still carry `score_band` and `archetype`. They were left as they are on
purpose (funnel session 1).

URLs are sanitised before sending (`lib/analytics/sanitize.ts`): every URL property
loses its query string and fragment. Share-link parameters are masked at source.
UTM tags are **not** removed: PostHog records `utm_source`, `utm_medium`,
`utm_campaign`, `utm_content` and `utm_term` from the landing URL as event
properties, and as first-touch `$initial_utm_*` person properties. Click IDs such as
`ttclid`, `fbclid` and `igshid` are recorded as `<masked>`.

## Funnel, in order

| # | Step | Event | Properties | Where |
|---|------|-------|------------|-------|
| 1 | "Test yourself" clicked | `home_cta_clicked` | `placement`: `hero` \| `header` \| `sticky` \| `final` | `components/home/CtaButton.tsx`, `components/HeaderTestButton.tsx` |
| 2 | Calculator step completed | `calculator_step_completed` | `step`: 1–3 | `app/tool/page.tsx`. Steps 1 (basics) and 2 (lifts) fire on Continue. Step 3 (run) fires on "Get my score" once the inputs pass validation. Before the redesign (December 2026) there was a fourth step, Review, and step 4 was "Get my score". |
| 3 | Score submitted | `calculator_score_submitted` | `replayed`: boolean (an unchanged resubmission replayed the saved row) | `app/tool/page.tsx`, after POST /api/score saves the result |
| 4 | Score shown | `athlete_review_result_viewed` *(existing)* | `score_band`, `archetype` | `app/tool/page.tsx`, once per saved result |
| 5 | Blueprint card seen | `athlete_review_cta_viewed` *(existing)* | `variant`, `score_band`, `archetype`, `emphasized` | `components/AthleteReviewCTA.tsx` |
| 6 | Blueprint CTA clicked | `athlete_review_cta_clicked` *(existing, extended)* | `placement`: `inline` \| `sticky`; also `variant`, `score_band`, `archetype` | `startBlueprint` in `components/AthleteReviewCTA.tsx` |
| 7 | Blueprint started | `athlete_review_started` *(existing, extended)* | `mode`: `fresh` \| `resume`; `source`: `score_cta` when the score CTA skipped the intro (absent when started from the intro) | `app/athlete-review/page.tsx` |
| 8 | Question screen completed | `athlete_review_step_completed` *(existing)* | `step`: 1–5, `visible_question_count` | `app/athlete-review/page.tsx` |
| 9 | Answers reviewed | `athlete_review_answers_reviewed` | none | `app/athlete-review/page.tsx`, Continue on the check-your-answers screen |

## Other existing events (unchanged)

| Event | Properties | Where |
|-------|------------|-------|
| `athlete_review_landing_viewed` | none | `/athlete-review` with no usable result |
| `athlete_review_checkout_blocked` | `host` | `PaywallScreen.tsx` |
| `athlete_review_generation_started` | none | `DeliveryScreen.tsx` |
| `athlete_review_generated` | see source | `DeliveryScreen.tsx` |
| `athlete_review_generation_failed` | `error_type` | `DeliveryScreen.tsx` |
| `athlete_review_scenario_viewed` | see source | `report/ScenarioComparison.tsx` |

## Building the funnel in PostHog

Use the events in the order above. Split step 1 by `placement` to compare the hero,
header, sticky and final buttons. Split step 6 by `placement` to compare the inline
card with the sticky bar. Break down by `utm_source` / `utm_campaign` (or
`$initial_utm_source`) to compare TikTok and Instagram traffic.
