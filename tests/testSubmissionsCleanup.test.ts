import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { cleanUpTestSubmissions, type Submission } from "../scripts/lib/testSubmissions";

const rows: Submission[] = [1, 2, 3].map((id) => ({ id, created_at: `2026-10-0${id}T00:00:00Z`, hq_score: 50 + id, status: "approved", visibility: "public" }));

function setup(found = rows, removes = (ids: Submission["id"][]) => ids) {
  const backupDir = mkdtempSync(join(tmpdir(), "strendex-"));
  const removed: Submission["id"][][] = [];
  let filesAtDelete = -1;
  const store = {
    list: async () => found,
    remove: async (ids: Submission["id"][]) => {
      filesAtDelete = readdirSync(backupDir).length;
      removed.push(ids);
      return removes(ids);
    },
  };
  return { store, removed, backupDir, filesAtDelete: () => filesAtDelete, options: { expect: 3, before: "2026-12-20T00:00:00Z", backupDir } };
}

test("a dry run changes nothing and writes nothing", async () => {
  const s = setup();
  assert.deepEqual(await cleanUpTestSubmissions(s.store, { ...s.options, commit: false }), { backup: null, deleted: 0 });
  assert.deepEqual([s.removed.length, readdirSync(s.backupDir).length], [0, 0]);
});

test("a different count than expected stops before any backup or delete", async () => {
  const s = setup();
  await assert.rejects(cleanUpTestSubmissions(s.store, { ...s.options, expect: 13, commit: true }), /Expected 13 but found 3/);
  assert.deepEqual([s.removed.length, readdirSync(s.backupDir).length], [0, 0]);
});

test("the full backup exists before exactly those rows are deleted", async () => {
  const s = setup();
  const done = await cleanUpTestSubmissions(s.store, { ...s.options, commit: true });
  assert.equal(s.filesAtDelete(), 1);
  assert.deepEqual(s.removed, [[1, 2, 3]]);
  assert.deepEqual(JSON.parse(readFileSync(done.backup!, "utf8")), rows);
  assert.equal(done.deleted, 3);
});

test("a partial delete is reported, with where the backup is", async () => {
  const s = setup(rows, (ids) => ids.slice(1));
  await assert.rejects(cleanUpTestSubmissions(s.store, { ...s.options, commit: true }), /Deleted 2 of 3.*test-submissions-/);
});

test("a missing date or count is refused", async () => {
  const s = setup();
  await assert.rejects(cleanUpTestSubmissions(s.store, { ...s.options, before: "", commit: true }), /--before/);
  await assert.rejects(cleanUpTestSubmissions(s.store, { ...s.options, expect: Number("x"), commit: true }), /--expect/);
});
