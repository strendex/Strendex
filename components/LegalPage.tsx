// Layout pieces shared by /privacy, /terms and /refunds, in the site's existing
// text-page style. The contact email and the effective date come from
// lib/site.ts.

import type { ReactNode } from "react";
import Link from "next/link";

import { CONTACT_EMAIL, LEGAL_EFFECTIVE_DATE } from "@/lib/site";

export const LEGAL_LIST = "mt-2 list-disc space-y-2 pl-5";
const LINK = "text-white underline underline-offset-4 hover:text-white/80";

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-3xl px-4 py-14">
      <h1 className="text-3xl font-semibold tracking-tight text-white">{title}</h1>
      <p className="mt-4 text-white/70 leading-relaxed">
        <span className="font-semibold text-white">Effective date:</span> {LEGAL_EFFECTIVE_DATE}
      </p>
      <div className="mt-10 space-y-8 text-white/70 leading-relaxed">{children}</div>
    </main>
  );
}

export function LegalSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-xl font-semibold text-white">{title}</h2>
      <div className="mt-2 space-y-3">{children}</div>
    </section>
  );
}

export function LegalSubhead({ children }: { children: ReactNode }) {
  return <h3 className="pt-2 font-semibold text-white">{children}</h3>;
}

export function ContactEmail() {
  return (
    <a className={LINK} href={`mailto:${CONTACT_EMAIL}`}>
      {CONTACT_EMAIL}
    </a>
  );
}

export function LegalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link className={LINK} href={href}>
      {children}
    </Link>
  );
}

export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className={LINK} href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}
