// Moving between screens, and keeping the focused field in view. Browser only.

const GAP = 8;

function headerBottom(): number {
  return Math.max(0, document.querySelector("body > div header")?.getBoundingClientRect().bottom ?? 0);
}

/** The lowest visible point not covered by the keyboard or a bottom action bar. */
function visibleBottom(): number {
  const vv = window.visualViewport;
  let bottom = vv ? Math.min(window.innerHeight, vv.offsetTop + vv.height) : window.innerHeight;
  for (const bar of document.querySelectorAll<HTMLElement>("[data-action-bar]")) {
    const { position } = getComputedStyle(bar);
    if (position === "sticky" || position === "fixed") bottom = Math.min(bottom, bar.getBoundingClientRect().top);
  }
  return bottom;
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * A new screen: focus its heading and bring the top of the screen (the nearest
 * [data-screen-top], so a "Step 2 of 4" line stays visible) to just below the
 * sticky header. Instant: the new screen fades in where it lands.
 */
export function showScreen(heading: HTMLElement | null): void {
  if (!heading) return;
  heading.focus({ preventScroll: true });
  const top = heading.closest<HTMLElement>("[data-screen-top]") ?? heading;
  window.scrollTo({
    top: Math.max(0, window.scrollY + top.getBoundingClientRect().top - headerBottom() - GAP),
    behavior: "instant",
  });
}

/** Scroll `el` to just below the header, unless all of it is already in view. */
export function bringIntoView(el: HTMLElement | null): void {
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const top = headerBottom() + GAP;
  if (rect.top >= top && rect.bottom <= visibleBottom() - GAP) return;
  window.scrollBy({ top: rect.top - top - GAP, behavior: prefersReducedMotion() ? "instant" : "smooth" });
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
