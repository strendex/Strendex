"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { trackAthleteReview } from "@/lib/athleteReview/analytics";
import { Logo, NAV_LINKS, isCurrent } from "./siteNav";

/**
 * Phones (below md): the header's menu button and the full-screen menu it
 * opens.
 *
 * The menu is a native modal <dialog> (showModal): it sits in the top layer
 * above everything, the rest of the page is inert to pointer, keyboard and
 * screen reader while it is open, and Escape closes it. On top of that:
 *   - Tab and Shift+Tab wrap inside the menu (a strict focus trap);
 *   - the page behind does not scroll;
 *   - focus starts on the close button and returns to the menu button;
 *   - any link, the close button, a route change or widening the screen to md
 *     closes it.
 * The menu's top row repeats the header's, so the close button lands exactly
 * where the menu button was.
 */

const MD = "(min-width: 768px)";

// Geist, not Archivo: these are links, not headings (CLAUDE.md), and Geist
// keeps "Performance Blueprint" on one line down to a 360px phone.
const ITEM =
  "block py-2.5 text-[26px] leading-[1.2] font-semibold tracking-[-0.02em] " +
  "text-white/80 transition-colors duration-150 hover:text-white aria-[current=page]:text-white";

export default function MobileMenu({ pathname }: { pathname: string }) {
  // Open for the page it was opened on, so a route change closes it without
  // an effect having to notice.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;

  const dialogRef = useRef<HTMLDialogElement>(null);
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => setOpenOn(null), []);

  // Keep the native dialog in step with state.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      closeButtonRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // While open: no page scroll behind, and close if the screen widens to md
  // (the menu button is gone there).
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    const wide = window.matchMedia(MD);
    const onWide = () => wide.matches && close();
    wide.addEventListener("change", onWide);
    return () => {
      root.style.overflow = previous;
      wide.removeEventListener("change", onWide);
    };
  }, [open, close]);

  // Strict trap: Tab from the last control goes to the first, and back.
  const onKeyDown = (e: React.KeyboardEvent<HTMLDialogElement>) => {
    if (e.key !== "Tab") return;
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>("a[href], button:not([disabled])");
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <>
      <button
        ref={openButtonRef}
        type="button"
        onClick={() => setOpenOn(pathname)}
        aria-expanded={open}
        aria-controls="site-menu"
        aria-label="Menu"
        className="-mr-2.5 grid size-11 place-items-center rounded-lg text-ink md:hidden"
      >
        <MenuGlyph />
      </button>

      <dialog
        ref={dialogRef}
        id="site-menu"
        aria-label="Menu"
        onClose={() => {
          // Escape, or our own close(): either way, state follows and focus
          // goes back to the menu button.
          close();
          openButtonRef.current?.focus({ preventScroll: true });
        }}
        onKeyDown={onKeyDown}
        className="site-menu m-0 size-full max-h-none max-w-none overscroll-contain border-0 bg-canvas p-0 text-ink backdrop:bg-transparent md:hidden"
      >
        <div className="flex min-h-full flex-col">
          <div className="flex h-[var(--header-h)] shrink-0 items-center justify-between px-[var(--gutter)]">
            <Link href="/" onClick={close} className="flex items-center">
              <Logo />
            </Link>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={close}
              aria-label="Close menu"
              className="-mr-2.5 grid size-11 place-items-center rounded-lg text-ink"
            >
              <CloseGlyph />
            </button>
          </div>

          <nav
            aria-label="Menu"
            className="site-menu-body flex flex-1 flex-col px-[var(--gutter)] pt-[clamp(24px,6svh,56px)] pb-[calc(24px+env(safe-area-inset-bottom))]"
          >
            <ul>
              {[...NAV_LINKS, { href: "/contact", label: "Contact" } as const].map(({ href, label }) => (
                <li key={href}>
                  <Link
                    href={href}
                    onClick={close}
                    aria-current={isCurrent(pathname, href) ? "page" : undefined}
                    className={ITEM}
                  >
                    {label}
                  </Link>
                </li>
              ))}
            </ul>

            {/* The one lime control, at the bottom, in thumb reach. */}
            <Link
              href="/tool"
              onClick={() => {
                trackAthleteReview("home_cta_clicked", { placement: "header" });
                close();
              }}
              className="mt-auto flex h-[52px] w-full items-center justify-center rounded-[14px] bg-accent text-base font-semibold text-canvas transition-[filter] duration-150 hover:brightness-[1.06]"
            >
              Test yourself
            </Link>
          </nav>
        </div>
      </dialog>
    </>
  );
}

/** Three thin lines, 22px wide. */
function MenuGlyph() {
  return (
    <span aria-hidden="true" className="flex w-[22px] flex-col gap-[6px]">
      <span className="h-[1.5px] w-full rounded-full bg-current" />
      <span className="h-[1.5px] w-full rounded-full bg-current" />
      <span className="h-[1.5px] w-full rounded-full bg-current" />
    </span>
  );
}

/** The same lines, crossed. */
function CloseGlyph() {
  return (
    <span aria-hidden="true" className="relative block size-[22px]">
      <span className="absolute top-1/2 left-0 h-[1.5px] w-full -translate-y-1/2 rotate-45 rounded-full bg-current" />
      <span className="absolute top-1/2 left-0 h-[1.5px] w-full -translate-y-1/2 -rotate-45 rounded-full bg-current" />
    </span>
  );
}
