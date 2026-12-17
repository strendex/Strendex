# Strendex legal page drafts (for Claude Code)

Plain-English drafts. Claude Code must check every factual claim marked [VERIFY] against the code and report any mismatch instead of publishing something untrue. Contact email comes from one constant (currently strendexhq@gmail.com). Effective date = the launch date (set when merged).

---

## PRIVACY POLICY

**Effective date:** {EFFECTIVE_DATE}

### Who we are
Strendex (strendex.fit) is operated by Ryan Woods, an individual based in Ontario, Canada. Questions or requests: {CONTACT_EMAIL}.

### What we collect

**When you use the calculator**
- Your bodyweight, lifts (bench, squat, deadlift), run distance and time, and the units you use. [VERIFY: also age range and sex if collected; list exactly what the form stores]
- A display name, only if you choose to publish to the leaderboard. Published results and display names are public. [VERIFY]

We use this to calculate your Hybrid Score and percentiles.

**When you buy a Performance Blueprint**
- Your questionnaire answers: training history, goals, schedule, sleep, stress, recovery, and what limits your training (for example, an injury). Older Blueprints may also include notes you typed.
- A frozen copy of your results and answers at the moment you paid, so your Blueprint is built from exactly what you entered.
- Order details: payment status, amount, and any refund or dispute status.
- A random order ID linked to your browser by a secure cookie. We store only a scrambled (hashed) version of that cookie. [VERIFY]

**We do not store your name, email address or card details.** [VERIFY: orders table holds no names or emails]

**Payments** are handled by Stripe (via Link), which acts as the merchant of record for your purchase. Stripe collects your email address and payment details under its own privacy policy. We never see your card number.

**Analytics.** We use PostHog to understand how people use the site, for example which pages are visited and which steps are completed. [VERIFY: what PostHog captures, whether it sets cookies, whether IP is stored, data region]

**Technical logs.** Our host (Vercel) keeps standard request logs, such as IP address and browser type, for security and reliability.

### How we use AI
Three short paragraphs in your Blueprint (the summary and "why this plan") are written by an AI model from OpenAI. Every number in your Blueprint (weights, paces, distances, scores) is calculated by Strendex, not by the AI.

To write that text, we send OpenAI a summary of your plan in general terms: your goal, the plan's focus and the lift it puts first, how many days you can train, which side of your training is ahead and roughly by how much, how many lifting and running sessions the plan has, how those and your weekly running compare with now, and which side would raise your Hybrid Score most. When it applies, we also say that your time or recovery is limited, that your runs start as run/walk, or that you've been training without a consistent plan. **We never send your name, email, payment details, your scores or percentiles, or whether you reported an injury.** [VERIFY against the facts builder and tests]

OpenAI does not use data sent through its API to train its models by default.

### Who processes your data
- **Supabase:** database (servers in Canada) [VERIFY region ca-central-1]
- **Vercel:** website hosting (USA and global)
- **Stripe / Link:** payments and merchant of record
- **OpenAI:** writing the AI text in your Blueprint (USA)
- **PostHog:** analytics [VERIFY region]

Some of these providers process data outside Canada.

### How long we keep it
- **Calculator results** are kept to power rankings and percentiles until you ask us to remove them.
- **Blueprints and orders** are kept so you can come back to your plan. Payment records are kept as long as tax and accounting rules require (up to 7 years).
- **Checkouts that were started but never paid** are deleted automatically. [VERIFY timing from blueprint_cleanup_abandoned]

### Your choices and rights
You can ask to see, correct or delete your information by emailing {CONTACT_EMAIL}. We'll reply within 30 days. To help us find your data, tell us roughly when you used Strendex and, for a purchase, the email address you paid with.

If you're not satisfied with our answer, you can contact the Office of the Privacy Commissioner of Canada.

### Age
Strendex is for people aged 16 and over. Purchases require you to be 18 or over, or to have a parent or guardian's permission.

### Changes
If we change this policy, we'll update the date at the top.

---

## TERMS OF SERVICE

**Effective date:** {EFFECTIVE_DATE}

### 1. About these terms
Strendex (strendex.fit) is operated by Ryan Woods, Ontario, Canada (contact: {CONTACT_EMAIL}). By using Strendex you agree to these terms.

### 2. Who can use Strendex
You must be 16 or older to use Strendex. To buy a Performance Blueprint you must be 18 or older, or have a parent or guardian's permission and use their payment method.

### 3. Your Hybrid Score
Your Hybrid Score and percentiles are estimates calculated from the numbers you enter, compared against Strendex's reference dataset. They are a benchmark, not a certification. Leaderboard data currently includes simulated entries. [VERIFY wording matches the site's existing synthetic-data disclosure]

### 4. The Performance Blueprint
- **What it is:** a one-time purchase of US$5.00 (tax included) for an 8-week training plan built from your results and answers. It's a digital product, shown on screen right after payment.
- **What you get:** one Blueprint per purchase, based on the information you provided. If your information was inaccurate, the plan may not suit you.
- **Accessing it later:** your Blueprint is linked to the browser you bought it in. If you clear your cookies or switch devices, you may lose access. Contact us and we'll do our best to help. [VERIFY cookie lifetime after the fix]
- **How it's made:** parts of your Blueprint's text are written by an AI model. All numbers are calculated by Strendex. Use your own judgement. Plans can contain mistakes, and you should adjust anything that doesn't feel right.

### 5. Payments
Payments are processed by Stripe (via Link) as merchant of record. Stripe's terms also apply to your payment.

### 6. Refunds
See our [Refund Policy](/refunds).

### 7. Health and safety
- Strendex and the Performance Blueprint provide general training guidance. They are **not medical advice**.
- Talk to a doctor before starting a new training plan, especially if you have an injury, a medical condition, or haven't trained in a while.
- Stop exercising and get help if you feel pain, dizziness, chest discomfort or shortness of breath beyond normal effort.
- You train at your own risk. To the extent the law allows, Strendex is not responsible for injuries or health problems arising from using the site or a Blueprint.

### 8. Leaderboard and submissions
If you publish to the leaderboard, you allow Strendex to show your display name and results publicly. Don't use offensive or misleading names, or submit numbers you didn't achieve. We may remove any submission.

### 9. Acceptable use
Don't misuse Strendex. That includes scraping or copying the site, interfering with it, or reselling or publicly sharing Blueprints.

### 10. Ownership
Strendex, including the scoring, the plan engine and Blueprint content, belongs to Strendex. You may use your Blueprint for your own personal training.

### 11. No guarantees and limits
- Strendex is provided "as is". We don't guarantee any training result.
- To the extent the law allows, our total liability to you is limited to the amount you paid us.
- Nothing in these terms limits rights you have under consumer protection law that can't be excluded.

### 12. Changes
We may update these terms. If we do, we'll change the date at the top. Continuing to use Strendex means you accept the updated terms.

### 13. Governing law
These terms are governed by the laws of Ontario and the federal laws of Canada that apply there.

---

## REFUND POLICY (new page: /refunds)

**Effective date:** {EFFECTIVE_DATE}

### 14 days, no questions asked
If you're not happy with your Performance Blueprint, email {CONTACT_EMAIL} within 14 days of buying it. Include the email address you paid with and roughly when you bought it. We'll refund the full US$5.00 to your original payment method.

### If something went wrong
If your Blueprint didn't generate, or was clearly broken, we'll fix it or refund you in full, even after 14 days (up to 60 days).

### What happens after a refund
Once a refund is issued, access to that Blueprint ends.

### Timing
Refunds usually appear within 5–10 business days, depending on your bank.

### Payments through Stripe
Stripe (via Link) is the merchant of record for your purchase and may also handle refunds or disputes. Please contact us first: it's usually the fastest way to sort things out.
