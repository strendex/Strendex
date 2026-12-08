// /refunds — from docs/legal/strendex-legal-drafts.md. Change the email or the
// date in lib/site.ts, not here.

import { ContactEmail, LegalPage, LegalSection } from "@/components/LegalPage";
import { BLUEPRINT_PRICE } from "@/lib/athleteReview/pricing";

export const metadata = {
  title: "Refund Policy | STRENDEX",
  description: "Refunds for the Performance Blueprint: 14 days, no questions asked.",
};

export default function RefundsPage() {
  return (
    <LegalPage title="Refund Policy">
      <LegalSection title="14 days, no questions asked">
        <p>
          If you’re not happy with your Performance Blueprint, email <ContactEmail /> within 14 days of buying it. Include
          the email address you paid with and roughly when you bought it. We’ll refund the full {BLUEPRINT_PRICE} to your
          original payment method.
        </p>
      </LegalSection>

      <LegalSection title="If something went wrong">
        <p>
          If your Blueprint didn’t generate, or was clearly broken, we’ll fix it or refund you in full, even after 14 days
          (up to 60 days).
        </p>
      </LegalSection>

      <LegalSection title="What happens after a refund">
        <p>Once a refund is issued, access to that Blueprint ends.</p>
      </LegalSection>

      <LegalSection title="Timing">
        <p>Refunds usually appear within 5–10 business days, depending on your bank.</p>
      </LegalSection>

      <LegalSection title="Payments through Stripe">
        <p>
          Stripe (via Link) is the merchant of record for your purchase and may also handle refunds or disputes. Please
          contact us first: it’s usually the fastest way to sort things out.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
