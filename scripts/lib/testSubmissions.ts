// Back up, then delete, the self-reported test submissions made before launch.
// The steps live here, away from the command line, so they can be tested.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export class TestSubmissionsError extends Error {}

export type Submission = Record<string, unknown> & { id: string | number; created_at: string };

/** The only two things this job may ask of the database. */
export type TestSubmissionStore = {
  /** Every self-reported submission created before `before`, all columns. */
  list(before: string): Promise<Submission[]>;
  /** Delete exactly these rows; returns the ids that were deleted. */
  remove(ids: Submission["id"][]): Promise<Submission["id"][]>;
};

export type CleanupOptions = {
  expect: number;
  before: string;
  backupDir: string;
  commit: boolean;
  log?: (line: string) => void;
};

export async function cleanUpTestSubmissions(store: TestSubmissionStore, o: CleanupOptions): Promise<{ backup: string | null; deleted: number }> {
  const log = o.log ?? (() => {});
  if (!Number.isInteger(o.expect) || o.expect < 1) throw new TestSubmissionsError("--expect must be a whole number above 0.");
  if (!Number.isFinite(Date.parse(o.before))) throw new TestSubmissionsError("--before must be a date and time.");

  const rows = await store.list(o.before);
  log(`Self-reported submissions created before ${o.before}: ${rows.length}`);
  for (const r of rows) log(`  ${r.created_at}  score ${r.hq_score}  ${r.status}  ${r.visibility}`);

  // Real people submit the same kind of row, so a surprise is never deleted.
  if (rows.length !== o.expect) {
    throw new TestSubmissionsError(`Expected ${o.expect} but found ${rows.length}. Nothing was changed.`);
  }
  if (!o.commit) {
    log("Dry run. Nothing was changed.");
    return { backup: null, deleted: 0 };
  }

  mkdirSync(o.backupDir, { recursive: true });
  const backup = join(o.backupDir, `test-submissions-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  const text = JSON.stringify(rows, null, 2);
  writeFileSync(backup, text, { flag: "wx", mode: 0o600 });
  if (readFileSync(backup, "utf8") !== text) throw new TestSubmissionsError("The backup could not be read back. Nothing was deleted.");
  log(`Backup saved and checked: ${backup}`);

  const ids = rows.map((r) => r.id);
  const gone = await store.remove(ids);
  if (gone.length !== ids.length) {
    throw new TestSubmissionsError(`Deleted ${gone.length} of ${ids.length}. The backup has all of them: ${backup}`);
  }
  return { backup, deleted: gone.length };
}
