// /email/preferences#c=…&k=…: the "Manage email preferences" link in every email. Unsubscribes from training insights and updates on opening.
// The key is in the fragment, which only the browser sees. Never indexed.

import type { Metadata } from "next";

import MarketingLinkAction from "@/components/email/MarketingLinkAction";

export const metadata: Metadata = {
  title: "Email preferences | STRENDEX",
  robots: { index: false, follow: false },
};

export default function EmailPreferencesPage() {
  return <MarketingLinkAction action="unsubscribe" />;
}
