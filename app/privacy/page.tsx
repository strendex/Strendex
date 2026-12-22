// /privacy — from docs/legal/strendex-legal-drafts.md, with every [VERIFY]
// claim checked against the code and configuration. Change the email or the
// date in lib/site.ts, not here.

import { ContactEmail, ExternalLink, LEGAL_LIST, LegalLink, LegalPage, LegalSection, LegalSubhead } from "@/components/LegalPage";
import { EMAIL_RETENTION_MONTHS } from "@/lib/email/consent";
import { RATE_LIMIT_RETENTION_DAYS } from "@/lib/server/rateLimit";
import { ORDER_COOKIE_DAYS } from "@/lib/site";

export const metadata = {
  title: "Privacy Policy | STRENDEX",
  description: "What Strendex collects, why, who processes it, and how to ask for it to be removed.",
};

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy">
      <LegalSection title="Who we are">
        <p>
          Strendex (strendex.fit) is operated by Ryan Woods, an individual based in Ontario, Canada. Questions or
          requests: <ContactEmail />.
        </p>
      </LegalSection>

      <LegalSection title="What we collect">
        <LegalSubhead>When you use the calculator</LegalSubhead>
        <ul className={LEGAL_LIST}>
          <li>
            Your sex (male or female), bodyweight, lifts (bench, squat, deadlift), run distance and time, and the units
            you use, together with the scores we calculate from them. We ask for your sex so we can compare you with the
            right group.
          </li>
          <li>
            An optional display name, saved with your result. It appears on the leaderboard only if you choose to publish
            your result. Published results and display names are public.
          </li>
        </ul>
        <p>We use this to calculate your Hybrid Score and percentiles.</p>

        <LegalSubhead>When you buy a Performance Blueprint</LegalSubhead>
        <ul className={LEGAL_LIST}>
          <li>
            Your questionnaire answers: age range, training history, goals, schedule, sleep, stress, recovery, and what
            limits your training (for example, an injury). Older Blueprints may also include notes you typed.
          </li>
          <li>
            A frozen copy of your results and answers at the moment you paid, so your Blueprint is built from exactly
            what you entered.
          </li>
          <li>Your Blueprint itself, once it has been generated.</li>
          <li>Order details: payment status, amount, and any refund or dispute status.</li>
          <li>
            A secure cookie holding a random code that links your browser to your order. We store only a scrambled
            (hashed) version of that code, never the code itself.
          </li>
        </ul>
        <p>
          <strong className="text-white">Your order records don’t include your name or card details.</strong> Once your
          payment is confirmed, we keep the email address Stripe has for you, linked to your order, so we can email you
          your Blueprint link (see “When you give us your email” below).
        </p>
        <p>
          <strong className="text-white">Payments</strong> are handled by Stripe (via Link), which acts as the merchant of
          record for your purchase. Stripe collects your email address and payment details under its own privacy policy.
          We never see your card number.
        </p>

        <LegalSubhead>When you give us your email</LegalSubhead>
        <ul className={LEGAL_LIST}>
          <li>
            <strong className="text-white">“Email me my results”</strong> (optional, on your calculator result): your
            email address and which result it’s for, so we can send you a link that reopens that result. With it we keep a
            record of your choice about updates: whether you ticked “Send me tips to improve my Hybrid Score”, the
            exact wording shown beside that box, which page it was on, and when. The box is never ticked for you.
          </li>
          <li>
            <strong className="text-white">Tips and occasional Strendex updates</strong> are sent only if you tick that box and
            then confirm with the button in the email we send you. Every one will have a one-click unsubscribe link.
          </li>
          <li>
            <strong className="text-white">When you buy a Performance Blueprint:</strong> the email address Stripe has for
            your payment, so we can email you the link to your Blueprint once, when your payment is confirmed.
          </li>
          <li>
            <strong className="text-white">“Find my results” and “Lost your plan?”</strong> resend those links to the
            address they were sent to. They always show the same message, whether or not we have anything for the address
            you enter, so they can’t be used to find out who uses Strendex.
          </li>
        </ul>
        <p>
          Anyone with an emailed results or Blueprint link can open it, so keep those emails private. We store an
          internal number for each link, never the link itself. To stop the forms being used to send email to other
          people, we limit how many emails go to one address and from one IP address each day; those counts are kept
          as a one-way fingerprint of the address, never the address itself.
        </p>

        <LegalSubhead>Analytics</LegalSubhead>
        <p>
          We use PostHog to understand how people use the site, for example which pages are visited, which buttons are
          clicked and which steps are completed. PostHog records the text of buttons you click, which can include the
          answer options you pick, but not what you type into text boxes. With some events we also send a few broad
          details: your Hybrid Score as a range of ten (for example 60-69) and your athlete type when you see your
          result, and, when your Blueprint is ready, the same range and which side the plan focuses on. Before anything
          is sent, we remove the end of web addresses (such as the numbers in a shared calculator link). PostHog sets
          its own cookie and uses your browser’s local storage to recognise return visits. PostHog receives your IP address when an event is sent and
          may use it to estimate your approximate location (such as country and city), but our analytics settings
          discard it: IP addresses are not stored by our analytics. We don’t record your screen: session recording is
          off. Nothing you type into an email box is sent to PostHog.
        </p>

        <LegalSubhead>Technical data</LegalSubhead>
        <p>
          Our host (Vercel) keeps standard request logs, such as IP address and browser type, for security and
          reliability. To stop abuse, our database also keeps a count of recent requests from each IP address (for
          example, how many scores were calculated from it today). These counts are deleted automatically after{" "}
          {RATE_LIMIT_RETENTION_DAYS} days.
        </p>

        <LegalSubhead>Cookies and storage on your device</LegalSubhead>
        <p>
          Our own cookie is the order cookie described above. It’s set when you start a checkout, lasts{" "}
          {ORDER_COOKIE_DAYS} days, and is renewed each time you come back to your Blueprint. After you pay, you can
          also save a Blueprint link: opening it in another browser sets the same kind of order cookie there, and that
          browser can then open that one Blueprint. Anyone with the link can open your Blueprint, so keep it private. We
          store only a one-way fingerprint of each browser’s cookie, never the link itself. Your browser also keeps
          your questionnaire answers for the current tab, and your preferred units for the Blueprint, on your device.
          Your browser also remembers your display name so you don’t have to retype it.
          PostHog sets its own analytics cookie.
        </p>
      </LegalSection>

      <LegalSection title="How we use AI">
        <p>
          Two short passages in your Blueprint, the summary sentence and the paragraph under “Why the plan is built this
          way”, are written by an AI model from OpenAI. The bold line that opens your summary, and every number in your
          Blueprint (weights, paces, distances, scores), are written and calculated by Strendex, not by the AI. If the AI
          can’t produce suitable text, Strendex writes those passages itself.
        </p>
        <p>
          To write that text, we send OpenAI a summary of your plan in general terms: your goal, the plan’s focus and
          the lift it puts first, how many days you can train, which side of your training is ahead and roughly by how
          much, how many lifting and running sessions the plan has, how those and your weekly running compare with now,
          and which side would raise your Hybrid Score most. When it applies, we also say that your time or recovery is
          limited, that your runs start as run/walk, or that you’ve been training without a consistent plan.{" "}
          <strong className="text-white">
            We never send your name, email, payment details, your scores or percentiles, or whether you
            reported an injury.
          </strong>
        </p>
        <p>OpenAI does not use data sent through its API to train its models by default.</p>
      </LegalSection>

      <LegalSection title="Who processes your data">
        <ul className={LEGAL_LIST}>
          <li>
            <strong className="text-white">Supabase:</strong> database (servers in Canada)
          </li>
          <li>
            <strong className="text-white">Vercel:</strong> website hosting (USA and global)
          </li>
          <li>
            <strong className="text-white">Stripe / Link:</strong> payments and merchant of record
          </li>
          <li>
            <strong className="text-white">OpenAI:</strong> writing the AI text in your Blueprint (USA)
          </li>
          <li>
            <strong className="text-white">PostHog:</strong> analytics (USA)
          </li>
          <li>
            <strong className="text-white">Resend:</strong> sending our emails (USA)
          </li>
        </ul>
        <p>Some of these providers process data outside Canada.</p>
      </LegalSection>

      <LegalSection title="How long we keep it">
        <ul className={LEGAL_LIST}>
          <li>
            <strong className="text-white">Calculator results</strong> are kept until you ask us to remove them. They
            appear on the leaderboard only if you publish, and may help build future versions of the reference dataset.
          </li>
          <li>
            <strong className="text-white">Blueprints and orders</strong> are kept so you can come back to your plan.
            Payment records are kept as long as tax and accounting rules require (up to 7 years).
          </li>
          <li>
            <strong className="text-white">Checkouts that were started but never paid:</strong> the answers you entered
            are deleted automatically, usually within two days. A minimal record of the unpaid checkout, with no answers,
            name or email, is kept.
          </li>
          <li>
            <strong className="text-white">Request counts by IP address</strong> are deleted automatically after{" "}
            {RATE_LIMIT_RETENTION_DAYS} days.
          </li>
          <li>
            <strong className="text-white">Your email address</strong>, the links and record of your choices kept with
            it, are deleted automatically {EMAIL_RETENTION_MONTHS} months after the last email we sent you, or as soon
            as you ask. Resend keeps a short log of each email it delivers under its own privacy policy.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Your choices and rights">
        <p>
          To stop tips and updates, use the “Manage email preferences” link at the bottom of any email
          from us: one click, no login. You’ll still get emails you ask for, like a link to your results.
        </p>
        <p>
          You can ask to see, correct or delete your information, including your email address and everything linked
          to it, by emailing <ContactEmail />. We’ll reply within 30
          days. To help us find your data, tell us roughly when you used Strendex and, for a purchase, the email address
          you paid with.
        </p>
        <p>
          If you’re not satisfied with our answer, you can contact the{" "}
          <ExternalLink href="https://www.priv.gc.ca/">Office of the Privacy Commissioner of Canada</ExternalLink>.
        </p>
      </LegalSection>

      <LegalSection title="Age">
        <p>
          Strendex is for people aged 16 and over. Purchases require you to be 18 or over, or to have a parent or
          guardian’s permission.
        </p>
      </LegalSection>

      <LegalSection title="Changes">
        <p>
          If we change this policy, we’ll update the date at the top. See also our <LegalLink href="/terms">Terms</LegalLink>{" "}
          and <LegalLink href="/refunds">Refund Policy</LegalLink>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
