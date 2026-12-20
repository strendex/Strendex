// /email/confirm#c=…&k=…: the "Yes, send me training insights" link.
// The key is in the fragment, which only the browser sees. Never indexed.

import type { Metadata } from "next";

import MarketingLinkAction from "@/components/email/MarketingLinkAction";

export const metadata: Metadata = {
  title: "Confirm training insights | STRENDEX",
  robots: { index: false, follow: false },
};

export default function EmailConfirmPage() {
  return <MarketingLinkAction action="confirm" />;
}
