// /terms — from docs/legal/strendex-legal-drafts.md, with every [VERIFY] claim
// checked against the code and configuration. Change the email or the date in
// lib/site.ts, not here.

import { ContactEmail, LEGAL_LIST, LegalLink, LegalPage, LegalSection } from "@/components/LegalPage";
import { BLUEPRINT_PRICE } from "@/lib/athleteReview/pricing";
import { ORDER_COOKIE_DAYS } from "@/lib/site";

export const metadata = {
  title: "Terms of Service | STRENDEX",
  description: "The terms for using Strendex and buying a Performance Blueprint.",
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service">
      <LegalSection title="1. About these terms">
        <p>
          Strendex (strendex.fit) is operated by Ryan Woods, Ontario, Canada (contact: <ContactEmail />). By using
          Strendex you agree to these terms.
        </p>
      </LegalSection>

      <LegalSection title="2. Who can use Strendex">
        <p>
          You must be 16 or older to use Strendex. To buy a Performance Blueprint you must be 18 or older, or have a
          parent or guardian’s permission and use their payment method.
        </p>
      </LegalSection>

      <LegalSection title="3. Your Hybrid Score">
        <p>
          Your Hybrid Score and percentiles are estimates calculated from the numbers you enter, compared against
          Strendex’s reference dataset. That dataset is a model built from public powerlifting results, published
          strength studies and 5K race results (see our <LegalLink href="/methodology">Methodology</LegalLink>). Your
          score is a benchmark, not a certification.
        </p>
      </LegalSection>

      <LegalSection title="4. The Performance Blueprint">
        <ul className={LEGAL_LIST}>
          <li>
            <strong className="text-white">What it is:</strong> a one-time purchase of {BLUEPRINT_PRICE} (tax included)
            for an 8-week training plan built from your results and answers. It’s a digital product, shown on screen
            shortly after payment.
          </li>
          <li>
            <strong className="text-white">What you get:</strong> one Blueprint per purchase, based on the information you
            provided. If your information was inaccurate, the plan may not suit you.
          </li>
          <li>
            <strong className="text-white">Accessing it later:</strong> your Blueprint is linked to the browser you bought
            it in by a cookie that lasts {ORDER_COOKIE_DAYS} days and is renewed each time you open your Blueprint. You
            also get a saved private link that opens your Blueprint in any browser. Anyone with that link can open your
            Blueprint, so keep it private. If you clear your cookies, switch devices, or don’t open it for{" "}
            {ORDER_COOKIE_DAYS} days and don’t have your saved link, you may lose access. Contact us and we’ll do our
            best to help.
          </li>
          <li>
            <strong className="text-white">How it’s made:</strong> parts of your Blueprint’s text are written by an AI
            model. All numbers are calculated by Strendex. Use your own judgement. Plans can contain mistakes, and you
            should adjust anything that doesn’t feel right.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="5. Payments">
        <p>
          Payments are processed by Stripe (via Link) as merchant of record. Stripe’s terms also apply to your payment.
        </p>
      </LegalSection>

      <LegalSection title="6. Refunds">
        <p>
          See our <LegalLink href="/refunds">Refund Policy</LegalLink>.
        </p>
      </LegalSection>

      <LegalSection title="7. Health and safety">
        <ul className={LEGAL_LIST}>
          <li>
            Strendex and the Performance Blueprint provide general training guidance. They are{" "}
            <strong className="text-white">not medical advice</strong>.
          </li>
          <li>
            Talk to a doctor before starting a new training plan, especially if you have an injury, a medical condition,
            or haven’t trained in a while.
          </li>
          <li>
            Stop exercising and get help if you feel pain, dizziness, chest discomfort or shortness of breath beyond
            normal effort.
          </li>
          <li>
            You train at your own risk. To the extent the law allows, Strendex is not responsible for injuries or health
            problems arising from using the site or a Blueprint.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="8. Leaderboard and submissions">
        <p>
          If you publish to the leaderboard, you allow Strendex to show your display name and results publicly. Don’t use
          offensive or misleading names, or submit numbers you didn’t achieve. We may remove any submission.
        </p>
      </LegalSection>

      <LegalSection title="9. Acceptable use">
        <p>
          Don’t misuse Strendex. That includes scraping or copying the site, interfering with it, or reselling or publicly
          sharing Blueprints.
        </p>
      </LegalSection>

      <LegalSection title="10. Ownership">
        <p>
          Strendex, including the scoring, the plan engine and Blueprint content, belongs to Strendex. You may use your
          Blueprint for your own personal training.
        </p>
      </LegalSection>

      <LegalSection title="11. No guarantees and limits">
        <ul className={LEGAL_LIST}>
          <li>Strendex is provided “as is”. We don’t guarantee any training result.</li>
          <li>To the extent the law allows, our total liability to you is limited to the amount you paid us.</li>
          <li>Nothing in these terms limits rights you have under consumer protection law that can’t be excluded.</li>
        </ul>
      </LegalSection>

      <LegalSection title="12. Changes">
        <p>
          We may update these terms. If we do, we’ll change the date at the top. Continuing to use Strendex means you
          accept the updated terms.
        </p>
      </LegalSection>

      <LegalSection title="13. Governing law">
        <p>These terms are governed by the laws of Ontario and the federal laws of Canada that apply there.</p>
      </LegalSection>
    </LegalPage>
  );
}
