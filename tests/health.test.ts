import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { HEALTH_REUSE_MS, createHealthHandler } from "@/lib/server/health";

const OK = { status: "ok", database: "ok" };
const ERROR = { status: "error", database: "error" };

/** Runs with console.error captured, so failures stay quiet and checkable. */
async function captured<T>(run: () => Promise<T>): Promise<{ result: T; logs: string }> {
  const original = console.error;
  const lines: string[] = [];
  console.error = (...args: unknown[]) => void lines.push(args.join(" "));
  try {
    return { result: await run(), logs: lines.join("\n") };
  } finally {
    console.error = original;
  }
}

test("healthy: 200, the exact text the monitor looks for, never cached", async () => {
  const res = await createHealthHandler({ readActiveDataset: async () => true })();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const text = await res.text();
  assert.deepEqual(JSON.parse(text), OK);
  assert.ok(text.includes('"database":"ok"'));
});

test("no active dataset: 503", async () => {
  const { result, logs } = await captured(createHealthHandler({ readActiveDataset: async () => false }));
  assert.equal(result.status, 503);
  assert.deepEqual(await result.json(), ERROR);
  assert.match(logs, /no_active_dataset/);
});

test("database error: 503, with no detail returned or logged", async () => {
  const { result, logs } = await captured(
    createHealthHandler({
      readActiveDataset: async () => {
        throw new Error("SECRET host db.example refused");
      },
    }),
  );
  assert.equal(result.status, 503);
  const text = await result.text();
  assert.deepEqual(JSON.parse(text), ERROR);
  assert.ok(!text.includes('"database":"ok"'));
  assert.match(logs, /read_failed/);
  assert.doesNotMatch(logs, /SECRET/);
});

test("a read that never answers: 503 after the timeout, and the read is aborted", async () => {
  let aborted = false;
  const { result, logs } = await captured(
    createHealthHandler({
      timeoutMs: 20,
      readActiveDataset: (signal) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("aborted"));
          });
        }),
    }),
  );
  assert.equal(result.status, 503);
  assert.ok(aborted);
  assert.match(logs, /"reason":"timeout"/);
});

test("repeated and simultaneous calls share one good read for 30 seconds", async () => {
  let reads = 0;
  let clock = 1_000;
  const handle = createHealthHandler({
    now: () => clock,
    readActiveDataset: async () => {
      reads += 1;
      return true;
    },
  });
  await Promise.all([handle(), handle(), handle()]);
  clock += HEALTH_REUSE_MS - 1;
  await handle();
  assert.equal(reads, 1);
  clock += 1;
  await handle();
  assert.equal(reads, 2);
});

test("a failure is never reused, so recovery shows on the next call", async () => {
  let up = false;
  const handle = createHealthHandler({ readActiveDataset: async () => up });
  const { result } = await captured(handle);
  assert.equal(result.status, 503);
  up = true;
  assert.equal((await handle()).status, 200);
});

test("the route follows the live score version and reads only the dataset id", () => {
  const route = readFileSync(new URL("../app/api/health/route.ts", import.meta.url), "utf8");
  assert.match(route, /\.eq\("score_version", SCORE_VERSION\)/);
  assert.doesNotMatch(route, /\d+\.\d+\.\d+/);
  assert.deepEqual([...route.matchAll(/\.from\("([^"]+)"\)/g)].map((m) => m[1]), ["scoring_dataset_versions"]);
  assert.match(route, /\.select\("id"\)/);
});
