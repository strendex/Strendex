// Moving between screens, and keeping the focused field in view. Browser only.

const GAP = 8;

/** Less than this is browser chrome sliding away, not a keyboard. */
const MIN_KEYBOARD = 120;
/** A keyboard has normally finished closing by now, reported or not. */
const KEYBOARD_CLOSE_MS = 350;
/** iOS can report it later still; after this, stop listening. */
const KEYBOARD_LATEST_MS = 1200;

/** The on-screen keyboard takes up part of the page (open, or still closing). */
export function isKeyboardUp(): boolean {
  const vv = window.visualViewport;
  return vv !== null && vv.scale <= 1.01 && window.innerHeight - vv.height >= MIN_KEYBOARD;
}

/** A field that opens the on-screen keyboard. */
export function isTextField(el: EventTarget | null): el is HTMLElement {
  return el instanceof HTMLElement && el.matches('input:not([type="checkbox"]):not([type="radio"]), textarea');
}

/** Close the keyboard before leaving a screen, so it is not still tied to a removed field. */
export function blurField(): void {
  if (isTextField(document.activeElement)) document.activeElement.blur();
}

let stopSettling: (() => void) | null = null;

/**
 * Scroll now and, when a keyboard is still closing, again once it has closed:
 * iOS moves the page itself on the way. Idempotent scrolls only. A touch or a
 * newer scroll cancels the repeats.
 */
function scrollAndSettle(scroll: () => void): void {
  stopSettling?.();
  scroll();
  const vv = window.visualViewport;
  if (!vv || !isKeyboardUp()) return;

  const onResize = () => {
    if (!isKeyboardUp()) scroll();
  };
  const fallback = setTimeout(scroll, KEYBOARD_CLOSE_MS);
  const end = setTimeout(() => stop(), KEYBOARD_LATEST_MS);
  function stop() {
    clearTimeout(fallback);
    clearTimeout(end);
    vv?.removeEventListener("resize", onResize);
    window.removeEventListener("touchstart", stop);
    window.removeEventListener("wheel", stop);
    stopSettling = null;
  }
  vv.addEventListener("resize", onResize);
  window.addEventListener("touchstart", stop, { passive: true });
  window.addEventListener("wheel", stop, { passive: true });
  stopSettling = stop;
}

function headerBottom(): number {
  return Math.max(0, document.querySelector("body > div header")?.getBoundingClientRect().bottom ?? 0);
}

/** The lowest visible point not covered by the keyboard or a bottom action bar. */
function visibleBottom(): number {
  const vv = window.visualViewport;
  let bottom = vv ? Math.min(window.innerHeight, vv.offsetTop + vv.height) : window.innerHeight;
  for (const bar of document.querySelectorAll<HTMLElement>("[data-action-bar]")) {
    const { position } = getComputedStyle(bar);
    if (position === "sticky") bottom = Math.min(bottom, bar.getBoundingClientRect().top);
    // Docked above the keyboard, perhaps still sliding there: use where it ends up.
    if (position === "fixed") bottom -= bar.offsetHeight;
  }
  return bottom;
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * A new screen: focus its heading and bring the top of the screen (the nearest
 * [data-screen-top], so a "Step 2 of 4" line stays visible) to just below the
 * sticky header. Instant: the new screen fades in where it lands. Never focus
 * a field here: iOS would open the keyboard and scroll to it.
 */
export function showScreen(heading: HTMLElement | null): void {
  if (!heading) return;
  heading.focus({ preventScroll: true });
  const top = heading.closest<HTMLElement>("[data-screen-top]") ?? heading;
  scrollAndSettle(() => {
    if (!top.isConnected) return;
    window.scrollTo({
      top: Math.max(0, window.scrollY + top.getBoundingClientRect().top - headerBottom() - GAP),
      behavior: "instant",
    });
  });
}

/** Scroll `el` to just below the header, unless all of it is already in view. */
export function bringIntoView(el: HTMLElement | null): void {
  if (!el) return;
  const scroll = () => {
    const rect = el.getBoundingClientRect();
    const top = headerBottom() + GAP;
    if (!el.isConnected || (rect.top >= top && rect.bottom <= visibleBottom() - GAP)) return;
    window.scrollBy({ top: rect.top - top - GAP, behavior: prefersReducedMotion() ? "instant" : "smooth" });
  };
  // While a field is being typed in, the keyboard is staying: nothing to wait for.
  if (isTextField(document.activeElement)) scroll();
  else scrollAndSettle(scroll);
}

/**
 * Keep a focused field clear of the header, the keyboard and a bottom action
 * bar. Browsers do not scroll an element that is inside the viewport but
 * covered by a sticky overlay, so nudge the page instead.
 */
export function keepFieldVisible(target: Element | null): void {
  if (!target || target.closest("[data-action-bar]")) return;
  const rect = target.getBoundingClientRect();
  const margin = 12;
  const bottom = visibleBottom() - margin;
  const top = headerBottom() + margin;
  if (rect.bottom > bottom) window.scrollBy({ top: rect.bottom - bottom });
  else if (rect.top < top) window.scrollBy({ top: rect.top - top });
}

/** The keyboard's Enter / Next / Go: focus the next field of `form`. False on the last one. */
export function focusNextField(form: HTMLElement, current: Element): boolean {
  const fields = [...form.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"]):not([disabled])')];
  const next = fields[fields.indexOf(current as HTMLInputElement) + 1];
  if (!next) return false;
  next.focus();
  return true;
}
