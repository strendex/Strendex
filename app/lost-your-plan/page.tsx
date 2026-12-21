// /lost-your-plan: resend the link to every Blueprint bought with an email.

import type { Metadata } from "next";
import Link from "next/link";

import EmailLookupForm from "@/components/email/EmailLookupForm";
import { LOST_PLAN_MESSAGE } from "@/lib/email/consent";

export const metadata: Metadata = {
  title: "Lost your plan? | STRENDEX",
  description: "Get the link to your Performance Blueprint by email.",
  robots: { index: false, follow: true },
};

export default function LostYourPlanPage() {
  return (
    <div className="mx-auto w-full max-w-md">
      <h1 className="type-h1 text-white">Lost your plan?</h1>
      <p className="mt-3 text-base text-white/60">
        Enter the email address you paid with. We’ll email you the link to each Performance Blueprint bought with it.
      </p>
      <EmailLookupForm endpoint="/api/email/lost-plan" submitLabel="Email me my plan" doneMessage={LOST_PLAN_MESSAGE} />
      <p className="mt-8 text-sm text-white/50">
        Looking for a calculator result?{" "}
        <Link href="/find-my-results" className="underline underline-offset-2 hover:text-white/80">
          Find my results
        </Link>
      </p>
    </div>
  );
}
