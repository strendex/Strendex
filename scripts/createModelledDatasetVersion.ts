/**
 * Create the DRAFT 3.0.0 reference dataset (kind `modelled_public`).
 *
 * Reads data/scoring/3.0.0/strength.json and endurance.json, which are built by
 * scripts/scoring-dataset. It reads no submissions, changes none, and never
 * activates anything: activation is a separate SQL step the owner runs (see the
 * header of migrations/20261216_01_score_version_3.sql, which must be applied
 * first).
 *
 *   # 1. Look only (default — no database contact):
 *   npx tsx scripts/createModelledDatasetVersion.ts
 *
 *   # 2. Create the draft, naming the Supabase project it is meant for. It stops
 *   #    if .env.local points at any other project:
 *   CONFIRM_CREATE_DRAFT=yes npx tsx scripts/createModelledDatasetVersion.ts --commit --project=<project ref>
 */

import { createClient } from "@supabase/supabase-js";
import dotenv from "dotenv";

import { DatasetDraftError, insertDraft, printDraftSummary } from "./lib/datasetDraft";
import { modelledDraft } from "./lib/modelledDataset";

async function main() {
  const draft = modelledDraft();
  printDraftSummary(draft, 0, {});

  if (!process.argv.includes("--commit")) {
    console.log("Inspection only. Re-run with --commit to create the draft.");
    return;
  }
  if (process.env.CONFIRM_CREATE_DRAFT !== "yes") {
    throw new DatasetDraftError("Set CONFIRM_CREATE_DRAFT=yes to create the draft.");
  }

  dotenv.config({ path: ".env.local", quiet: true });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new DatasetDraftError("NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing from .env.local.");
  const host = new URL(url).host;
  const project = process.argv.find((arg) => arg.startsWith("--project="))?.slice("--project=".length);
  if (!project || host !== `${project}.supabase.co`) {
    throw new DatasetDraftError(`.env.local points at ${host}. Pass --project=<ref> with the project you mean.`);
  }
  console.log(`Target: ${host}`);

  const id = await insertDraft(createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }), draft);
  console.log(`Created DRAFT dataset version ${id}. It is NOT active.`);
}

main().catch((e: unknown) => {
  console.error(e instanceof DatasetDraftError ? `Refusing: ${e.message}` : e instanceof Error ? e.message : "Unknown error");
  process.exit(1);
});
