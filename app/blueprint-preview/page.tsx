// Design preview of the Performance Blueprint v2 report, rendered with a
// fictional sample athlete and placeholder AI text — no payment, no database,
// no AI call. 404 everywhere except a Vercel preview deployment or `next dev`
// (lib/blueprint/previewAccess.ts). Not linked from anywhere.
//
//   /blueprint-preview            sample a (the reference athlete)
//   /blueprint-preview?athlete=e  samples a–f (lib/blueprint/devSample.ts)

import type { Metadata } from "next";
import { notFound } from "next/navigation";

import BlueprintReportV2 from "@/app/athlete-review/components/blueprint-v2/BlueprintReportV2";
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
  searchParams: Promise<{ athlete?: string | string[] }>;
}) {
  if (!previewAllowed(process.env)) notFound();
  const { athlete } = await searchParams;
  const id: SampleId = typeof athlete === "string" && (SAMPLE_IDS as readonly string[]).includes(athlete) ? (athlete as SampleId) : "a";
  return <BlueprintReportV2 result={sampleResult(id)} />;
}
