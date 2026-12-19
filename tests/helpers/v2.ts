// The scoring calls, fixed to score version 2.0.0, for tests of its rules. It is
// no longer the live version, but results and paid Blueprints made with it are
// still read and rebuilt, so these tests must keep passing unchanged.

import * as core from "../../lib/scoring/core";
import * as service from "../../lib/server/scoreService";

export const SCORE_VERSION = "2.0.0";

export const parseCanonicalBenchmark = (input: Parameters<typeof core.parseCanonicalBenchmark>[0]) =>
  core.parseCanonicalBenchmark(input, SCORE_VERSION);

export const computeCanonicalScore = (...[benchmark, dataset]: Parameters<typeof core.computeCanonicalScore>) =>
  core.computeCanonicalScore(benchmark, dataset, SCORE_VERSION);

export const assertDatasetUsable = (dataset: Parameters<typeof core.assertDatasetUsable>[0]) =>
  core.assertDatasetUsable(dataset, SCORE_VERSION);

export const createCanonicalResult = (...[repository, fields]: Parameters<typeof service.createCanonicalResult>) =>
  service.createCanonicalResult(repository, fields, SCORE_VERSION);

/** As createCanonicalResult, but with rankings open, for tests of publication and placement. */
export const createCanonicalResultRankingsOpen = (...[repository, fields]: Parameters<typeof service.createCanonicalResult>) =>
  service.createCanonicalResult(repository, fields, SCORE_VERSION, true);
