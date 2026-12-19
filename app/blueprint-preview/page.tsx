// Design preview of the Performance Blueprint v2 report, rendered with a
// fictional sample athlete and placeholder AI text — no payment, no database,
// no AI call. 404 everywhere except a Vercel preview deployment or `next dev`
// (lib/blueprint/previewAccess.ts). Not linked from anywhere.
//
//   /blueprint-preview                      sample a (the reference athlete)
//   /blueprint-preview?athlete=e            samples a–f (lib/blueprint/devSample.ts)
//   /blueprint-preview?athlete=b&opening=1  b or e with an opening passage in place:
//                                           the owner's approved one (APPROVED_OPENINGS)

import type { Metadata } from "next";
import { notFound } from "next/navigation";

import BlueprintReport from "@/app/athlete-review/components/blueprint-v2/BlueprintReport";
import { APPROVED_OPENINGS, SAMPLE_IDS, sampleResult, type SampleId } from "@/lib/blueprint/devSample";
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
  const approved = opening === "1" ? APPROVED_OPENINGS[id] : undefined;
  if (approved) result.aiText = { summaryLead: result.aiText.summaryLead, summary: null, why: null, opening: [...approved] };
  return <BlueprintReport result={result} />;
}
