// The 3.0.0 reference dataset, read from the files scripts/scoring-dataset
// builds. Used by the script that creates the draft row and by the tests, so
// both use exactly the same dataset.

import endurance from "../../data/scoring/3.0.0/endurance.json";
import strength from "../../data/scoring/3.0.0/strength.json";
import type { ScoringDatasetSnapshot } from "../../lib/scoring/core";
import { prepareDraft, type PreparedDraft } from "./datasetDraft";

export const MODELLED_DATASET_LABEL = "2026-12 public data model";

export function modelledDraft(): PreparedDraft {
  return prepareDraft({
    label: MODELLED_DATASET_LABEL,
    kind: "modelled_public",
    scoreVersion: "3.0.0",
    strengthReference: strength.male,
    enduranceReference: endurance.male,
    female: { strengthReference: strength.female, enduranceReference: endurance.female },
    sourceCounts: {
      men_race_finishes: endurance.source.male.runners,
      women_race_finishes: endurance.source.female.runners,
    },
  });
}

/** The same dataset as the scorer sees it once it has been loaded. */
export function modelledSnapshot(datasetVersionId: string): ScoringDatasetSnapshot {
  return { ...modelledDraft(), datasetVersionId };
}
