// Prints the fixture Blueprint response as JSON, for rendering the report
// locally without OpenAI: a browser test intercepts POST /api/athlete-review in
// the browser and answers with this. No route is added and nothing is called.
//
//   node --import tsx tests/fixtures/printBlueprintFixture.ts [raise_score|strength] > blueprint.json

import { FIXTURE_ANSWERS, fixtureResponse } from "./blueprint";
import type { GoalOption } from "../../lib/athleteReview/types";

const goal = (process.argv[2] ?? "raise_score") as GoalOption;
process.stdout.write(JSON.stringify(fixtureResponse({ answers: { ...FIXTURE_ANSWERS, primaryGoal: goal } })));
