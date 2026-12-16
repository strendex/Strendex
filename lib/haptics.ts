// Short vibrations, where the device supports them (Android). iOS has no
// navigator.vibrate, and browsers refuse it before the first tap on a page:
// both are silent no-ops. For the moments below only, never for option taps.

export const HAPTICS = {
  /** A Continue that moved on to the next screen. */
  continue: 10,
  /** The score appeared. */
  score: [12, 40, 12],
  /** The report opened after payment. */
  report: 15,
} as const;

export function haptic(moment: keyof typeof HAPTICS): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  const pattern = HAPTICS[moment];
  try {
    navigator.vibrate(typeof pattern === "number" ? pattern : [...pattern]);
  } catch {
    // Blocked: nothing to do.
  }
}
