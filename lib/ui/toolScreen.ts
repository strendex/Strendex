"use client";

// Which screen the calculator (/tool) is showing, for the shared header: during
// the steps it is only the logo over the photo; on the results it is the full
// header. The calculator sets it; components/Header.tsx reads it.

import { useSyncExternalStore } from "react";

export type ToolScreen = "steps" | "results";

let current: ToolScreen = "steps";
const listeners = new Set<() => void>();

export function setToolScreen(next: ToolScreen): void {
  if (next === current) return;
  current = next;
  listeners.forEach((notify) => notify());
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

export function useToolScreen(): ToolScreen {
  return useSyncExternalStore(subscribe, () => current, () => "steps");
}
