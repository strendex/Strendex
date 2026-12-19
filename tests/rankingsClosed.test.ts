// Rankings closed: one switch (RANKINGS_OPEN in lib/leaderboard.ts) keeps every
// rankings surface shut until there are real athletes to rank. While it is off:
// /rankings sends visitors to the calculator, the calculator shows no rankings
// surface, nothing links to /rankings, and POST /api/score saves a requested
// "public" result as "private", so hand-made public entries cannot pile up and
// all appear the day rankings open.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { RANKINGS_OPEN } from "../lib/leaderboard";
import type { ScoreRequestFields } from "../lib/server/scoreService";
import type { PersistResultInput, PersistedResult, ScoreRepository } from "../lib/server/scoreRepository";
import { around, makeSnapshot } from "./helpers/dataset";
import { createCanonicalResult, createCanonicalResultRankingsOpen } from "./helpers/v2";

const ACTIVE = "8bd76e2f-4cfb-47f0-8407-e5b812a6709d";
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

class Repo implements ScoreRepository {
  placementCalls = 0;
  persisted: PersistResultInput[] = [];
  async loadActiveDataset() {
    return makeSnapshot(around(66.9, 20, 20), around(59.1, 20, 20), { datasetVersionId: ACTIVE });
  }
  async loadDatasetVersion() { return null; }
  async persistResult(input: PersistResultInput) {
    this.persisted.push(input);
    const result: PersistedResult = {
      publicResultId: input.publicResultId, calculatedAt: input.calculatedAt, hybridScore: input.hybridScore,
      strengthIndex: input.strengthIndex, enduranceIndex: input.enduranceIndex,
      strengthPercentile: input.strengthPercentile, endurancePercentile: input.endurancePercentile,
      tier: input.tier, archetype: input.archetype, moderationStatus: input.moderationStatus,
      visibility: input.visibility, provenance: input.provenance, verificationStatus: input.verificationStatus,
      scoreVersion: input.scoreVersion, datasetVersionId: input.datasetVersionId, datasetLabel: input.datasetLabel,
      datasetKind: input.datasetKind, datasetSampleSize: input.datasetSampleSize,
      datasetConfidence: input.datasetConfidence, originalUnitSystem: input.originalUnitSystem,
      originalBodyweight: input.originalBodyweight, originalBench: input.originalBench,
      originalSquat: input.originalSquat, originalDeadlift: input.originalDeadlift,
    };
    return { result, replayed: false };
  }
  async loadPlacement() {
    this.placementCalls++;
    return { rank: 1, total: 1 };
  }
}

function request(visibility: string): ScoreRequestFields {
  return {
    display_name: "Hand Made", unit_system: "kg", bodyweight: 90, bench: 110, squat: 150, deadlift: 190,
    run_distance: "5k", run_seconds: 1500, visibility, idempotency_key: "rankings-closed-0001",
  };
}

describe("rankings closed", () => {
  it("ships closed", () => {
    assert.equal(RANKINGS_OPEN, false);
  });

  it("a requested public result is saved as private, without an error or a placement", async () => {
    const repo = new Repo();
    const { result } = await createCanonicalResult(repo, request("public"));
    assert.equal(repo.persisted[0].visibility, "private", "what reaches the database");
    assert.equal(result.visibility, "private", "what the caller is told");
    assert.equal(result.leaderboard, null);
    assert.equal(repo.placementCalls, 0);
  });

  it("the saved request is the private one, so a retry of the public request replays it", async () => {
    const pub = new Repo();
    const priv = new Repo();
    await createCanonicalResult(pub, request("public"));
    await createCanonicalResult(priv, request("private"));
    assert.equal(pub.persisted[0].requestFingerprint, priv.persisted[0].requestFingerprint);
  });

  it("private and unlisted requests are untouched", async () => {
    for (const visibility of ["private", "unlisted"]) {
      const repo = new Repo();
      await createCanonicalResult(repo, request(visibility));
      assert.equal(repo.persisted[0].visibility, visibility);
    }
  });

  it("an invalid visibility is still refused, not quietly saved", async () => {
    await assert.rejects(createCanonicalResult(new Repo(), request("everyone")), /visibility/i);
  });

  it("with rankings open, a public result stays public and is placed", async () => {
    const repo = new Repo();
    const { result } = await createCanonicalResultRankingsOpen(repo, request("public"));
    assert.equal(repo.persisted[0].visibility, "public");
    assert.deepEqual(result.leaderboard, { rank: 1, total: 1 });
  });

  it("/rankings redirects to the calculator before it reads anything", () => {
    const page = read("../app/rankings/page.tsx");
    const gate = page.indexOf('if (!RANKINGS_OPEN) redirect("/tool");');
    assert.ok(gate > 0, "the redirect gate is there");
    assert.ok(gate < page.indexOf("loadRankings(getSupabaseAdmin())"), "and comes before the leaderboard read");
    assert.match(page, /import \{ redirect \} from "next\/navigation";/);
  });

  it("the calculator's rankings surfaces follow the same switch", () => {
    assert.match(read("../app/tool/page.tsx"), /const LEADERBOARD_PLACEMENT_AVAILABLE = RANKINGS_OPEN;/);
  });

  it("nothing else links to /rankings", () => {
    for (const path of ["../components/Header.tsx", "../components/Footer.tsx", "../app/page.tsx", "../app/methodology/page.tsx"]) {
      assert.doesNotMatch(read(path), /href="\/rankings"/, path);
    }
    // The home page's leaderboard band (which links to /rankings) is not rendered.
    assert.doesNotMatch(read("../app/page.tsx"), /import LeaderboardPreview/);
  });
});
