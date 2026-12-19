// The study list the Methodology sources line links to. Every study's licence
// asks for credit, so each has its authors, title, licence and link.

import Link from "next/link";

import { STRENGTH_STUDIES } from "@/lib/strengthStudies";

export const metadata = {
  title: "Published strength studies | STRENDEX",
  description: "The published strength studies used in the Strendex reference dataset.",
};

export default function StudiesPage() {
  return (
    <main className="mx-auto max-w-3xl py-14 sm:px-4">
      <h1 className="type-h1 text-white">Published strength studies</h1>
      <p className="mt-4 text-white/70 leading-relaxed">
        Used in the Strendex reference dataset (adapted). See our{" "}
        <Link className="text-white underline" href="/methodology">Methodology</Link>.
      </p>
      <ol className="mt-10 list-decimal space-y-4 pl-8 text-white/70 leading-relaxed">
        {STRENGTH_STUDIES.map((study) => (
          <li key={study.url}>
            {study.authors}. {study.title}. {study.licence}.{" "}
            <a
              className="break-words text-white underline"
              href={study.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              {study.url}
            </a>
          </li>
        ))}
      </ol>
    </main>
  );
}
