// Canonical scoring domain (v2).
//
// PURE MODULE — no database, HTTP, environment, or React dependencies.
// Import from "@/lib/scoring/core" anywhere a canonical score is needed.

export * from "./constants";
export * from "./errors";
export * from "./types";
export * from "./units";
export * from "./hashing";
export * from "./formulas";
export * from "./validation";
export * from "./canonical";
export * from "./engines";
export { SEXES, isSex, type Sex } from "./v3/strength";
