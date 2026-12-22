"use client";

// The on-screen keyboard covers the bottom of the page without resizing it, so
// a bottom action bar has to be lifted above it by hand (visualViewport).

import { useCallback, useEffect, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { isKeyboardUp, isTextField, keepFieldVisible } from "@/lib/ui/screen";

const PHONE = "(max-width: 639px)";

let inset = 0;

/** Only while a text field has focus: without one the keyboard is closed or closing. */
function measure(): number {
  const vv = window.visualViewport;
  if (!vv || !isTextField(document.activeElement) || !isKeyboardUp() || !window.matchMedia(PHONE).matches) return 0;
  // Scrolling inside the visual viewport (iOS) narrows the gap below it.
  return Math.max(1, Math.round(window.innerHeight - vv.height - vv.offsetTop));
}

/** Docked: fixed to the bottom of the page and moved up, so it slides rather than jumps. */
export const DOCKED_BAR = "fixed inset-x-0 bottom-0 transition-transform duration-100 ease-out";

export function dockedStyle(keyboard: number): CSSProperties | undefined {
  return keyboard > 0 ? { transform: `translateY(${-keyboard}px)` } : undefined;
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
    // iOS reports the closed keyboard up to half a second late, so undock on
    // the blur itself. Moving straight to another field keeps it docked.
    const onFocusOut = (e: FocusEvent) => {
      if (isTextField(e.relatedTarget)) return;
      inset = 0;
      onChange();
    };
    vv?.addEventListener("resize", notify);
    vv?.addEventListener("scroll", notify);
    document.addEventListener("focusin", notify);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      vv?.removeEventListener("resize", notify);
      vv?.removeEventListener("scroll", notify);
      document.removeEventListener("focusin", notify);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, []);
  return useSyncExternalStore(subscribe, () => inset, () => 0);
}

/**
 * The calculator's buttons: in the form as usual, and docked above the
 * keyboard while typing on a phone. The wrapper keeps its space in the form.
 */
export default function KeyboardDock({ children, className = "" }: { children: ReactNode; className?: string }) {
  const keyboard = useKeyboardInset();
  const docked = keyboard > 0;
  useEffect(() => {
    if (docked) keepFieldVisible(document.activeElement);
  }, [docked]);

  return (
    <div className={`h-[54px] w-full lg:h-14 ${className}`}>
      <div
        data-action-bar
        // Keep the field focused while the button is pressed: its blur would
        // undock the button before the tap lands.
        onMouseDown={docked ? (e) => e.preventDefault() : undefined}
        className={docked ? `${DOCKED_BAR} z-40 border-t border-hairline bg-canvas px-4 py-2` : "transition-none"}
        style={dockedStyle(keyboard)}
      >
        {children}
      </div>
    </div>
  );
}
