# Strendex launch runbook: Blueprint v2 and Hybrid Score 3.0.0

Written 18 December 2026 for launch day. Follow it top to bottom. You don't need
to read any code, and nothing here needs Claude unless a step says so.

**The golden rule:** do the steps in order, and never start a step until the one
before it says it worked. If a check says anything other than what "Success looks
like" describes, stop and follow that step's "If it fails". Stopping is always
safe: every step either finishes completely or changes nothing.

---

## At a glance

| # | Step | Where | Takes | Can be undone? | Needs Claude? |
|---|------|-------|-------|----------------|---------------|
| 1 | Back up production | Terminal | ~5 min | Nothing to undo | Only if it fails for a reason other than the login |
| 2 | 3.0.0 migration, then its check | Supabase SQL Editor | ~2 min | Yes: undo file (Appendix C) | If the migration or its check fails |
| 3 | Create the 3.0.0 draft dataset, check it, activate it | Terminal, then SQL Editor | ~5 min | Until activation: undo file. After: no | If creating or checking fails |
| 4 | Save "ZZ Launch check" on the live site (2.0.0) | Browser, then SQL Editor | ~5 min | Nothing to undo | If the live site can't save |
| 5 | Saved-links migration (20261211_01), then its check | SQL Editor | ~2 min | Not needed (see step) | If it fails |
| 6 | Merge to main with payments OFF, check health and a 3.0.0 save | GitHub, browser, SQL Editor | ~15 min | Yes: Vercel Instant Rollback | If health or the save fails after a rollback |
| 7 | UptimeRobot monitor | UptimeRobot | ~5 min | Delete the monitor | No |
| 8 | Vercel Pro, spend limit, two variables, redeploy | Vercel | ~15 min | Payments switch | No |
| 9 | Real $5 purchase, refund it, check PostHog, PostHog deletion request | Browser, Stripe, PostHog | ~30 min | Refund. The deletion can't be undone | If the Blueprint never arrives. 9.4 is yours alone |

Steps 1 to 6 belong in one sitting. Steps 7 to 9 can follow later the same day.

---

## Before you start

**Have these open and logged in:**
- **Terminal** (Applications → Utilities → Terminal).
- **Supabase**, production project. Use this link, which opens a new query in the
  right project: https://supabase.com/dashboard/project/rgnwrlivldzqeaxhhvet/sql/new
  - Production is `rgnwrlivldzqeaxhhvet`. Staging is `rnifjhxnxopyrueakxpz`.
    Before every paste, check the address bar says `rgnwrlivldzqeaxhhvet`.
- **Vercel**, project `strendex-krk1`: https://vercel.com/strendexs-projects/strendex-krk1
- **GitHub**: https://github.com/strendex/Strendex
- **Stripe**, in **Live** mode (the "Test mode" switch off). Needed for step 9.
- **PostHog**: https://us.posthog.com/project/340661 (step 9).
- **UptimeRobot**: https://uptimerobot.com (step 7).

**Check the repo copy on your Mac.** Paste this into Terminal and press Enter:

```bash
cd ~/strendex-blueprint && git status -sb | head -1 && git log -1 --format='%h %s'
```

Success looks like: the first line starts `## commercial/blueprint-v2...origin/commercial/blueprint-v2`,
with nothing after it in square brackets, and the second line is the newest
commit (its message starts "Add launch runbook", or something later if more was
pushed after 18 December).
If it fails: you're in the wrong folder or have local changes. Don't continue.
Ask Claude.

**Check the production OpenAI key. Do this first, ideally a day before launch.**
If `BLUEPRINT_OPENAI_API_KEY` in Production is wrong or expired, nothing breaks
visibly: every Blueprint quietly uses the fixed template text instead of the
AI-written text. Vercel can't show you the value it holds (it's marked
Sensitive), so the only way to be sure is to test a key here and then paste
that same key into Vercel.

1. In Terminal, paste this and press Enter. It asks for the key without
   showing it, sends one tiny request (a fraction of a cent), and prints only
   a status number:

   ```bash
   read -rs "K?Paste the OpenAI key, then press Enter: " && echo && curl -s -o /dev/null -w "%{http_code}\n" https://api.openai.com/v1/responses -H "Authorization: Bearer $K" -H "Content-Type: application/json" -d '{"model":"gpt-6-astra","input":"Say OK.","max_output_tokens":200,"store":false}'; unset K
   ```

   - `200`: the key works with the Blueprint's model. Go to 2.
   - `401`: the key is wrong, expired or revoked. Make a new one.
   - `403`: the key isn't allowed to make this request. Give it permission
     to make model requests (or "All"), then test again.
   - `404`: the key works, but its OpenAI project can't use `gpt-6-astra`.
   - `429`: no credit or billing on that OpenAI project, or a rate limit.
     Check OpenAI → Settings → Billing.
2. Vercel → strendex-krk1 → Settings → Environment Variables → the
   `BLUEPRINT_OPENAI_API_KEY` row marked **Production** → **⋯** → **Edit** →
   paste the same key → Save. Edit that row. Don't add a second one.
3. If you do this **after** step 6, the new value only applies after the
   redeploy in step 8.4. Before step 6, the merge deployment picks it up.

**Success looks like:** `200`, and the Production row shows a new "Updated" time.
Step 9.1 then confirms that a real Blueprint got AI text.

**Keep a notes file.** For each step, write down the time and paste what the
check printed. If something goes wrong, those notes are what anyone helping
you needs.

### How to paste SQL into Supabase (used in steps 2 to 6)

Every SQL paste works the same way. Copying with Terminal avoids missing a line
when selecting by hand.

1. Open a new query: https://supabase.com/dashboard/project/rgnwrlivldzqeaxhhvet/sql/new
2. In Terminal, run the `pbcopy` command the step gives you. It copies the whole
   file to your clipboard and prints nothing.
3. Click into the empty Supabase editor and press **Cmd+V**.
4. Press **Run** (or Cmd+Enter). The result appears at the bottom.
5. If Supabase shows a warning box first (for example about "destructive
   operations"), choose the button that runs the query **as written**. Never
   pick an option that changes the query.

If `pbcopy` isn't possible, the full text of every file is in the appendices at
the end of this document. Select everything inside the grey box, copy, paste.

---

## Rollback rules (read these before starting)

**1. Before the 3.0.0 dataset is activated (up to the end of step 3b).**
The live site is still the old code and never notices any of this. To put the
database back exactly as it was, run the undo file
`migrations/undo/20261216_01_score_version_3_undo.sql` (Appendix C):

```bash
pbcopy < ~/strendex-blueprint/migrations/undo/20261216_01_score_version_3_undo.sql
```

Paste it into a new Supabase query and Run. Success: one row starting
`UNDONE`. It also deletes the 3.0.0 draft dataset if there is one. If it says
`STOPPED, nothing was changed`, read the reason. It refuses on purpose once the
dataset is active.

**2. After activation (step 3c) and before the merge (step 6).**
Leave the database as it is. The live site is still the old code, and it works
with everything in place: the 2.0.0 dataset stays active the whole time. The
undo file now refuses, which is expected. To stop the launch here, simply
don't merge.

**3. After the merge (step 6 onwards): Vercel Instant Rollback.**
Roll the site back to the deployment that is live today,
**`dpl_75yZGSTEZuTTTTu2hiH5Jm7kqPzh`** (built from `main` at `d58744e`,
"Strengthen Athlete Review report").
1. Open https://vercel.com/strendexs-projects/strendex-krk1/deployments
2. Find that deployment. Its commit message is "Strengthen Athlete Review report".
   Or open it directly: https://vercel.com/strendexs-projects/strendex-krk1/75yZGSTEZuTTTTu2hiH5Jm7kqPzh
3. Click the **⋯** menu → **Instant Rollback** → confirm.
4. Success: within about a minute, https://www.strendex.fit shows the old site,
   and the Deployments page marks that deployment as the current production.

Leave the database alone after a rollback: the old code works with it because
the 2.0.0 dataset is still active. After an Instant Rollback, Vercel stops
putting new pushes to `main` live automatically until someone promotes a
deployment again. That's a safety feature. Leave it like that and ask Claude.

**4. A payments-only problem: the payments switch, not a rollback.**
To stop sales but keep the new site: Vercel → strendex-krk1 → Settings →
Environment Variables → `BLUEPRINT_CHECKOUT_ENABLED` → Edit → change the value to
`false` → Save. Then redeploy as in step 8.4. The paywall then says "Payment not
available yet", and customers who already paid can still open their
Blueprints.

**5. Once a real customer has bought a Blueprint, rollback is no longer an option.**
The old code can't open a v2 Blueprint or a saved link, so rolling back would
lock that customer out of what they paid for. From that moment, use the payments
switch (rule 4) and fix forward. Your own $5 test purchase in step 9 doesn't
count, because you refund it.

**Never during launch:** don't retire the 2.0.0 dataset, don't delete any rows
(the "ZZ Launch check" results stay; they're private), and don't change
`BLUEPRINT_LINK_SECRET` once it's set.

---

## Step 1. Back up production

**Paste into Terminal:**

```bash
bash ~/strendex-backups/tools/backup.sh
```

**What happens:** it connects to production read-only, saves a full copy,
restores that copy into a temporary database on your Mac and compares every row
and permission. It changes nothing in production.

**Success looks like:**
- An early line like `connected: PostgreSQL 17.x, read_only=on, submissions=NNN, ..., 3.0.0_migration_applied=f`.
  Write down the `submissions=` number: step 2 checks it.
- A line `backup name: strendex-prod-public-2026...Z`. Write it down.
- The **very last line** is exactly `BACKUP COMPLETE AND VERIFIED`.

**If it fails:**
- `Credentials not entered yet`: run
  `python3 ~/strendex-backups/tools/enter-credentials.py` and enter the
  production database login when asked. You'll find it in Supabase → Project
  Settings → Database. Then run the backup again.
- `REFUSING: ...`: it's protecting you (wrong project, not read-only, etc.). Don't
  work around it. Stop. **Needs Claude.**
- Anything else, or the last line isn't `BACKUP COMPLETE AND VERIFIED`: stop.
  Nothing has changed, so you can safely try again another day. **Needs Claude**
  if it fails twice.
- If `3.0.0_migration_applied=t`, the migration is already in production. Skip
  step 2a and go straight to the step 2b check.

---

## Step 2. The 3.0.0 migration, then its read-only check

### 2a. Run the migration

**Copy it (Terminal):**

```bash
pbcopy < ~/strendex-blueprint/migrations/20261216_01_score_version_3.sql
```

**Paste and Run it in the Supabase SQL Editor** (production). Full text: Appendix A.

**What happens:** it adds room for 3.0.0 (a sex column, women's reference
numbers, the new run-time range). It switches nothing over: the site keeps
scoring with 2.0.0. It runs as one transaction and checks production first.

**Success looks like:** `Success. No rows returned`.

**If it fails:** an error, usually starting `ABORT:`. The migration rolled itself
back and **nothing changed**. Don't run the undo file, because there's nothing to
undo. Copy the error into your notes and stop. **Needs Claude.**

### 2b. Read-only check

```bash
pbcopy < ~/strendex-blueprint/migrations/launch/check_3.0.0_migration.sql
```

Paste and Run in a **new** Supabase query. Full text: Appendix B. It changes nothing.

**Success looks like:** one row:
- `verdict`: `OK: the 3.0.0 migration is in place. Nothing has switched over.`
- `total_results`: the same number as `submissions=` from step 1. If a visitor
  saved a score in the meantime, it may be a little higher.
- `results_by_score_version`: no `3.0.0` in the list.

**If it fails** (the verdict starts `PROBLEM`): run the undo file (rollback rule 1,
Appendix C). Expect `UNDONE`. Then stop. The site is unaffected. **Needs Claude.**

---

## Step 3. Create the 3.0.0 draft dataset, check it, activate it

The dataset is the set of reference numbers 3.0.0 scores against: four lists of
20,000 numbers. It's too big to paste comfortably, so a script sends it from
Terminal, using the same saved login as the backup. The numbers are exactly the
ones on staging. The SQL file checks four fingerprints of them before
committing, and the script refuses the file if it has been altered.

### 3a. Create the draft (Terminal)

```bash
bash ~/strendex-blueprint/scripts/launch/create-draft-dataset.sh
```

**Success looks like:**

```
Target checked: PRODUCTION (rgnwrlivldzqeaxhhvet)
Creating the draft (about 30 seconds)...
CREATED DRAFT | <an id> | 2026-12 public data model | draft | f | 21aca01ff4b7d534dadb00519c548877186bcc8dc5be26e386deece7533bd3d9
DRAFT CREATED
```

The last line is `DRAFT CREATED`. A draft changes nothing on the site.

**If it fails** (last line `FAILED`), read the line above it:
- `a 3.0.0 dataset already exists. Do not run this again`: it already worked
  earlier. Go to 3b.
- `the 3.0.0 migration (20261216_01) is not applied yet`: step 2 didn't happen.
  Go back to step 2.
- `The SQL file is not the reviewed one`: the file on your Mac has changed.
  Restore it with
  `git -C ~/strendex-blueprint checkout -- migrations/launch scripts/launch`
  and run 3a again.
- `Production login not saved`: run step 1 first.
- `The saved login does not point at production`: stop. **Needs Claude.**
- A connection error (timeout, "could not connect"): wait a minute and run 3a
  once more. If it fails again, stop for the day. The migration can stay (rule
  2 applies: the site works with it), or remove it with the undo file. **Needs Claude.**

Nothing changes in production when 3a fails.

### 3b. Check the draft (read-only)

```bash
pbcopy < ~/strendex-blueprint/migrations/launch/check_3.0.0_draft_dataset.sql
```

Paste and Run in a new Supabase query. Full text: Appendix D.

**Success looks like:** `verdict`: `OK: the 3.0.0 draft is correct and not active. 2.0.0 is still active.`
`all_datasets` lists the 2.0.0 one as `active frozen` and the 3.0.0 one as `draft`.

**If it fails** (`PROBLEM`): don't activate. Run the undo file (rule 1). It
removes the draft and the migration. Expect `UNDONE`, then stop. **Needs Claude.**

### 3c. Activate it

**This is the point after which the undo file refuses** (rule 2). Only go on if 3b said OK.

```bash
pbcopy < ~/strendex-blueprint/migrations/launch/activate_3.0.0_dataset.sql
```

Paste and Run in a new Supabase query. Full text: Appendix E.

**What happens:** the 3.0.0 dataset is frozen (it can never change again) and
becomes active **next to** the 2.0.0 one. The live site still runs the old code
and keeps scoring with 2.0.0.

**Success looks like:** one row starting `ACTIVATED`. `active_datasets` shows
both `2.0.0 active (...)` and `3.0.0 active (2026-12 public data model)`.

**If it fails:** an error starting `STOPPED, nothing was changed:` followed by the
reason:
- `3.0.0 is already active`: it already worked. Go to step 4.
- `the expected 3.0.0 draft is not there`: go back to 3b.
- `the 2.0.0 dataset is not active`: stop. **Needs Claude.**

---

## Step 4. Confirm the live site (2.0.0) still saves a score

1. Open a **private** browser window and go to https://www.strendex.fit/tool
2. Enter ordinary numbers, for example: bodyweight 180 lb, bench 225, squat
   315, deadlift 405, 5K in 25:00.
3. On the last step (Review), type the display name **`ZZ Launch check`**.
   There is no publish or leaderboard checkbox to look for: rankings are
   closed, so every score is saved privately.
4. Get the score.

**Then check it was saved:**

```bash
pbcopy < ~/strendex-blueprint/migrations/launch/check_launch_score.sql
```

Paste and Run in a new Supabase query. Full text: Appendix F.

**Success looks like:** the top row is `ZZ Launch check` from a minute ago, with
`score_version` = `2.0.0`, `sex` empty (NULL), and `dataset_label` naming the
2.0.0 dataset (not "2026-12 public data model").

**If it fails** (the site shows an error, or no row appears): try once more in a
new private window. If it still fails, stop. **Don't merge.** The old site is
still the only code running. Tests showed it working with 3.0.0 active, so this
would be unexpected. **Needs Claude.**

---

## Step 5. Apply 20261211_01 (saved Blueprint links)

```bash
pbcopy < ~/strendex-blueprint/migrations/20261211_01_blueprint_order_links.sql
```

Paste and Run in a new Supabase query. Full text: Appendix G.

**About the file's first lines:** they say it's applied to staging and not yet
to production, and that this step is where production gets it. The rollback
block below them is all comments: it does nothing when you run the file.

**What happens:** it adds the private table and functions that let a buyer
reopen their Blueprint from a saved link. It runs as one transaction and checks
its own permissions before committing.

**Success looks like:** `Success. No rows returned`.

**Then the read-only check:**

```bash
pbcopy < ~/strendex-blueprint/migrations/launch/check_order_links.sql
```

Success: `verdict`: `OK: saved Blueprint links are in place and private.` Full text: Appendix H.

**If it fails:** an error means nothing changed. A `PROBLEM` verdict after a
successful run is unexpected. Either way, stop and **don't merge**. The live site
is unaffected. **Needs Claude.**

---

## Step 6. Merge to main with payments OFF

### 6.1 Confirm payments are off

Vercel → strendex-krk1 → Settings → Environment Variables → type `CHECKOUT` in
the search box.

**Success looks like:** `BLUEPRINT_CHECKOUT_ENABLED` appears only once, for
**Preview**, and never for **Production**. That was the case on 18 December.
**If one exists for Production:** Edit it, set the value to `false`, Save.

### 6.2 Merge

1. Open https://github.com/strendex/Strendex/compare/main...commercial/blueprint-v2
2. Click **Create pull request**, title it `Launch Blueprint v2`, then
   **Create pull request** again.
3. When the page shows the branch can be merged, click **Merge pull request** →
   **Confirm merge**.
4. **Don't** click "Delete branch".

### 6.3 Wait for production to build

Open https://vercel.com/strendexs-projects/strendex-krk1/deployments. Within a
minute, a new deployment from `main` appears. **Success:** after 2 to 3
minutes it shows **Ready** and is marked **Production** (Current).
**If it shows Error:** production is still the old site, because a failed build
never goes live. Stop. **Needs Claude.**

### 6.4 Health check

Open https://www.strendex.fit/api/health in the browser.

**Success looks like:** exactly `{"status":"ok","database":"ok"}`.
**If it fails** (`"database":"error"`, a 503, or "not found"): wait 1 minute and
reload. If it still fails, do an **Instant Rollback** (rule 3). Then stop.
**Needs Claude.**

### 6.5 A 3.0.0 score saves

1. New private window → https://www.strendex.fit/tool
2. Choose **Male** or **Female**, enter the same numbers as step 4, and choose
   **kg** or **lb**. The example numbers in the boxes should change with the
   unit, for example 125 kg for bench.
3. On the Review step, check that **Sex** is listed and type the display name
   **`ZZ Launch check 3.0`**. There is no publish checkbox, as in step 4. Get
   the score.
4. Run the same check as step 4 (`check_launch_score.sql`, Appendix F):

```bash
pbcopy < ~/strendex-blueprint/migrations/launch/check_launch_score.sql
```

**Success looks like:** the top row is `ZZ Launch check 3.0` with
`score_version` = `3.0.0`, `sex` filled in, and `dataset_label` =
`2026-12 public data model`.

### 6.6 Payments really are off

On the score page, start the Blueprint, answer the questions, and continue to
the paywall. **Success:** the pay button area says **"Payment not available yet"**
and no Stripe page opens.

**If 6.5 or 6.6 fails:** do an **Instant Rollback** (rule 3). Then stop.
**Needs Claude.**

---

## Step 7. UptimeRobot monitor

1. UptimeRobot → **+ New monitor**.
2. Monitor type: **Keyword**.
3. URL: `https://www.strendex.fit/api/health`
4. Keyword: `"database":"ok"` (with the double quotes). Set it to alert when the
   keyword is **not** found.
5. Interval: **5 minutes**. Alert contact: your email.
6. Create.

**Success looks like:** the monitor turns **Up** (green) within about 5 minutes.

**If it fails** (Down): open the URL in your browser. If it shows
`{"status":"ok","database":"ok"}`, the monitor settings are wrong: recheck the
URL and keyword. If the browser shows an error too, treat it like a failed 6.4.

---

## Step 8. Vercel Pro, spend limit, the two variables, redeploy

### 8.1 Upgrade to Pro

Vercel → team **strendexs-projects** → Settings → Billing → **Upgrade to Pro**.
Pro is required for a site that sells things. **Success:** Billing shows the Pro
plan.

### 8.2 Spend limit

Settings → Billing → **Spend Management** → turn it on and set the monthly
amount you're comfortable with. Turn on the email alerts.
**Know this before saving:** if you also tick the option to **pause projects**
when the amount is reached, the whole site goes offline at that point. Without
it you only get emails. **Success:** Spend Management shows your amount and is On.

### 8.3 Add the two variables (Production only)

Vercel → strendex-krk1 → Settings → Environment Variables → **Add New**, twice.

**`BLUEPRINT_LINK_SECRET`.** Make a new random value with Terminal. This copies
it to your clipboard and prints nothing:

```bash
openssl rand -base64 48 | pbcopy
```

- Key: `BLUEPRINT_LINK_SECRET`
- Value: Cmd+V
- Environments: **Production** only (untick Preview and Development)
- Sensitive: **on**
- Save. Also keep a copy in your password manager.
- **Never change or delete it later.** Every saved link a customer has would
  stop working.

**`BLUEPRINT_CHECKOUT_ENABLED`**
- Key: `BLUEPRINT_CHECKOUT_ENABLED`
- Value: `true` (lowercase, nothing else)
- Environments: **Production** only
- Save.

**Success looks like:** the list shows both keys with **Production**. The other
payment settings were already there on 18 December: `STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SECRET`, `BLUEPRINT_SITE_ORIGIN`, `BLUEPRINT_GENERATION_ENABLED`,
`BLUEPRINT_OPENAI_API_KEY`, `ATHLETE_REVIEW_DAILY_CAP` and `CRON_SECRET`.
Check they're still listed for Production.

### 8.4 Redeploy (variables only apply to a new deployment)

Deployments → the top deployment marked **Production** → **⋯** → **Redeploy** → **Redeploy**.

**Success looks like:** a new deployment becomes **Ready** and Current
(2 to 3 minutes). https://www.strendex.fit/api/health still shows
`{"status":"ok","database":"ok"}`.

**If it fails:** if the build shows Error, the previous deployment stays live
with payments off, so nothing is broken. Try Redeploy once more. If health fails
after a Ready redeploy, set `BLUEPRINT_CHECKOUT_ENABLED` to `false` and redeploy
(rule 4). If health still fails, do an Instant Rollback (rule 3; no customer has
bought yet).

---

## Step 9. Real $5 purchase, refund it, check PostHog

### 9.1 Buy

1. New private window → https://www.strendex.fit/tool → get a score (any name).
2. Click through to the Blueprint, answer the questions, check your answers,
   and continue to the paywall. The pay button should now open **Stripe**.
3. Pay $5 with your own card.
   - **About the cost:** when you refund in 9.2, Stripe may keep its processing
     fee. This test can cost you around 45 cents. That's expected, not a fault.
4. You come back to Strendex. Your Blueprint builds within about a minute and
   shows the plan, plus a saved link box. Copy the saved link into your notes.

**Success looks like:** the Blueprint appears, and Stripe (Live) → Payments shows
**$5.00 Succeeded**.

**Then check that the AI wrote the text.** A template Blueprint looks normal,
so check the database. Paste and Run in a new Supabase query (production). It
changes nothing:

```sql
select status, model, report #>> '{meta,aiTextSource}' as text_source, output_tokens
from public.blueprint_reports order by created_at desc limit 1;
```

Success: `status` is `complete` and `text_source` is `model`. If `text_source`
is `template`, the customer still gets a full plan, but the AI didn't write
its text. Test the key again ("Check the production OpenAI key" in Before you
start). If the key gives `200`, look in Vercel → Logs for `ai_text_template`,
which says why. **Needs Claude.** Payments can stay on.

**If it fails:**
- The pay button still says "Payment not available yet": step 8.3 or 8.4 didn't
  take effect. Check the variable is exactly `true` for Production, then redeploy.
- Stripe opens but the page says something is wrong: don't pay. Turn payments off
  (rule 4). **Needs Claude.**
- You paid but the Blueprint never appears (wait 5 minutes and refresh):
  - Look at Stripe → Developers → Webhooks → the endpoint
    `https://www.strendex.fit/api/stripe/webhook`. Recent deliveries should be green.
  - Turn payments off (rule 4) and refund yourself (9.2).
  - **Needs Claude.** Rollback is still allowed, because no real customer has bought.

### 9.2 Refund yourself

Stripe (Live) → Payments → the $5.00 payment → **Refund** → full amount → reason
"Requested by customer" → Refund.

**Success looks like:** the payment shows **Refunded**. Within a minute or two,
reloading your Blueprint page (or opening the saved link) shows
**"This Blueprint isn't available. Its payment was refunded or disputed."**
That's correct: a refunded order loses access.

**If it fails** (the Blueprint still shows after 10 minutes): Stripe → Developers
→ Webhooks: look for a failed `charge.refunded` delivery. The refund itself is
done either way. Note it down. **Needs Claude** (it's not urgent).

### 9.3 Check the PostHog funnel

PostHog → **Activity** (the live events list). Filter to the last hour, and to
your own session if you can. You should find these events, in this order:

1. `calculator_step_completed` (steps 1 to 4)
2. `calculator_score_submitted`
3. `athlete_review_result_viewed`
4. `athlete_review_cta_clicked`
5. `athlete_review_started`
6. `athlete_review_step_completed` (steps 1 to 4)
7. `athlete_review_answers_reviewed`
8. `athlete_review_generation_started`
9. `athlete_review_generated` (with `score_band`, a range like `60-69`, and
   `primary_scenario_id`)

**Also check the privacy fix:** filter to the **Autocapture** event on pages
containing `athlete-review`. You should see clicks like Continue, Back or the
pay button, but **never** an answer such as "Injury or movement limitation",
"Under 16" or "Gym or equipment access", and never the tick-box sentences.

**Success looks like:** all nine events are present, and no answers show up in
autocapture.
**If it fails:** analytics never affects customers. Note which events are
missing. **Needs Claude** (not urgent).

---

### 9.4 Submit the PostHog deletion request (yours to do, not Claude's)

**Why now:** until step 6, the live questionnaire let PostHog record the words
on the buttons people clicked. Those words include answers like "Injury or
movement limitation" and "Under 16". From step 6 the fix is live, so no new
answers are recorded. Deleting the old ones now means they won't come back.

**Who:** you. It needs a PostHog organization admin or owner, and it can't be
undone. Do it after 9.3, because 9.3 looks at these same events.

1. PostHog → **Settings** → **Project** → **Danger zone** → **Deletion requests** →
   **New deletion request**.
2. Paste this query exactly. It selects every autocaptured click on the
   Blueprint pages (any address starting `/athlete-review`), and nothing else:

```sql
SELECT uuid
FROM events
WHERE event = '$autocapture'
  AND properties.$pathname LIKE '/athlete-review%'
  AND timestamp >= toDateTime('2025-01-01 00:00:00')
  AND timestamp < now()
```

3. Click **Run** to see the rows. Then click **Check matching events**.
4. **Expected count: a little over 267.** On 18 December 2026 the query matched
   267 events, from 18 July to 17 December 2026. Three of them visibly held
   "injury", "Under 16", "equipment" or "guardian" text. By launch day it will
   also include any visitors' clicks since then, and your own clicks from steps
   6 and 9 (Continue, Back, the pay button). Those are harmless and fine to
   delete too.
   - If it shows **0**, or far fewer than 267, **don't submit**: the query was
     pasted wrongly. Paste it again.
   - If it shows **thousands**, don't submit. Note the number down: something
     else is matching. **Needs Claude** (not urgent).
5. Type `delete events` to confirm, then click **Submit deletion request**.

**What survives:** only `$autocapture` events are deleted. Step completion
(`athlete_review_step_completed`: 41 events on 18 December), every other
Blueprint and calculator event (`calculator_step_completed`,
`athlete_review_started`, `athlete_review_answers_reviewed`,
`athlete_review_generated`, and the rest) and page views are kept. Your funnel
numbers don't change.

**Success looks like:** the request is listed as **In review**. PostHog reviews
it, then deletes the events in a weekend batch. Over the next week or two the
status moves to **Approved**, then **Selecting events**, then **Queued for
deletion**, then **Completed**. Check back once a week.

**If it fails:** if the status becomes **Failed**, contact PostHog support. Give
project ID **340661**, the query above, and the count from step 4. Nothing else
on the site depends on this.

---

## You're live

- Leave the UptimeRobot monitor running.
- Keep your notes file.
- The 2.0.0 dataset stays active for now. Retiring it is a separate, later step:
  don't do it today.

### Don't post on social yet

**Don't post anything on social media until email capture exists.** Email
capture is a separate build. It's not part of this runbook, and nothing here
sets it up. It also fixes the lost-link problem the independent review found:
today a buyer's only way back to their Blueprint is the browser they bought in,
or the saved link. Strendex stores no email address with an order, so someone
who loses both can't get back to the plan they paid for. Until that build is
done, keep launch traffic small and personal.

---

## Appendices: the full SQL

Each appendix is the complete file named in its title, exactly as it is in the
repo. Prefer the `pbcopy` commands above. Use these only if you can't.

The one file not printed here is `migrations/launch/create_3.0.0_draft_dataset.sql`
(step 3a). It's four lists of 20,000 numbers, about 560 KB, so it's sent by the
step 3a script instead. Its SHA-256 fingerprint is
`e1aacc8a1ede59dda3a1adf3e915f2ec3651765763462fad069f3b58abd0d910`, and the script checks it before sending anything.

### Appendix A. Step 2a: the 3.0.0 migration

`migrations/20261216_01_score_version_3.sql`

<!-- file: migrations/20261216_01_score_version_3.sql -->
```sql
-- =============================================================================
-- 20261216_01 — Make room for score version 3.0.0        (FORWARD MIGRATION)
-- =============================================================================
--
-- Applied to staging (rnifjhxnxopyrueakxpz) on 2026-12-17. NOT applied to
-- production: the owner runs it there. Tested on a throwaway local Postgres: tests/sql/run-score-v3.sh.
--
-- Nothing switches over when this runs. The site keeps scoring with 2.0.0, and
-- every stored result, dataset and order stays exactly as it is.
--
-- WHAT 3.0.0 NEEDS
--   * Sex, because it ranks within sex. Rows saved before it stay NULL.
--   * Two more reference arrays, for women. The existing two hold men's values
--     in a 3.0.0 dataset.
--   * Run times stored as 5K seconds (600-6600), not half-marathon seconds.
--   * A dataset kind that says the group is a model built from public data.
--   * Blueprint order snapshots with sex in them (schema version 2).
--
-- WHAT CHANGES
--   scoring_dataset_versions   kind also allows 'modelled_public'; columns
--                              strength_reference_female and
--                              endurance_reference_female; their checks; the
--                              guard function also protects them once frozen.
--   submissions                column sex; dataset_kind also allows
--                              'modelled_public'; the two run-seconds checks
--                              depend on score_version (2.0.0's are unchanged).
--   score_result_insert        also stores sex when it is sent.
--   blueprint_order_snapshots  schema_version may be 1 or 2.
--
-- APPLY ORDER
--   This file first. The code now live works before and after it. Then, when
--   3.0.0 is approved to go live:
--     1. scripts/createModelledDatasetVersion.ts creates the draft dataset.
--     2. Activate it (2.0.0's dataset can stay active at the same time: only
--        one dataset PER score version may be active):
--          UPDATE public.scoring_dataset_versions
--             SET frozen = true, lifecycle = 'active'
--           WHERE score_version = '3.0.0' AND lifecycle = 'draft'
--             AND dataset_hash = '<hash the script printed>';
--     3. Deploy the code that sets SCORE_VERSION to 3.0.0.
--     4. Once that is verified, retire the old dataset. It is kept, not deleted,
--        because old results and paid Blueprints are rebuilt from it:
--          UPDATE public.scoring_dataset_versions
--             SET lifecycle = 'retired'
--           WHERE score_version = '2.0.0' AND label = '2026-10 provisional legacy'
--             AND lifecycle = 'active';
--
-- PRIVACY
--   sex is personal data. Section 0 stops if the public roles can read
--   submissions (they lost that in 20260929_03).
--
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 0. Preconditions. Read-only. Any surprise stops the migration.
-- -----------------------------------------------------------------------------

DO $pre$
DECLARE
  v record;
  v_def text;
BEGIN
  FOR v IN
    SELECT * FROM (VALUES
      ('public.scoring_dataset_versions', 'scoring_dataset_versions_kind_valid', 'legacy_mixed_provisional'),
      ('public.submissions', 'submissions_dataset_kind_valid', 'legacy_mixed_provisional'),
      ('public.submissions', 'submissions_canonical_endurance_range', 'canonical_endurance_seconds >= \(?3151[^0-9].*canonical_endurance_seconds <= \(?28800[^0-9]'),
      ('public.submissions', 'endurance_seconds_range', 'endurance_seconds >= \(?2400[^0-9].*endurance_seconds <= \(?28800[^0-9]'),
      ('public.blueprint_order_snapshots', 'blueprint_order_snapshots_schema_version_check', 'schema_version = 1\)')
    ) AS t(tbl, name, expected)
  LOOP
    SELECT pg_get_constraintdef(oid) INTO v_def
    FROM pg_constraint
    WHERE conname = v.name AND conrelid = to_regclass(v.tbl) AND contype = 'c';
    IF v_def IS NULL THEN
      RAISE EXCEPTION 'ABORT: CHECK % not found on %. It may exist under another name. Inspect before running.', v.name, v.tbl;
    END IF;
    IF v_def !~ v.expected OR v_def ~ 'modelled_public' THEN
      RAISE EXCEPTION 'ABORT: % is not the expected definition. Live definition: %', v.name, v_def;
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND ((table_name = 'submissions' AND column_name = 'sex')
        OR (table_name = 'scoring_dataset_versions' AND column_name LIKE '%\_reference\_female'))
  ) THEN
    RAISE EXCEPTION 'ABORT: a column this migration adds already exists. Inspect it rather than adopting it.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.submissions WHERE score_version = '3.0.0')
     OR EXISTS (SELECT 1 FROM public.scoring_dataset_versions WHERE score_version = '3.0.0') THEN
    RAISE EXCEPTION 'ABORT: rows for score version 3.0.0 already exist.';
  END IF;

  IF to_regprocedure('public.score_result_insert(jsonb)') IS NULL THEN
    RAISE EXCEPTION 'ABORT: score_result_insert(jsonb) not found.';
  END IF;

  IF has_table_privilege('anon', 'public.submissions', 'SELECT')
     OR has_table_privilege('authenticated', 'public.submissions', 'SELECT') THEN
    RAISE EXCEPTION 'ABORT: a public role can read submissions, so sex would be public. Apply 20260929_03 first.';
  END IF;
END $pre$;

-- -----------------------------------------------------------------------------
-- 1. Reference datasets
-- -----------------------------------------------------------------------------

ALTER TABLE public.scoring_dataset_versions
  ADD COLUMN strength_reference_female  double precision[],
  ADD COLUMN endurance_reference_female double precision[];

ALTER TABLE public.scoring_dataset_versions
  DROP CONSTRAINT scoring_dataset_versions_kind_valid;
ALTER TABLE public.scoring_dataset_versions
  ADD CONSTRAINT scoring_dataset_versions_kind_valid
  CHECK (kind IN ('observed', 'legacy_mixed_provisional', 'modelled_public'));

-- Split by sex in 3.0.0, never in 2.0.0. cardinality, not array_length: it is 0
-- for an empty array, where array_length is NULL and would pass.
ALTER TABLE public.scoring_dataset_versions
  ADD CONSTRAINT scoring_dataset_versions_female_by_version CHECK (
    CASE
      WHEN score_version = '2.0.0' THEN
        strength_reference_female IS NULL AND endurance_reference_female IS NULL
      WHEN score_version = '3.0.0' THEN
        strength_reference_female IS NOT NULL AND endurance_reference_female IS NOT NULL
      ELSE (strength_reference_female IS NULL) = (endurance_reference_female IS NULL)
    END
  ),
  ADD CONSTRAINT scoring_dataset_versions_female_valid CHECK (
    strength_reference_female IS NULL
    OR (
      cardinality(strength_reference_female) = eligible_sample_size
      AND cardinality(endurance_reference_female) = eligible_sample_size
      AND array_position(strength_reference_female, NULL) IS NULL
      AND array_position(endurance_reference_female, NULL) IS NULL
      AND 0 <= ALL (strength_reference_female) AND 100 >= ALL (strength_reference_female)
      AND 0 <= ALL (endurance_reference_female) AND 100 >= ALL (endurance_reference_female)
    )
  );

-- The text of 20260802_01 with the two new columns added to the frozen list.
CREATE OR REPLACE FUNCTION public.scoring_dataset_versions_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.frozen OR OLD.lifecycle <> 'draft' THEN
      RAISE EXCEPTION 'scoring dataset version % is immutable and cannot be deleted', OLD.id
        USING ERRCODE = '2F004';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.frozen THEN
    IF NEW.id                  IS DISTINCT FROM OLD.id
       OR NEW.label            IS DISTINCT FROM OLD.label
       OR NEW.kind             IS DISTINCT FROM OLD.kind
       OR NEW.score_version    IS DISTINCT FROM OLD.score_version
       OR NEW.strength_reference  IS DISTINCT FROM OLD.strength_reference
       OR NEW.endurance_reference IS DISTINCT FROM OLD.endurance_reference
       OR NEW.strength_reference_female  IS DISTINCT FROM OLD.strength_reference_female
       OR NEW.endurance_reference_female IS DISTINCT FROM OLD.endurance_reference_female
       OR NEW.eligible_sample_size IS DISTINCT FROM OLD.eligible_sample_size
       OR NEW.source_counts    IS DISTINCT FROM OLD.source_counts
       OR NEW.dataset_hash     IS DISTINCT FROM OLD.dataset_hash
       OR NEW.confidence       IS DISTINCT FROM OLD.confidence
       OR NEW.created_at       IS DISTINCT FROM OLD.created_at
       OR NEW.frozen           IS DISTINCT FROM OLD.frozen
    THEN
      RAISE EXCEPTION 'scoring dataset version % is frozen; only lifecycle transitions are allowed', OLD.id
        USING ERRCODE = '2F004';
    END IF;
  END IF;

  -- Lifecycle may only move forward: draft -> active -> retired.
  IF OLD.lifecycle = 'retired' AND NEW.lifecycle <> 'retired' THEN
    RAISE EXCEPTION 'retired scoring dataset version % cannot be reactivated', OLD.id
      USING ERRCODE = '2F004';
  END IF;
  IF OLD.lifecycle = 'active' AND NEW.lifecycle = 'draft' THEN
    RAISE EXCEPTION 'active scoring dataset version % cannot return to draft', OLD.id
      USING ERRCODE = '2F004';
  END IF;

  IF NEW.lifecycle = 'active' AND NEW.activated_at IS NULL THEN
    NEW.activated_at := now();
  END IF;
  IF NEW.lifecycle = 'retired' AND NEW.retired_at IS NULL THEN
    NEW.retired_at := now();
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON COLUMN public.scoring_dataset_versions.strength_reference_female IS
  'Women''s values when results are ranked within sex (3.0.0); strength_reference then holds men''s. NULL for 2.0.0, which had one group.';
COMMENT ON COLUMN public.scoring_dataset_versions.kind IS
  'observed = governed approved public results. legacy_mixed_provisional = pre-governance rows of unknown real/simulated origin; must be disclosed, never presented as verified. modelled_public = built from public competition results and published studies (scripts/scoring-dataset); not a list of Strendex users and never presented as one.';
COMMENT ON COLUMN public.scoring_dataset_versions.dataset_hash IS
  'SHA-256 of buildDatasetHashPayload() in lib/scoring/core/hashing.ts: score version, dataset kind, eligible sample size, and every reference array sorted ascending. Re-verified on every load.';

-- -----------------------------------------------------------------------------
-- 2. Results
-- -----------------------------------------------------------------------------

ALTER TABLE public.submissions ADD COLUMN sex text;

ALTER TABLE public.submissions
  ADD CONSTRAINT submissions_sex_valid
  CHECK (sex IS NULL OR sex IN ('male', 'female')) NOT VALID,
  ADD CONSTRAINT submissions_sex_by_version
  CHECK (score_version IS DISTINCT FROM '3.0.0' OR sex IS NOT NULL) NOT VALID;

ALTER TABLE public.submissions DROP CONSTRAINT submissions_dataset_kind_valid;
ALTER TABLE public.submissions
  ADD CONSTRAINT submissions_dataset_kind_valid CHECK (
    dataset_kind IS NULL
    OR dataset_kind IN ('observed', 'legacy_mixed_provisional', 'modelled_public')
  ) NOT VALID;

-- Both columns receive the same number. 3.0.0 stores 5K seconds; the range is
-- the endurance scale itself (FIVE_K_SECONDS_V3 in lib/scoring/core/v3/endurance.ts).
ALTER TABLE public.submissions DROP CONSTRAINT submissions_canonical_endurance_range;
ALTER TABLE public.submissions
  ADD CONSTRAINT submissions_canonical_endurance_range CHECK (
    canonical_endurance_seconds IS NULL
    OR CASE
         WHEN score_version = '3.0.0' THEN canonical_endurance_seconds BETWEEN 600 AND 6600
         ELSE canonical_endurance_seconds BETWEEN 3151 AND 28800
       END
  ) NOT VALID;

ALTER TABLE public.submissions DROP CONSTRAINT endurance_seconds_range;
ALTER TABLE public.submissions
  ADD CONSTRAINT endurance_seconds_range CHECK (
    endurance_seconds IS NULL
    OR CASE
         WHEN score_version = '3.0.0' THEN endurance_seconds BETWEEN 600 AND 6600
         ELSE endurance_seconds BETWEEN 2400 AND 28800
       END
  ) NOT VALID;

ALTER TABLE public.submissions VALIDATE CONSTRAINT submissions_sex_valid;
ALTER TABLE public.submissions VALIDATE CONSTRAINT submissions_sex_by_version;
ALTER TABLE public.submissions VALIDATE CONSTRAINT submissions_dataset_kind_valid;
ALTER TABLE public.submissions VALIDATE CONSTRAINT submissions_canonical_endurance_range;
ALTER TABLE public.submissions VALIDATE CONSTRAINT endurance_seconds_range;

COMMENT ON COLUMN public.submissions.sex IS
  'male or female, as the athlete entered it, so they are ranked within sex. Required from score version 3.0.0. NULL on every earlier row: it was never asked, and is never guessed.';
COMMENT ON COLUMN public.submissions.canonical_endurance_seconds IS
  'The run converted by the server to one distance: half-marathon seconds in 2.0.0 (3151-28800), 5K seconds in 3.0.0 (600-6600). Never compare the two.';
COMMENT ON COLUMN public.submissions.endurance_seconds IS
  'The same number as canonical_endurance_seconds, not the entered time. Unit depends on score_version.';

-- -----------------------------------------------------------------------------
-- 3. Saving a result. The text of 20260924_02 plus sex. CREATE OR REPLACE keeps
--    the existing grants; they are repeated so the state is explicit.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.score_result_insert(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key         text := p_payload->>'idempotency_key';
  v_fingerprint text := p_payload->>'request_fingerprint';
  v_row         public.submissions%ROWTYPE;
  v_attempt     integer := 0;
  v_replayed    boolean := false;
BEGIN
  IF v_key IS NULL OR char_length(v_key) < 8 THEN
    RAISE EXCEPTION 'idempotency_key is required' USING ERRCODE = '22023';
  END IF;

  IF v_fingerprint IS NULL OR v_fingerprint !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'request_fingerprint must be 64 lowercase hex characters'
      USING ERRCODE = '22023';
  END IF;

  -- Bounded loop: under READ COMMITTED a concurrent, not-yet-committed insert
  -- makes DO NOTHING skip AND the follow-up SELECT miss. Retry a few times
  -- rather than returning a false "not found".
  LOOP
    v_attempt := v_attempt + 1;

    INSERT INTO public.submissions (
      athlete_name,
      sex,
      bodyweight,
      bench,
      squat,
      deadlift,
      endurance_seconds,
      total_lift,
      strength_ratio,
      strength_index,
      endurance_index,
      strength_percentile,
      endurance_percentile,
      hq_score,
      rank,
      tier,
      archetype,
      status,
      public_result_id,
      score_version,
      dataset_version_id,
      calculated_at,
      idempotency_key,
      visibility,
      provenance,
      verification_status,
      original_unit_system,
      original_run_distance,
      original_run_seconds,
      original_bodyweight,
      original_bench,
      original_squat,
      original_deadlift,
      canonical_endurance_seconds,
      dataset_sample_size,
      dataset_confidence,
      dataset_label,
      dataset_kind,
      request_fingerprint
    )
    VALUES (
      p_payload->>'athlete_name',
      p_payload->>'sex',             -- NULL for a version that does not ask
      (p_payload->>'bodyweight')::double precision,
      (p_payload->>'bench')::double precision,
      (p_payload->>'squat')::double precision,
      (p_payload->>'deadlift')::double precision,
      (p_payload->>'endurance_seconds')::integer,
      (p_payload->>'total_lift')::double precision,
      (p_payload->>'strength_ratio')::double precision,
      (p_payload->>'strength_index')::double precision,
      (p_payload->>'endurance_index')::double precision,
      (p_payload->>'strength_percentile')::double precision,
      (p_payload->>'endurance_percentile')::double precision,
      (p_payload->>'hq_score')::double precision,
      p_payload->>'tier',            -- legacy `rank` column holds the tier string
      p_payload->>'tier',
      p_payload->>'archetype',
      p_payload->>'status',
      p_payload->>'public_result_id',
      p_payload->>'score_version',
      (p_payload->>'dataset_version_id')::uuid,
      COALESCE((p_payload->>'calculated_at')::timestamptz, now()),
      v_key,
      p_payload->>'visibility',
      p_payload->>'provenance',
      p_payload->>'verification_status',
      p_payload->>'original_unit_system',
      p_payload->>'original_run_distance',
      (p_payload->>'original_run_seconds')::integer,
      -- Stored in original_unit_system, NOT converted. double precision is
      -- binary64, so the validated JavaScript number survives the round trip
      -- unchanged; no rounding happens on either side of this cast.
      (p_payload->>'original_bodyweight')::double precision,
      (p_payload->>'original_bench')::double precision,
      (p_payload->>'original_squat')::double precision,
      (p_payload->>'original_deadlift')::double precision,
      (p_payload->>'canonical_endurance_seconds')::integer,
      (p_payload->>'dataset_sample_size')::integer,
      p_payload->>'dataset_confidence',
      p_payload->>'dataset_label',
      p_payload->>'dataset_kind',
      v_fingerprint
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING * INTO v_row;

    IF FOUND THEN
      EXIT;
    END IF;

    -- The key already exists (or a concurrent insert has not committed yet).
    SELECT * INTO v_row
    FROM public.submissions
    WHERE idempotency_key = v_key;

    IF FOUND THEN
      -- A retry must describe the SAME submission. If it does not, the caller
      -- reused someone's key for different inputs: refuse, and leave the stored
      -- row exactly as it is. No UPDATE happens anywhere in this function.
      IF v_row.request_fingerprint IS DISTINCT FROM v_fingerprint THEN
        RAISE EXCEPTION
          'STRENDEX_IDEMPOTENCY_CONFLICT: idempotency key reused with different request inputs'
          USING ERRCODE = 'P0409';
      END IF;

      v_replayed := true;
      EXIT;
    END IF;

    IF v_attempt >= 3 THEN
      RAISE EXCEPTION 'score_result_insert could not persist or locate the result'
        USING ERRCODE = 'P0002';
    END IF;

    PERFORM pg_sleep(0.05);
  END LOOP;

  RETURN jsonb_build_object(
    'replayed',                    v_replayed,
    'public_result_id',            v_row.public_result_id,
    'created_at',                  v_row.created_at,
    'calculated_at',               v_row.calculated_at,
    'athlete_name',                v_row.athlete_name,
    'hq_score',                    v_row.hq_score,
    'strength_index',              v_row.strength_index,
    'endurance_index',             v_row.endurance_index,
    'strength_percentile',         v_row.strength_percentile,
    'endurance_percentile',        v_row.endurance_percentile,
    'tier',                        v_row.tier,
    'archetype',                   v_row.archetype,
    'status',                      v_row.status,
    'visibility',                  v_row.visibility,
    'provenance',                  v_row.provenance,
    'verification_status',         v_row.verification_status,
    'score_version',               v_row.score_version,
    'dataset_version_id',          v_row.dataset_version_id,
    'dataset_sample_size',         v_row.dataset_sample_size,
    'dataset_confidence',          v_row.dataset_confidence,
    'dataset_label',               v_row.dataset_label,
    'dataset_kind',                v_row.dataset_kind,
    'canonical_endurance_seconds', v_row.canonical_endurance_seconds,
    -- Returned from the SAVED row so the caller verifies what Postgres actually
    -- stored rather than what it tried to write. On a replay these are the
    -- ORIGINAL row's values. parsePersistedResult reads them back; they
    -- deliberately never reach CanonicalResultView or a browser.
    'original_unit_system',        v_row.original_unit_system,
    'original_bodyweight',         v_row.original_bodyweight,
    'original_bench',              v_row.original_bench,
    'original_squat',              v_row.original_squat,
    'original_deadlift',           v_row.original_deadlift
  );
END;
$$;

REVOKE ALL ON FUNCTION public.score_result_insert(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.score_result_insert(jsonb) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.score_result_insert(jsonb) TO service_role;

-- -----------------------------------------------------------------------------
-- 4. Blueprint orders: a snapshot that carries sex is schema version 2. Stored
--    snapshots stay version 1 and stay readable.
-- -----------------------------------------------------------------------------

ALTER TABLE public.blueprint_order_snapshots
  DROP CONSTRAINT blueprint_order_snapshots_schema_version_check;
ALTER TABLE public.blueprint_order_snapshots
  ADD CONSTRAINT blueprint_order_snapshots_schema_version_check
  CHECK (
    schema_version = CASE WHEN snapshot #> '{benchmark,sex}' IS NULL THEN 1 ELSE 2 END
  );

COMMIT;

-- =============================================================================
-- 5. READ-ONLY CHECK — run after applying
-- =============================================================================
-- SELECT conrelid::regclass, conname, convalidated, pg_get_constraintdef(oid)
--   FROM pg_constraint
--  WHERE conname IN ('scoring_dataset_versions_kind_valid', 'scoring_dataset_versions_female_by_version',
--        'scoring_dataset_versions_female_valid', 'submissions_sex_valid', 'submissions_sex_by_version',
--        'submissions_dataset_kind_valid', 'submissions_canonical_endurance_range', 'endurance_seconds_range',
--        'blueprint_order_snapshots_schema_version_check')
--  ORDER BY 1, 2;
-- Expect nine rows, all convalidated = true.
--
-- SELECT score_version, count(*), count(sex) FROM public.submissions GROUP BY 1;
-- Expect the same counts as before, and 0 in the last column.

-- =============================================================================
-- 6. UNDO
-- =============================================================================
-- Before the 3.0.0 dataset is activated: run the whole of
-- migrations/undo/20261216_01_score_version_3_undo.sql. It refuses otherwise.
-- After that: leave this migration in place and roll the site back instead.
-- The 2.0.0 code works with it, as long as 2.0.0's dataset is still active.
```
<!-- end file -->

### Appendix B. Step 2b: check the migration (read-only)

`migrations/launch/check_3.0.0_migration.sql`

<!-- file: migrations/launch/check_3.0.0_migration.sql -->
```sql
-- LAUNCH STEP 2b. READ-ONLY: changes nothing. Run after the 3.0.0 migration.
-- One row. Success: verdict starts "OK". The same checks as section 5 of
-- migrations/20261216_01_score_version_3.sql, folded into one answer.
SELECT
  CASE
    WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns
                      WHERE table_schema = 'public' AND table_name = 'submissions' AND column_name = 'sex')
      THEN 'PROBLEM: the 3.0.0 migration is not applied (no sex column).'
    WHEN (SELECT count(*) FROM pg_constraint c
           WHERE c.convalidated
             AND (c.conrelid::regclass::text, c.conname) IN (
               ('scoring_dataset_versions', 'scoring_dataset_versions_kind_valid'),
               ('scoring_dataset_versions', 'scoring_dataset_versions_female_by_version'),
               ('scoring_dataset_versions', 'scoring_dataset_versions_female_valid'),
               ('submissions', 'submissions_sex_valid'),
               ('submissions', 'submissions_sex_by_version'),
               ('submissions', 'submissions_dataset_kind_valid'),
               ('submissions', 'submissions_canonical_endurance_range'),
               ('submissions', 'endurance_seconds_range'),
               ('blueprint_order_snapshots', 'blueprint_order_snapshots_schema_version_check'))) <> 9
      THEN 'PROBLEM: not all nine 3.0.0 rules are in place and checked.'
    WHEN EXISTS (SELECT 1 FROM public.submissions s WHERE to_jsonb(s) ->> 'sex' IS NOT NULL OR s.score_version = '3.0.0')
      THEN 'PROBLEM: some saved results already hold a sex or use 3.0.0. Nothing should yet.'
    ELSE 'OK: the 3.0.0 migration is in place. Nothing has switched over.'
  END AS verdict,
  (SELECT count(*) FROM public.submissions) AS total_results,
  (SELECT string_agg(coalesce(score_version, 'none') || ': ' || n, ', ' ORDER BY score_version)
     FROM (SELECT score_version, count(*) AS n FROM public.submissions GROUP BY 1) v) AS results_by_score_version;
```
<!-- end file -->

### Appendix C. Rollback rule 1: undo the 3.0.0 migration

`migrations/undo/20261216_01_score_version_3_undo.sql`

<!-- file: migrations/undo/20261216_01_score_version_3_undo.sql -->
```sql
-- =============================================================================
-- UNDO of 20261216_01 (score version 3.0.0)
-- =============================================================================
--
-- WHEN TO USE IT
--   The migration finished, but the 3.0.0 dataset has NOT been activated.
--   A 3.0.0 draft dataset may exist; this deletes it.
--
-- WHEN NOT TO
--   * The migration failed partway: there is nothing to undo, it rolled itself back.
--   * The 3.0.0 dataset is active: this refuses. Roll the site back on Vercel and
--     leave the database alone; 2.0.0 works with the migration in place.
--
-- HOW
--   Paste the WHOLE file into the Supabase SQL Editor and run it once. It is one
--   transaction: it either does everything or changes nothing.
--   * Success: one row, starting "UNDONE", saying what was done.
--   * Refusal: an error starting "STOPPED, nothing was changed", saying why.
--
-- The two functions below are copied unchanged from 20260924_02 and 20260802_01,
-- and checked against production's fingerprints before anything is committed.
-- Tested by tests/sql/run-score-v3.sh.
-- =============================================================================

BEGIN;

-- Waits at most 10 seconds for running requests, then stops rather than hang.
SET LOCAL lock_timeout = '10s';

DO $check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'submissions' AND column_name = 'sex'
  ) THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: the 3.0.0 migration is not in this database, so there is nothing to undo.';
  END IF;
END $check$;

-- Nothing may be saved or activated between the checks and the end.
LOCK TABLE public.submissions, public.scoring_dataset_versions, public.blueprint_order_snapshots
  IN ACCESS EXCLUSIVE MODE;

DO $check$
DECLARE
  n integer;
BEGIN
  IF EXISTS (SELECT 1 FROM public.scoring_dataset_versions WHERE score_version = '3.0.0' AND lifecycle = 'active') THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: the 3.0.0 dataset is ACTIVE. Keep the migration. If the new site has a problem, roll the site back on Vercel instead.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.scoring_dataset_versions WHERE score_version = '3.0.0' AND (lifecycle <> 'draft' OR frozen)) THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: a 3.0.0 dataset has already been frozen or retired. Keep the migration.';
  END IF;
  SELECT count(*) INTO n FROM public.submissions WHERE score_version = '3.0.0' OR sex IS NOT NULL;
  IF n > 0 THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: % saved result(s) already use 3.0.0 or hold a sex. Keep the migration.', n;
  END IF;
  SELECT count(*) INTO n FROM public.blueprint_order_snapshots WHERE schema_version <> 1;
  IF n > 0 THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: % Blueprint order(s) already use the 3.0.0 format. Keep the migration.', n;
  END IF;

  DELETE FROM public.scoring_dataset_versions WHERE score_version = '3.0.0' AND lifecycle = 'draft';
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('strendex.undo_drafts_deleted', n::text, false);
END $check$;

-- Rules, as they were.
ALTER TABLE public.blueprint_order_snapshots
  DROP CONSTRAINT blueprint_order_snapshots_schema_version_check,
  ADD CONSTRAINT blueprint_order_snapshots_schema_version_check CHECK (schema_version = 1);

ALTER TABLE public.submissions
  DROP CONSTRAINT endurance_seconds_range,
  DROP CONSTRAINT submissions_canonical_endurance_range,
  DROP CONSTRAINT submissions_dataset_kind_valid,
  DROP CONSTRAINT submissions_sex_by_version,
  DROP CONSTRAINT submissions_sex_valid;
ALTER TABLE public.submissions
  ADD CONSTRAINT endurance_seconds_range
    CHECK (endurance_seconds IS NULL OR (endurance_seconds >= 2400 AND endurance_seconds <= 28800)),
  ADD CONSTRAINT submissions_canonical_endurance_range
    CHECK (canonical_endurance_seconds IS NULL OR (canonical_endurance_seconds >= 3151 AND canonical_endurance_seconds <= 28800)),
  ADD CONSTRAINT submissions_dataset_kind_valid
    CHECK (dataset_kind IS NULL OR dataset_kind IN ('observed', 'legacy_mixed_provisional'));

ALTER TABLE public.scoring_dataset_versions
  DROP CONSTRAINT scoring_dataset_versions_female_valid,
  DROP CONSTRAINT scoring_dataset_versions_female_by_version,
  DROP CONSTRAINT scoring_dataset_versions_kind_valid;
ALTER TABLE public.scoring_dataset_versions
  ADD CONSTRAINT scoring_dataset_versions_kind_valid CHECK (kind IN ('observed', 'legacy_mixed_provisional'));

-- Saving a result: the function from 20260924_02. CREATE OR REPLACE keeps its grants.
CREATE OR REPLACE FUNCTION public.score_result_insert(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key         text := p_payload->>'idempotency_key';
  v_fingerprint text := p_payload->>'request_fingerprint';
  v_row         public.submissions%ROWTYPE;
  v_attempt     integer := 0;
  v_replayed    boolean := false;
BEGIN
  IF v_key IS NULL OR char_length(v_key) < 8 THEN
    RAISE EXCEPTION 'idempotency_key is required' USING ERRCODE = '22023';
  END IF;

  IF v_fingerprint IS NULL OR v_fingerprint !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'request_fingerprint must be 64 lowercase hex characters'
      USING ERRCODE = '22023';
  END IF;

  -- Bounded loop: under READ COMMITTED a concurrent, not-yet-committed insert
  -- makes DO NOTHING skip AND the follow-up SELECT miss. Retry a few times
  -- rather than returning a false "not found".
  LOOP
    v_attempt := v_attempt + 1;

    INSERT INTO public.submissions (
      athlete_name,
      bodyweight,
      bench,
      squat,
      deadlift,
      endurance_seconds,
      total_lift,
      strength_ratio,
      strength_index,
      endurance_index,
      strength_percentile,
      endurance_percentile,
      hq_score,
      rank,
      tier,
      archetype,
      status,
      public_result_id,
      score_version,
      dataset_version_id,
      calculated_at,
      idempotency_key,
      visibility,
      provenance,
      verification_status,
      original_unit_system,
      original_run_distance,
      original_run_seconds,
      original_bodyweight,
      original_bench,
      original_squat,
      original_deadlift,
      canonical_endurance_seconds,
      dataset_sample_size,
      dataset_confidence,
      dataset_label,
      dataset_kind,
      request_fingerprint
    )
    VALUES (
      p_payload->>'athlete_name',
      (p_payload->>'bodyweight')::double precision,
      (p_payload->>'bench')::double precision,
      (p_payload->>'squat')::double precision,
      (p_payload->>'deadlift')::double precision,
      (p_payload->>'endurance_seconds')::integer,
      (p_payload->>'total_lift')::double precision,
      (p_payload->>'strength_ratio')::double precision,
      (p_payload->>'strength_index')::double precision,
      (p_payload->>'endurance_index')::double precision,
      (p_payload->>'strength_percentile')::double precision,
      (p_payload->>'endurance_percentile')::double precision,
      (p_payload->>'hq_score')::double precision,
      p_payload->>'tier',            -- legacy `rank` column holds the tier string
      p_payload->>'tier',
      p_payload->>'archetype',
      p_payload->>'status',
      p_payload->>'public_result_id',
      p_payload->>'score_version',
      (p_payload->>'dataset_version_id')::uuid,
      COALESCE((p_payload->>'calculated_at')::timestamptz, now()),
      v_key,
      p_payload->>'visibility',
      p_payload->>'provenance',
      p_payload->>'verification_status',
      p_payload->>'original_unit_system',
      p_payload->>'original_run_distance',
      (p_payload->>'original_run_seconds')::integer,
      -- Stored in original_unit_system, NOT converted. double precision is
      -- binary64, so the validated JavaScript number survives the round trip
      -- unchanged; no rounding happens on either side of this cast.
      (p_payload->>'original_bodyweight')::double precision,
      (p_payload->>'original_bench')::double precision,
      (p_payload->>'original_squat')::double precision,
      (p_payload->>'original_deadlift')::double precision,
      (p_payload->>'canonical_endurance_seconds')::integer,
      (p_payload->>'dataset_sample_size')::integer,
      p_payload->>'dataset_confidence',
      p_payload->>'dataset_label',
      p_payload->>'dataset_kind',
      v_fingerprint
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING * INTO v_row;

    IF FOUND THEN
      EXIT;
    END IF;

    -- The key already exists (or a concurrent insert has not committed yet).
    SELECT * INTO v_row
    FROM public.submissions
    WHERE idempotency_key = v_key;

    IF FOUND THEN
      -- A retry must describe the SAME submission. If it does not, the caller
      -- reused someone's key for different inputs: refuse, and leave the stored
      -- row exactly as it is. No UPDATE happens anywhere in this function.
      IF v_row.request_fingerprint IS DISTINCT FROM v_fingerprint THEN
        RAISE EXCEPTION
          'STRENDEX_IDEMPOTENCY_CONFLICT: idempotency key reused with different request inputs'
          USING ERRCODE = 'P0409';
      END IF;

      v_replayed := true;
      EXIT;
    END IF;

    IF v_attempt >= 3 THEN
      RAISE EXCEPTION 'score_result_insert could not persist or locate the result'
        USING ERRCODE = 'P0002';
    END IF;

    PERFORM pg_sleep(0.05);
  END LOOP;

  RETURN jsonb_build_object(
    'replayed',                    v_replayed,
    'public_result_id',            v_row.public_result_id,
    'created_at',                  v_row.created_at,
    'calculated_at',               v_row.calculated_at,
    'athlete_name',                v_row.athlete_name,
    'hq_score',                    v_row.hq_score,
    'strength_index',              v_row.strength_index,
    'endurance_index',             v_row.endurance_index,
    'strength_percentile',         v_row.strength_percentile,
    'endurance_percentile',        v_row.endurance_percentile,
    'tier',                        v_row.tier,
    'archetype',                   v_row.archetype,
    'status',                      v_row.status,
    'visibility',                  v_row.visibility,
    'provenance',                  v_row.provenance,
    'verification_status',         v_row.verification_status,
    'score_version',               v_row.score_version,
    'dataset_version_id',          v_row.dataset_version_id,
    'dataset_sample_size',         v_row.dataset_sample_size,
    'dataset_confidence',          v_row.dataset_confidence,
    'dataset_label',               v_row.dataset_label,
    'dataset_kind',                v_row.dataset_kind,
    'canonical_endurance_seconds', v_row.canonical_endurance_seconds,
    -- Returned from the SAVED row so the caller verifies what Postgres actually
    -- stored rather than what it tried to write. On a replay these are the
    -- ORIGINAL row's values. parsePersistedResult reads them back; they
    -- deliberately never reach CanonicalResultView or a browser.
    'original_unit_system',        v_row.original_unit_system,
    'original_bodyweight',         v_row.original_bodyweight,
    'original_bench',              v_row.original_bench,
    'original_squat',              v_row.original_squat,
    'original_deadlift',           v_row.original_deadlift
  );
END;
$$;

-- Protecting frozen datasets: the function from 20260802_01.
CREATE OR REPLACE FUNCTION public.scoring_dataset_versions_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.frozen OR OLD.lifecycle <> 'draft' THEN
      RAISE EXCEPTION 'scoring dataset version % is immutable and cannot be deleted', OLD.id
        USING ERRCODE = '2F004';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.frozen THEN
    IF NEW.id                  IS DISTINCT FROM OLD.id
       OR NEW.label            IS DISTINCT FROM OLD.label
       OR NEW.kind             IS DISTINCT FROM OLD.kind
       OR NEW.score_version    IS DISTINCT FROM OLD.score_version
       OR NEW.strength_reference  IS DISTINCT FROM OLD.strength_reference
       OR NEW.endurance_reference IS DISTINCT FROM OLD.endurance_reference
       OR NEW.eligible_sample_size IS DISTINCT FROM OLD.eligible_sample_size
       OR NEW.source_counts    IS DISTINCT FROM OLD.source_counts
       OR NEW.dataset_hash     IS DISTINCT FROM OLD.dataset_hash
       OR NEW.confidence       IS DISTINCT FROM OLD.confidence
       OR NEW.created_at       IS DISTINCT FROM OLD.created_at
       OR NEW.frozen           IS DISTINCT FROM OLD.frozen
    THEN
      RAISE EXCEPTION 'scoring dataset version % is frozen; only lifecycle transitions are allowed', OLD.id
        USING ERRCODE = '2F004';
    END IF;
  END IF;

  -- Lifecycle may only move forward: draft -> active -> retired.
  IF OLD.lifecycle = 'retired' AND NEW.lifecycle <> 'retired' THEN
    RAISE EXCEPTION 'retired scoring dataset version % cannot be reactivated', OLD.id
      USING ERRCODE = '2F004';
  END IF;
  IF OLD.lifecycle = 'active' AND NEW.lifecycle = 'draft' THEN
    RAISE EXCEPTION 'active scoring dataset version % cannot return to draft', OLD.id
      USING ERRCODE = '2F004';
  END IF;

  IF NEW.lifecycle = 'active' AND NEW.activated_at IS NULL THEN
    NEW.activated_at := now();
  END IF;
  IF NEW.lifecycle = 'retired' AND NEW.retired_at IS NULL THEN
    NEW.retired_at := now();
  END IF;

  RETURN NEW;
END;
$$;

-- Columns. Both functions above no longer mention them.
ALTER TABLE public.submissions DROP COLUMN sex;
ALTER TABLE public.scoring_dataset_versions
  DROP COLUMN strength_reference_female,
  DROP COLUMN endurance_reference_female;

-- Column notes, as they were.
COMMENT ON COLUMN public.scoring_dataset_versions.kind IS
  'observed = governed approved public v2 results. legacy_mixed_provisional = pre-governance rows of unknown real/simulated origin; transitional bootstrap only, must be disclosed to users, never presented as verified.';
COMMENT ON COLUMN public.scoring_dataset_versions.dataset_hash IS
  'SHA-256 of buildDatasetHashPayload() in lib/scoring/core/hashing.ts: score version, dataset kind, eligible sample size, and both reference arrays sorted ascending. Re-verified on every load.';
COMMENT ON COLUMN public.submissions.canonical_endurance_seconds IS
  'Half-marathon-equivalent seconds (Riegel, exponent 1.06), server-computed from original_run_seconds and original_run_distance. Range 3151-28800 mirrors SUBMISSION_CANONICAL_ENDURANCE_SECONDS since 20260928_01. Dataset eligibility (4200-28800) is a separate, application-side bound.';
COMMENT ON COLUMN public.submissions.endurance_seconds IS
  'CANONICAL half-marathon-equivalent seconds, not the raw entered time. Written from canonical_endurance_seconds by score_result_insert. Range widened to 4200-28800 territory by 20260924_04; the 2400 floor is legacy and below the application minimum.';

-- Check the result before keeping it.
DO $verify$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.score_result_insert(jsonb)'::regprocedure) <> 'faa30f31c75a2bd63a68d19f778150ff'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.scoring_dataset_versions_guard()'::regprocedure) <> 'f0cdb3075ee33142fe3a1489e2319a2e' THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: a restored function is not identical to the original. Was the file pasted whole?';
  END IF;
  IF has_function_privilege('anon', 'public.score_result_insert(jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.score_result_insert(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: the permissions on score_result_insert are not as expected.';
  END IF;
END $verify$;

COMMIT;

SELECT format(
  'UNDONE. The 3.0.0 migration is fully reversed: 3 columns, 4 new rules and %s draft dataset(s) removed; 5 rules and 2 functions put back. No result was changed or deleted: %s submissions. Active 2.0.0 datasets: %s.',
  current_setting('strendex.undo_drafts_deleted'),
  (SELECT count(*) FROM public.submissions),
  (SELECT count(*) FROM public.scoring_dataset_versions WHERE score_version = '2.0.0' AND lifecycle = 'active')
) AS result;
```
<!-- end file -->

### Appendix D. Step 3b: check the draft dataset (read-only)

`migrations/launch/check_3.0.0_draft_dataset.sql`

<!-- file: migrations/launch/check_3.0.0_draft_dataset.sql -->
```sql
-- LAUNCH STEP 3b. READ-ONLY: changes nothing. Run after creating the draft.
-- One row. Success: verdict starts "OK".
SELECT
  CASE
    WHEN (SELECT count(*) FROM public.scoring_dataset_versions WHERE score_version = '3.0.0') <> 1
      THEN 'PROBLEM: expected exactly one 3.0.0 dataset, found '
           || (SELECT count(*) FROM public.scoring_dataset_versions WHERE score_version = '3.0.0') || '.'
    WHEN NOT EXISTS (
      SELECT 1 FROM public.scoring_dataset_versions
       WHERE score_version = '3.0.0' AND lifecycle = 'draft' AND NOT frozen
         AND label = '2026-12 public data model'
         AND dataset_hash = '21aca01ff4b7d534dadb00519c548877186bcc8dc5be26e386deece7533bd3d9'
         AND eligible_sample_size = 20000
         AND md5(strength_reference::text) = '63e4bcd90c94068a69d831cfd5ba12f9'
         AND md5(endurance_reference::text) = '9707ee98a0f837d024e84007f4e62d9f'
         AND md5(strength_reference_female::text) = '2e4506e6325d82734bc28fba982ba762'
         AND md5(endurance_reference_female::text) = 'b5d055ddf1ebba14481fb21774d55ad8')
      THEN 'PROBLEM: the 3.0.0 dataset is not the expected draft (wrong state or wrong numbers).'
    WHEN (SELECT count(*) FROM public.scoring_dataset_versions WHERE score_version = '2.0.0' AND lifecycle = 'active' AND frozen) <> 1
      THEN 'PROBLEM: the 2.0.0 dataset is not active. The live site needs it.'
    ELSE 'OK: the 3.0.0 draft is correct and not active. 2.0.0 is still active.'
  END AS verdict,
  (SELECT string_agg(score_version || ' ' || lifecycle || CASE WHEN frozen THEN ' frozen' ELSE '' END || ' (' || label || ')', ' | ' ORDER BY score_version, created_at)
     FROM public.scoring_dataset_versions) AS all_datasets;
```
<!-- end file -->

### Appendix E. Step 3c: activate the 3.0.0 dataset

`migrations/launch/activate_3.0.0_dataset.sql`

<!-- file: migrations/launch/activate_3.0.0_dataset.sql -->
```sql
-- =============================================================================
-- Activate the 3.0.0 scoring dataset                  (LAUNCH STEP 3c)
-- =============================================================================
-- Freezes the 3.0.0 draft and makes it active. The 2.0.0 dataset STAYS active:
-- the live site keeps scoring with 2.0.0 until the new code is merged (step 6).
--
-- AFTER THIS, the migration undo file refuses to run. Rollback from here on is
-- Vercel Instant Rollback only (see the runbook).
--
-- One transaction: it does everything or nothing.
--   Success: one row starting "ACTIVATED".
--   Refusal: an error starting "STOPPED, nothing was changed", saying why.
-- =============================================================================

BEGIN;

DO $check$
BEGIN
  IF (SELECT count(*) FROM public.scoring_dataset_versions WHERE score_version = '2.0.0' AND lifecycle = 'active' AND frozen) <> 1 THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: the 2.0.0 dataset is not active. Do not continue: ask for help.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.scoring_dataset_versions WHERE score_version = '3.0.0' AND lifecycle = 'active') THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: 3.0.0 is already active. Nothing to do: go to step 4.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.scoring_dataset_versions
     WHERE score_version = '3.0.0' AND lifecycle = 'draft' AND NOT frozen
       AND dataset_hash = '21aca01ff4b7d534dadb00519c548877186bcc8dc5be26e386deece7533bd3d9'
       AND md5(strength_reference::text) = '63e4bcd90c94068a69d831cfd5ba12f9'
       AND md5(endurance_reference::text) = '9707ee98a0f837d024e84007f4e62d9f'
       AND md5(strength_reference_female::text) = '2e4506e6325d82734bc28fba982ba762'
       AND md5(endurance_reference_female::text) = 'b5d055ddf1ebba14481fb21774d55ad8') THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: the expected 3.0.0 draft is not there. Go back to step 3a/3b.';
  END IF;
END $check$;

UPDATE public.scoring_dataset_versions
   SET frozen = true, lifecycle = 'active'
 WHERE score_version = '3.0.0' AND lifecycle = 'draft'
   AND dataset_hash = '21aca01ff4b7d534dadb00519c548877186bcc8dc5be26e386deece7533bd3d9';

DO $check$
BEGIN
  IF (SELECT count(*) FROM public.scoring_dataset_versions WHERE score_version = '3.0.0' AND lifecycle = 'active' AND frozen) <> 1
     OR (SELECT count(*) FROM public.scoring_dataset_versions WHERE score_version = '2.0.0' AND lifecycle = 'active' AND frozen) <> 1 THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: after the update, 3.0.0 and 2.0.0 were not both active.';
  END IF;
END $check$;

COMMIT;

SELECT 'ACTIVATED' AS result,
       (SELECT string_agg(score_version || ' ' || lifecycle || ' (' || label || ')', ' | ' ORDER BY score_version)
          FROM public.scoring_dataset_versions WHERE lifecycle = 'active') AS active_datasets;
```
<!-- end file -->

### Appendix F. Steps 4 and 6.5: check the launch score (read-only)

`migrations/launch/check_launch_score.sql`

<!-- file: migrations/launch/check_launch_score.sql -->
```sql
-- LAUNCH STEPS 4 and 6. READ-ONLY: changes nothing.
-- Shows the newest saved results whose name starts "ZZ Launch check".
--   Step 4 expects a row "ZZ Launch check"     with score_version 2.0.0 and sex empty.
--   Step 6 expects a row "ZZ Launch check 3.0" with score_version 3.0.0 and sex filled in.
SELECT created_at, athlete_name, score_version, sex, hq_score, status, dataset_label
  FROM public.submissions
 WHERE athlete_name LIKE 'ZZ Launch check%'
 ORDER BY created_at DESC
 LIMIT 5;
```
<!-- end file -->

### Appendix G. Step 5a: saved Blueprint links

`migrations/20261211_01_blueprint_order_links.sql`

<!-- file: migrations/20261211_01_blueprint_order_links.sql -->
```sql
-- =============================================================================
-- 20261211_01 — Saved Blueprint links
-- =============================================================================
--
-- Applied to staging (rnifjhxnxopyrueakxpz): present there when checked on
-- 2026-12-18, and used by the end-to-end test purchases. Applied to production
-- on 2026-12-19 (step 5 of docs/launch-runbook.md; its check returned "OK:
-- saved Blueprint links are in place and private"). Requires 20261107_01
-- and 20261125_01. Rehearsed on top of 20261216_01 by tests/sql/run-launch.sh.
--
-- ROLLBACK (run as one transaction, in this order; it removes every browser
-- added by a saved link, and those browsers lose access to the order again.
-- The buying browser keeps its access throughout):
--   BEGIN;
--   -- 1. Put blueprint_report_view and blueprint_claim_report back exactly as
--   --    20261125_01 created them (their grants and comments are kept by
--   --    CREATE OR REPLACE):
--   CREATE OR REPLACE FUNCTION public.blueprint_report_view(
--     p_browser_token_hash text,
--     p_order_id           uuid,
--     p_livemode           boolean
--   )
--   RETURNS jsonb
--   LANGUAGE plpgsql
--   STABLE
--   SECURITY DEFINER
--   SET search_path = ''
--   AS $$
--   DECLARE
--     v_order  public.blueprint_orders%ROWTYPE;
--     v_ent    public.blueprint_entitlements%ROWTYPE;
--     v_report public.blueprint_reports%ROWTYPE;
--     v_state  text;
--   BEGIN
--     IF p_browser_token_hash IS NULL OR p_livemode IS NULL THEN
--       RAISE EXCEPTION 'blueprint_report_view: missing argument';
--     END IF;
--
--     IF p_order_id IS NOT NULL THEN
--       SELECT * INTO v_order FROM public.blueprint_orders
--        WHERE id = p_order_id AND browser_token_hash = p_browser_token_hash AND livemode = p_livemode;
--     ELSE
--       SELECT * INTO v_order FROM public.blueprint_orders
--        WHERE browser_token_hash = p_browser_token_hash AND livemode = p_livemode
--          AND stripe_session_id IS NOT NULL
--        ORDER BY (payment_status = 'paid') DESC, created_at DESC, id
--        LIMIT 1;
--     END IF;
--     IF NOT FOUND THEN
--       RETURN jsonb_build_object('state', 'not_found');
--     END IF;
--
--     IF v_order.payment_status <> 'paid' THEN
--       v_state := CASE v_order.payment_status
--         WHEN 'awaiting_payment' THEN 'confirming'
--         WHEN 'expired' THEN 'not_paid'
--         ELSE 'review' END;
--       RETURN jsonb_build_object('state', v_state, 'order_id', v_order.id);
--     END IF;
--
--     SELECT * INTO v_ent FROM public.blueprint_entitlements WHERE order_id = v_order.id;
--     IF NOT FOUND THEN
--       RETURN jsonb_build_object('state', 'review', 'order_id', v_order.id);
--     END IF;
--     IF v_ent.state = 'revoked' THEN
--       RETURN jsonb_build_object('state', 'revoked', 'order_id', v_order.id);
--     END IF;
--
--     SELECT * INTO v_report FROM public.blueprint_reports WHERE order_id = v_order.id;
--
--     IF v_report.status = 'complete' THEN
--       IF v_ent.state = 'eligible' OR (
--            v_ent.state = 'suspended' AND v_ent.reason = 'partially_refunded'
--            AND v_order.refunded_amount_cents < v_order.amount_cents AND NOT v_order.disputed) THEN
--         RETURN jsonb_build_object('state', 'complete', 'order_id', v_order.id,
--           'report', v_report.report, 'schema_version', v_report.schema_version);
--       END IF;
--       RETURN jsonb_build_object('state', 'review', 'order_id', v_order.id);
--     END IF;
--
--     IF v_ent.state <> 'eligible' THEN
--       RETURN jsonb_build_object('state', 'review', 'order_id', v_order.id);
--     END IF;
--
--     IF v_report.order_id IS NULL THEN
--       v_state := 'ready';
--     ELSIF v_report.status = 'generating' AND v_report.lease_expires_at > now() THEN
--       v_state := 'generating';
--     ELSIF v_report.attempts >= v_report.attempts_allowed THEN
--       v_state := 'exhausted';
--     ELSIF v_report.retry_after > now() THEN
--       v_state := 'cooldown';
--     ELSE
--       v_state := 'retry';
--     END IF;
--
--     RETURN jsonb_build_object('state', v_state, 'order_id', v_order.id,
--       'retry_after_seconds', CASE WHEN v_state = 'cooldown'
--         THEN ceil(extract(epoch FROM v_report.retry_after - now()))::integer END);
--   END;
--   $$;
--
--   CREATE OR REPLACE FUNCTION public.blueprint_claim_report(
--     p_order_id           uuid,
--     p_browser_token_hash text,
--     p_livemode           boolean,
--     p_lease_seconds      integer
--   )
--   RETURNS jsonb
--   LANGUAGE plpgsql
--   SECURITY DEFINER
--   SET search_path = ''
--   AS $$
--   DECLARE
--     v_view     jsonb;
--     v_snapshot public.blueprint_order_snapshots%ROWTYPE;
--     v_token    uuid := gen_random_uuid();
--     v_attempt  integer;
--   BEGIN
--     IF p_order_id IS NULL OR p_browser_token_hash IS NULL OR p_livemode IS NULL
--        OR p_lease_seconds IS NULL OR p_lease_seconds < 301 OR p_lease_seconds > 900 THEN
--       RAISE EXCEPTION 'blueprint_claim_report: invalid argument';
--     END IF;
--
--     -- Serialises claims for one order, and claims against refunds and disputes.
--     PERFORM 1 FROM public.blueprint_orders
--      WHERE id = p_order_id AND browser_token_hash = p_browser_token_hash AND livemode = p_livemode
--      FOR UPDATE;
--     IF NOT FOUND THEN
--       RETURN jsonb_build_object('outcome', 'refused', 'state', 'not_found');
--     END IF;
--
--     -- Read after the lock, so it sees whatever the lock waited for.
--     v_view := public.blueprint_report_view(p_browser_token_hash, p_order_id, p_livemode);
--     IF v_view ->> 'state' NOT IN ('ready', 'retry') THEN
--       RETURN jsonb_build_object('outcome', 'refused') || (v_view - 'report' - 'schema_version');
--     END IF;
--
--     SELECT * INTO v_snapshot FROM public.blueprint_order_snapshots WHERE order_id = p_order_id;
--     IF NOT FOUND THEN
--       RETURN jsonb_build_object('outcome', 'refused', 'state', 'review', 'order_id', p_order_id);
--     END IF;
--
--     INSERT INTO public.blueprint_reports AS r (order_id, status, attempts, claim_token, lease_expires_at)
--     VALUES (p_order_id, 'generating', 1, v_token, clock_timestamp() + make_interval(secs => p_lease_seconds))
--     ON CONFLICT (order_id) DO UPDATE
--        SET last_failure_code = CASE WHEN r.status = 'generating' THEN 'interrupted' ELSE r.last_failure_code END,
--            status            = 'generating',
--            attempts          = r.attempts + 1,
--            claim_token       = v_token,
--            lease_expires_at  = EXCLUDED.lease_expires_at,
--            retry_after       = NULL,
--            updated_at        = now()
--     RETURNING r.attempts INTO v_attempt;
--
--     RETURN jsonb_build_object('outcome', 'claimed', 'order_id', p_order_id, 'claim_token', v_token,
--       'attempt', v_attempt, 'snapshot', v_snapshot.snapshot, 'snapshot_version', v_snapshot.schema_version);
--   END;
--   $$;
--
--   -- 2. Remove what this migration added:
--   DROP FUNCTION public.blueprint_add_order_browser(uuid, text, boolean);
--   DROP TABLE public.blueprint_order_browsers;
--   COMMIT;
--
-- What it does
--   A saved Blueprint link opens one paid order in any browser. The link
--   carries the order id and a key the server derives from it with
--   HMAC-SHA256 and BLUEPRINT_LINK_SECRET. The key is never stored: the
--   database only learns, after the server has checked the key, which extra
--   browser may open that one order.
--
--   blueprint_order_browsers        extra browsers allowed to open one order.
--                                   One row per (order, browser). Only the
--                                   SHA-256 of the browser's cookie token.
--   blueprint_add_order_browser(...)  adds one browser to one paid order.
--                                   service_role only, called after the key
--                                   has been checked.
--
-- Changes to existing functions (nothing else in them changes)
--   blueprint_report_view(text, uuid, boolean)
--     1. With an order id: the order matches when the browser bought it, as
--        before, OR the browser is listed for that order in
--        blueprint_order_browsers.
--     2. With no order id (the browser's newest order): the same rule, so a
--        browser that opened a saved link finds that order again. It still
--        never finds an order it was not listed for.
--   blueprint_claim_report(uuid, text, boolean, integer)
--     1. The ownership check before the row lock uses the same rule: the
--        buying browser OR a browser listed for that order.
--
--   Only the WHERE clauses that matched browser_token_hash change. Payment,
--   entitlement, states, attempts, leases and the return values are untouched.
--
-- Security model
--   - A listed browser reaches only the order it is listed for: every match is
--     on (order id, browser), and the buyer's other orders are never listed.
--   - RLS on with no policies. No API role, service_role included, holds any
--     privilege on the table: only the functions reach it.
--   - At most {MAX} browsers per order, so a leaked link cannot grow the table
--     without limit. A refund or dispute revokes access for every browser,
--     because the view checks the entitlement as before.
-- =============================================================================

BEGIN;

CREATE TABLE public.blueprint_order_browsers (
  order_id           uuid        NOT NULL REFERENCES public.blueprint_orders (id) ON DELETE CASCADE,
  -- SHA-256 hex of the added browser's cookie token. The token is never stored.
  browser_token_hash text        NOT NULL CHECK (browser_token_hash ~ '^[0-9a-f]{64}$'),
  added_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, browser_token_hash)
);

-- For the view's "newest order" lookup by browser.
CREATE INDEX blueprint_order_browsers_by_browser
  ON public.blueprint_order_browsers (browser_token_hash);

-- -----------------------------------------------------------------------------
-- Adds one browser to one paid order: added | already | not_found | full.
-- The caller has already checked the link's key; this checks the order.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.blueprint_add_order_browser(
  p_order_id           uuid,
  p_browser_token_hash text,
  p_livemode           boolean
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_buyer text;
BEGIN
  IF p_order_id IS NULL OR p_browser_token_hash IS NULL OR p_livemode IS NULL
     OR p_browser_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'blueprint_add_order_browser: invalid argument';
  END IF;

  -- The order's row lock serialises adds, so the limit below holds.
  SELECT browser_token_hash INTO v_buyer FROM public.blueprint_orders
   WHERE id = p_order_id AND livemode = p_livemode AND payment_status = 'paid'
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  IF v_buyer = p_browser_token_hash
     OR EXISTS (SELECT 1 FROM public.blueprint_order_browsers
                 WHERE order_id = p_order_id AND browser_token_hash = p_browser_token_hash) THEN
    RETURN 'already';
  END IF;
  IF (SELECT count(*) FROM public.blueprint_order_browsers WHERE order_id = p_order_id) >= 20 THEN
    RETURN 'full';
  END IF;

  INSERT INTO public.blueprint_order_browsers (order_id, browser_token_hash)
  VALUES (p_order_id, p_browser_token_hash);
  RETURN 'added';
END;
$$;

-- -----------------------------------------------------------------------------
-- blueprint_report_view: as in 20261125_01, except the two ownership matches.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.blueprint_report_view(
  p_browser_token_hash text,
  p_order_id           uuid,
  p_livemode           boolean
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order  public.blueprint_orders%ROWTYPE;
  v_ent    public.blueprint_entitlements%ROWTYPE;
  v_report public.blueprint_reports%ROWTYPE;
  v_state  text;
BEGIN
  IF p_browser_token_hash IS NULL OR p_livemode IS NULL THEN
    RAISE EXCEPTION 'blueprint_report_view: missing argument';
  END IF;

  IF p_order_id IS NOT NULL THEN
    SELECT * INTO v_order FROM public.blueprint_orders
     WHERE id = p_order_id AND livemode = p_livemode
       AND (browser_token_hash = p_browser_token_hash
            OR EXISTS (SELECT 1 FROM public.blueprint_order_browsers b
                        WHERE b.order_id = p_order_id AND b.browser_token_hash = p_browser_token_hash));
  ELSE
    SELECT * INTO v_order FROM public.blueprint_orders
     WHERE livemode = p_livemode
       AND (browser_token_hash = p_browser_token_hash
            OR id IN (SELECT b.order_id FROM public.blueprint_order_browsers b
                       WHERE b.browser_token_hash = p_browser_token_hash))
       AND stripe_session_id IS NOT NULL
     ORDER BY (payment_status = 'paid') DESC, created_at DESC, id
     LIMIT 1;
  END IF;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  IF v_order.payment_status <> 'paid' THEN
    v_state := CASE v_order.payment_status
      WHEN 'awaiting_payment' THEN 'confirming'
      WHEN 'expired' THEN 'not_paid'
      ELSE 'review' END;
    RETURN jsonb_build_object('state', v_state, 'order_id', v_order.id);
  END IF;

  SELECT * INTO v_ent FROM public.blueprint_entitlements WHERE order_id = v_order.id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'review', 'order_id', v_order.id);
  END IF;
  IF v_ent.state = 'revoked' THEN
    RETURN jsonb_build_object('state', 'revoked', 'order_id', v_order.id);
  END IF;

  SELECT * INTO v_report FROM public.blueprint_reports WHERE order_id = v_order.id;

  IF v_report.status = 'complete' THEN
    IF v_ent.state = 'eligible' OR (
         v_ent.state = 'suspended' AND v_ent.reason = 'partially_refunded'
         AND v_order.refunded_amount_cents < v_order.amount_cents AND NOT v_order.disputed) THEN
      RETURN jsonb_build_object('state', 'complete', 'order_id', v_order.id,
        'report', v_report.report, 'schema_version', v_report.schema_version);
    END IF;
    RETURN jsonb_build_object('state', 'review', 'order_id', v_order.id);
  END IF;

  IF v_ent.state <> 'eligible' THEN
    RETURN jsonb_build_object('state', 'review', 'order_id', v_order.id);
  END IF;

  IF v_report.order_id IS NULL THEN
    v_state := 'ready';
  ELSIF v_report.status = 'generating' AND v_report.lease_expires_at > now() THEN
    v_state := 'generating';
  ELSIF v_report.attempts >= v_report.attempts_allowed THEN
    v_state := 'exhausted';
  ELSIF v_report.retry_after > now() THEN
    v_state := 'cooldown';
  ELSE
    v_state := 'retry';
  END IF;

  RETURN jsonb_build_object('state', v_state, 'order_id', v_order.id,
    'retry_after_seconds', CASE WHEN v_state = 'cooldown'
      THEN ceil(extract(epoch FROM v_report.retry_after - now()))::integer END);
END;
$$;

-- -----------------------------------------------------------------------------
-- blueprint_claim_report: as in 20261125_01, except the ownership match.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.blueprint_claim_report(
  p_order_id           uuid,
  p_browser_token_hash text,
  p_livemode           boolean,
  p_lease_seconds      integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_view     jsonb;
  v_snapshot public.blueprint_order_snapshots%ROWTYPE;
  v_token    uuid := gen_random_uuid();
  v_attempt  integer;
BEGIN
  IF p_order_id IS NULL OR p_browser_token_hash IS NULL OR p_livemode IS NULL
     OR p_lease_seconds IS NULL OR p_lease_seconds < 301 OR p_lease_seconds > 900 THEN
    RAISE EXCEPTION 'blueprint_claim_report: invalid argument';
  END IF;

  -- Serialises claims for one order, and claims against refunds and disputes.
  PERFORM 1 FROM public.blueprint_orders
   WHERE id = p_order_id AND livemode = p_livemode
     AND (browser_token_hash = p_browser_token_hash
          OR EXISTS (SELECT 1 FROM public.blueprint_order_browsers b
                      WHERE b.order_id = p_order_id AND b.browser_token_hash = p_browser_token_hash))
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'refused', 'state', 'not_found');
  END IF;

  -- Read after the lock, so it sees whatever the lock waited for.
  v_view := public.blueprint_report_view(p_browser_token_hash, p_order_id, p_livemode);
  IF v_view ->> 'state' NOT IN ('ready', 'retry') THEN
    RETURN jsonb_build_object('outcome', 'refused') || (v_view - 'report' - 'schema_version');
  END IF;

  SELECT * INTO v_snapshot FROM public.blueprint_order_snapshots WHERE order_id = p_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'refused', 'state', 'review', 'order_id', p_order_id);
  END IF;

  INSERT INTO public.blueprint_reports AS r (order_id, status, attempts, claim_token, lease_expires_at)
  VALUES (p_order_id, 'generating', 1, v_token, clock_timestamp() + make_interval(secs => p_lease_seconds))
  ON CONFLICT (order_id) DO UPDATE
     SET last_failure_code = CASE WHEN r.status = 'generating' THEN 'interrupted' ELSE r.last_failure_code END,
         status            = 'generating',
         attempts          = r.attempts + 1,
         claim_token       = v_token,
         lease_expires_at  = EXCLUDED.lease_expires_at,
         retry_after       = NULL,
         updated_at        = now()
  RETURNING r.attempts INTO v_attempt;

  RETURN jsonb_build_object('outcome', 'claimed', 'order_id', p_order_id, 'claim_token', v_token,
    'attempt', v_attempt, 'snapshot', v_snapshot.snapshot, 'snapshot_version', v_snapshot.schema_version);
END;
$$;

COMMENT ON TABLE public.blueprint_order_browsers IS
  'Extra browsers (cookie token SHA-256 only) allowed to open one paid Blueprint order through a saved link. Reached only through functions.';
COMMENT ON FUNCTION public.blueprint_add_order_browser(uuid, text, boolean) IS
  'Adds one browser to one paid order after the server has checked the saved link key. service_role only.';

-- -----------------------------------------------------------------------------
-- Access control
-- -----------------------------------------------------------------------------
ALTER TABLE public.blueprint_order_browsers ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.blueprint_order_browsers FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_add_order_browser(uuid, text, boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.blueprint_add_order_browser(uuid, text, boolean) TO service_role;

-- Abort the whole migration if the result is not what the comments above claim.
DO $$
DECLARE
  v_role text;
  v_privilege text;
  v_function text;
  v_callable constant text[] := ARRAY[
    'public.blueprint_add_order_browser(uuid, text, boolean)',
    'public.blueprint_report_view(text, uuid, boolean)',
    'public.blueprint_claim_report(uuid, text, boolean, integer)'];
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    FOREACH v_privilege IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
      IF has_table_privilege(v_role, 'public.blueprint_order_browsers', v_privilege) THEN
        RAISE EXCEPTION 'ABORT: % holds % on blueprint_order_browsers', v_role, v_privilege;
      END IF;
    END LOOP;
    FOREACH v_function IN ARRAY v_callable LOOP
      IF has_function_privilege(v_role, v_function, 'EXECUTE') <> (v_role = 'service_role') THEN
        RAISE EXCEPTION 'ABORT: wrong EXECUTE for % on %', v_role, v_function;
      END IF;
    END LOOP;
  END LOOP;
END;
$$;

COMMIT;
```
<!-- end file -->

### Appendix H. Step 5b: check saved links (read-only)

`migrations/launch/check_order_links.sql`

<!-- file: migrations/launch/check_order_links.sql -->
```sql
-- LAUNCH STEP 5b. READ-ONLY: changes nothing. Run after 20261211_01.
-- One row. Success: verdict starts "OK".
SELECT
  CASE
    WHEN to_regclass('public.blueprint_order_browsers') IS NULL
      THEN 'PROBLEM: the saved-links table is missing: 20261211_01 is not applied.'
    WHEN to_regprocedure('public.blueprint_add_order_browser(uuid, text, boolean)') IS NULL
      THEN 'PROBLEM: the saved-links function is missing.'
    WHEN has_table_privilege('anon', 'public.blueprint_order_browsers', 'SELECT')
      OR has_function_privilege('anon', 'public.blueprint_add_order_browser(uuid, text, boolean)', 'EXECUTE')
      THEN 'PROBLEM: the public role can reach the saved-links table or function.'
    ELSE 'OK: saved Blueprint links are in place and private.'
  END AS verdict;
```
<!-- end file -->

