# Notes for the independent reviewer

Known issues the owner has already decided to leave until after launch. Please
check the reasoning rather than take it as given.

## Seeded submissions are labelled "real" (production)

Checked read-only on 2026-12-17. `public.submissions` holds 547 rows:

| Rows | What they are | `provenance` | `data_source` |
|---|---|---|---|
| 500 | Seeded: three bulk inserts within 0.23 seconds on 2026-06-04 (488 approved, 12 pending) | `legacy_unknown` | `real` (wrong) |
| 34 | Entered one at a time through the old calculator, 2026-06-04 to 2026-09-22. A mix of the owner's tests and possibly real people | `legacy_unknown` | `real` (unproven) |
| 13 | Saved by the current calculator, 2026-09-29 to 2026-12-06 | `self_reported` | `real` |

- **Cause:** the `data_source` column defaults to `'real'`, so every row gets it.
- **Who reads it:** no code in this repository reads `data_source`.
- **Effect on 2.0.0:** 488 of the 519 rows in the active 2.0.0 reference dataset
  are seeded. Its kind is `legacy_mixed_provisional`, which says the origin is
  mixed and unverified.
- **Effect on 3.0.0:** none. Its dataset is built from public data
  (`scripts/scoring-dataset`), not from `submissions`.
- **Decision:** don't relabel before launch, and don't delete any rows.
