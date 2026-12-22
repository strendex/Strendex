// The calculator's own source: the page and every piece it is built from. A
// check that something is NOT in the calculator has to look at all of them.

import { readFileSync, readdirSync } from "node:fs";

const COMPONENTS = new URL("../../app/tool/components/", import.meta.url);

export const TOOL_FILES: readonly string[] = [
  "../app/tool/page.tsx",
  ...readdirSync(COMPONENTS)
    .filter((file) => /\.tsx?$/.test(file))
    .sort()
    .map((file) => `../app/tool/components/${file}`),
];

/** Every calculator file, one after another. */
export function toolSource(): string {
  return TOOL_FILES.map((file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8")).join("\n");
}
