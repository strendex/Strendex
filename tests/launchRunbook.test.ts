// docs/launch-runbook.md must stay exactly in step with the files it pastes.
// The SQL itself is rehearsed in a throwaway Postgres by tests/sql/run-launch.sh.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { launchDatasetSql, OUTPUT } from "../scripts/printLaunchDatasetSql";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const runbook = read("docs/launch-runbook.md");
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

describe("launch runbook", () => {
  it("prints every appendix exactly as the file in the repo", () => {
    const blocks = [...runbook.matchAll(/<!-- file: (\S+) -->\n```sql\n([\s\S]*?)```\n<!-- end file -->/g)];
    assert.equal(blocks.length, 8);
    for (const [, path, body] of blocks) {
      const file = read(path);
      assert.equal(body, file.endsWith("\n") ? file : `${file}\n`, path);
    }
  });

  it("names only files that exist", () => {
    for (const [, path] of runbook.matchAll(/~\/strendex-blueprint\/(\S+\.(?:sql|sh))/g)) {
      assert.ok(existsSync(new URL(path, root)), path);
    }
  });

  it("the draft dataset SQL is current, and the script and runbook carry its fingerprint", () => {
    const sql = read(OUTPUT);
    assert.equal(sql, launchDatasetSql(), "run: npx tsx scripts/printLaunchDatasetSql.ts");
    const fingerprint = sha256(sql);
    assert.match(read("scripts/launch/create-draft-dataset.sh"), new RegExp(`^SHA=${fingerprint}$`, "m"));
    assert.ok(runbook.includes(fingerprint));
  });

  it("states the rollback targets and rules", () => {
    assert.ok(runbook.includes("dpl_75yZGSTEZuTTTTu2hiH5Jm7kqPzh"));
    assert.ok(runbook.includes("migrations/undo/20261216_01_score_version_3_undo.sql"));
    assert.match(runbook, /Once a real customer has bought a Blueprint, rollback is no longer an option/);
    assert.ok(runbook.includes("BACKUP COMPLETE AND VERIFIED"));
    assert.ok(runbook.includes("https://www.strendex.fit/api/health"));
    assert.ok(runbook.includes('{"status":"ok","database":"ok"}'));
  });
});
