// /athlete-review/open#order=…&key=…: a saved Blueprint link. The link's order
// and key are in the fragment, which only the browser sees. Never indexed.

import type { Metadata } from "next";

import OpenSavedLink from "./OpenSavedLink";

export const metadata: Metadata = {
  title: "Open your Blueprint",
  robots: { index: false, follow: false },
};

export default function OpenSavedLinkPage() {
  return (
    <div className="mx-auto w-full max-w-xl py-2 sm:py-4">
      <OpenSavedLink />
    </div>
  );
}
