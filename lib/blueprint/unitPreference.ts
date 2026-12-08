// The athlete's chosen report units (kg / lb and km / mi), remembered in the
// browser, and the distance unit the report opens on from the browser's region. Storage can be missing, full or blocked (private browsing, embedded
// views), so every read and write is guarded and falls back to the plan's own
// defaults. Nothing here is sent anywhere.

import type { ReportUnits, RunUnit } from "./types";

export const UNITS_STORAGE_KEY = "strendex.blueprint.units";

/** A saved value, if it is a complete, valid pair of units. */
export function parseUnits(raw: string | null): ReportUnits | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null) return null;
    const { weight, run } = v as Record<string, unknown>;
    if ((weight === "kg" || weight === "lb") && (run === "km" || run === "mi")) return { weight, run };
    return null;
  } catch {
    return null;
  }
}

/** The saved value as stored, or null when there is none or storage can't be read. */
export function readSavedUnits(storage: Pick<Storage, "getItem"> | null | undefined): string | null {
  try {
    return storage?.getItem(UNITS_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

/** The saved units, or `fallback` when there are none or storage can't be read. */
export function loadUnits(storage: Pick<Storage, "getItem"> | null | undefined, fallback: ReportUnits): ReportUnits {
  return parseUnits(readSavedUnits(storage)) ?? fallback;
}

/** Remembers the choice; a storage failure is ignored and the page carries on. */
export function saveUnits(storage: Pick<Storage, "setItem"> | null | undefined, units: ReportUnits): void {
  try {
    storage?.setItem(UNITS_STORAGE_KEY, JSON.stringify({ weight: units.weight, run: units.run }));
  } catch {
    // Not remembered this time; the choice still applies on the page.
  }
}

/** Calls `onChange` when another tab changes the saved units. */
export function subscribeToSavedUnits(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (e: StorageEvent) => {
    if (e.key === null || e.key === UNITS_STORAGE_KEY) onChange();
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

/** window.localStorage, or null where reading it throws or there is no window. */
export function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

// ---- The viewer's region: the distance unit the report opens on ---------------

/** Regions that measure road distance in miles. */
export const MILE_REGIONS: readonly string[] = ["US", "LR", "MM"];

/**
 * The region of a BCP 47 language tag ("en-US" → "US", "zh-Hant-TW" → "TW",
 * "es-419" → "419"), or null when the tag names none ("en") or is not a tag.
 */
export function regionOf(tag: string | null | undefined): string | null {
  if (typeof tag !== "string" || tag.trim() === "") return null;
  const clean = tag.trim().replace(/_/g, "-");
  try {
    const region = new Intl.Locale(clean).region;
    if (region) return region.toUpperCase();
  } catch {
    // Not a well-formed tag: read the subtags directly.
  }
  // Language, then optional script (4 letters), then region (2 letters or 3 digits).
  const parts = clean.split("-");
  for (const part of parts.slice(1)) {
    if (/^[a-z]{2}$/i.test(part) || /^\d{3}$/.test(part)) return part.toUpperCase();
    if (!/^[a-z]{4}$/i.test(part)) return null;
  }
  return null;
}

/** "mi" for a US, Liberian or Myanmar browser; otherwise "km". */
export function runUnitForLanguage(tag: string | null | undefined): RunUnit {
  const region = regionOf(tag);
  return region !== null && MILE_REGIONS.includes(region) ? "mi" : "km";
}

/** The browser's distance unit, or null where there is no browser (the server render). */
export function browserRunUnit(): RunUnit | null {
  try {
    return typeof navigator === "undefined" ? null : runUnitForLanguage(navigator.language);
  } catch {
    return null;
  }
}

/** Calls `onChange` when the browser's language changes. */
export function subscribeToLanguage(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("languagechange", onChange);
  return () => window.removeEventListener("languagechange", onChange);
}
