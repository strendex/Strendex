// The study credits on /methodology/studies match the dataset's own list.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

import { STRENGTH_STUDIES } from "../lib/strengthStudies";

it("credits the same 40 studies as the dataset's own list", () => {
  const listed = readFileSync("scripts/scoring-dataset/STUDIES.md", "utf8")
    .split("\n")
    .filter((line) => /^\d+\. /.test(line))
    .map((line) => line.replace(/^\d+\. /, "").replace(/\[(.+?)\]\(.+\)$/, "$1"));
  assert.equal(listed.length, 40);
  assert.deepEqual(STRENGTH_STUDIES.map((s) => `${s.authors}. ${s.title}. ${s.licence}. ${s.url}`), listed);
});
