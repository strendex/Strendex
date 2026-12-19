// Design preview of the Performance Blueprint v2 report, rendered with a
// fictional sample athlete and placeholder AI text — no payment, no database,
// no AI call. 404 everywhere except a Vercel preview deployment or `next dev`
// (lib/blueprint/previewAccess.ts). Not linked from anywhere.
//
//   /blueprint-preview                      sample a (the reference athlete)
//   /blueprint-preview?athlete=e            samples a–f (lib/blueprint/devSample.ts)
//   /blueprint-preview?athlete=b&opening=1  b or e with the model's opening passage,
//                                           shown with the prompt's approved example

import type { Metadata } from "next";
import { notFound } from "next/navigation";

import BlueprintReport from "@/app/athlete-review/components/blueprint-v2/BlueprintReport";
import { OPENING_STYLE_EXAMPLES } from "@/lib/blueprint/aiText/prompt";
import { SAMPLE_IDS, sampleResult, type SampleId } from "@/lib/blueprint/devSample";
import { previewAllowed } from "@/lib/blueprint/previewAccess";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Blueprint preview",
  robots: { index: false, follow: false },
};

export default async function BlueprintPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ athlete?: string | string[]; opening?: string | string[] }>;
}) {
  if (!previewAllowed(process.env)) notFound();
  const { athlete, opening } = await searchParams;
  const id: SampleId = typeof athlete === "string" && (SAMPLE_IDS as readonly string[]).includes(athlete) ? (athlete as SampleId) : "a";
  const result = sampleResult(id);
  const example = opening === "1" ? OPENING_STYLE_EXAMPLES.find((e) => e.sample === id) : undefined;
  if (example) result.aiText = { summaryLead: result.aiText.summaryLead, summary: null, why: null, opening: [...example.paragraphs] };
  return <BlueprintReport result={result} />;
}
