// /find-my-results: resend the links to every result saved for an email.

import type { Metadata } from "next";
import Link from "next/link";

import EmailLookupForm from "@/components/email/EmailLookupForm";
import { FIND_RESULTS_MESSAGE } from "@/lib/email/consent";

export const metadata: Metadata = {
  title: "Find my results | STRENDEX",
  description: "Get the links to your saved Strendex results by email.",
  robots: { index: false, follow: true },
};

export default function FindMyResultsPage() {
  return (
    <div className="mx-auto w-full max-w-md">
      <h1 className="type-h1 text-white">Find my results</h1>
      <p className="mt-3 text-base text-white/60">
        Enter the email address you sent your results to. We’ll email you a link to each result saved for it.
      </p>
      <EmailLookupForm endpoint="/api/email/find-results" submitLabel="Email me my links" doneMessage={FIND_RESULTS_MESSAGE} />
      <p className="mt-8 text-sm text-white/50">
        Bought a Performance Blueprint?{" "}
        <Link href="/lost-your-plan" className="underline underline-offset-2 hover:text-white/80">
          Find your plan
        </Link>
      </p>
    </div>
  );
}
