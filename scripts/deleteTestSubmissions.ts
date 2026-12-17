/**
 * Back up, then delete, the self-reported test submissions made before launch.
 * Ryan runs this once, by hand, at launch. Nothing runs it automatically.
 *
 * It backs up every column to a file outside the repository, checks the file,
 * and only then deletes those exact rows. It stops without changing anything if
 * the number found is not the number you expected. Orders are not affected:
 * each one holds its own copy of the numbers it was sold with.
 *
 *   # Look only (the default):
 *   npx tsx scripts/deleteTestSubmissions.ts --expect 13 --before 2026-12-20T00:00:00Z
 *
 *   # Back up and delete:
 *   CONFIRM_DELETE=yes npx tsx scripts/deleteTestSubmissions.ts \
 *     --expect 13 --before 2026-12-20T00:00:00Z --commit
 */

import { homedir } from "node:os";
import { join } from "node:path";

import { createClient } from "@supabase/supabase-js";
import dotenv from "dotenv";

import { cleanUpTestSubmissions, type Submission } from "./lib/testSubmissions";

dotenv.config({ path: ".env.local", quiet: true });

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? "" : (process.argv[i + 1] ?? "");
};

async function main() {
  const commit = process.argv.includes("--commit");
  if (commit && process.env.CONFIRM_DELETE !== "yes") throw new Error("Set CONFIRM_DELETE=yes to delete.");

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing the Supabase settings in .env.local.");
  console.log(`Database: ${new URL(url).host}`);
  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const done = await cleanUpTestSubmissions(
    {
      async list(before) {
        const { data, error, count } = await supabase
          .from("submissions")
          .select("*", { count: "exact" })
          .eq("provenance", "self_reported")
          .lt("created_at", before)
          .order("created_at");
        if (error) throw new Error(`Could not read submissions: ${error.message}`);
        if (count !== data.length) throw new Error("The database returned only part of the list.");
        return data as Submission[];
      },
      async remove(ids) {
        const { data, error } = await supabase
          .from("submissions")
          .delete()
          .in("id", ids)
          .eq("provenance", "self_reported")
          .select("id");
        if (error) throw new Error(`Could not delete: ${error.message}`);
        return data.map((r) => r.id as Submission["id"]);
      },
    },
    {
      expect: Number(arg("expect")),
      before: arg("before"),
      backupDir: join(homedir(), "strendex-backups"),
      commit,
      log: console.log,
    },
  );
  if (done.backup) console.log(`Deleted ${done.deleted} test submissions.`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : "Unknown error");
  process.exit(1);
});
