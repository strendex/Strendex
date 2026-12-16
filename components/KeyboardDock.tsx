"use client";

// The on-screen keyboard covers the bottom of the page without resizing it, so
// a bottom action bar has to be lifted above it by hand (visualViewport).

import { useCallback, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { keepFieldVisible } from "@/lib/ui/screen";

/** Less than this is browser chrome sliding away, not a keyboard. */
const MIN_KEYBOARD = 120;
const PHONE = "(max-width: 639px)";

let inset = 0;

function measure(): number {
  const vv = window.visualViewport;
  if (!vv || vv.scale > 1.01 || !window.matchMedia(PHONE).matches) return 0;
  if (window.innerHeight - vv.height < MIN_KEYBOARD) return 0;
  // Opens for a text field; stays until the keyboard has actually gone, so a
  // tap on the docked button is not lost to the field's blur.
  if (inset === 0 && !document.activeElement?.matches("input, textarea")) return 0;
  // Scrolling inside the visual viewport (iOS) narrows the gap below it.
  return Math.max(1, Math.round(window.innerHeight - vv.height - vv.offsetTop));
}

/** Pixels of the page covered by the on-screen keyboard on a phone; 0 when it is closed. */
export function useKeyboardInset(): number {
  const subscribe = useCallback((onChange: () => void) => {
    const vv = window.visualViewport;
    inset = measure();
    // Every mounted hook shares `inset`; React skips the ones it did not change.
    const notify = () => {
      inset = measure();
      onChange();
    };
    vv?.addEventListener("resize", notify);
    vv?.addEventListener("scroll", notify);
    document.addEventListener("focusin", notify);
    return () => {
      vv?.removeEventListener("resize", notify);
      vv?.removeEventListener("scroll", notify);
      document.removeEventListener("focusin", notify);
    };
  }, []);
  return useSyncExternalStore(subscribe, () => inset, () => 0);
}

/**
 * The calculator's main button: in the form as usual, and docked above the
 * keyboard while typing on a phone. The wrapper keeps its space in the form.
 */
export default function KeyboardDock({ children, className = "" }: { children: ReactNode; className?: string }) {
  const keyboard = useKeyboardInset();
  const docked = keyboard > 0;
  useEffect(() => {
    if (docked) keepFieldVisible(document.activeElement);
  }, [docked]);

  return (
    <div className={`h-[52px] w-full ${className}`}>
      <div
        data-action-bar
        // Keep the field focused while the button is pressed: the keyboard
        // would otherwise close and move the button before the tap lands.
        onMouseDown={docked ? (e) => e.preventDefault() : undefined}
        // No transition: the reduced-motion rule in globals.css gives every
        // property a tiny one, and the bar is measured as soon as it docks.
        className={`transition-none ${docked ? "fixed inset-x-0 z-40 border-t border-hairline bg-canvas px-4 py-2" : ""}`}
        style={docked ? { bottom: keyboard } : undefined}
      >
        {children}
      </div>
    </div>
  );
}
