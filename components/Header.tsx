"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { useToolScreen } from "@/lib/ui/toolScreen";
import HeaderTestButton from "./HeaderTestButton";
import MobileMenu from "./MobileMenu";
import { Logo, LogoMark, NAV_LINKS, isCurrent } from "./siteNav";

/**
 * Site header, shared by every page.
 *
 * ── Two states ────────────────────────────────────────────────────────────
 * Homepage: fixed and transparent over the hero photo (Hero.tsx adds a soft
 * dark ramp under it for contrast). Once the hero has scrolled up behind it,
 * its base fill fades in. The hero ends on the page's own colour, so that
 * change is never seen as a jump.
 * The calculator's results (/tool): the same as the homepage, over their photo.
 * The calculator's steps (/tool): only the logo, over the step's photo, and it
 * scrolls away with it. No menu, so nothing competes with the form.
 * Every other page: sticky with the solid base fill and hairline, as before.
 *
 * ── Why the bar is opaque and unblurred when solid ────────────────────────
 * It used to be `bg-canvas/72 backdrop-blur-xl`. Lime passing underneath (the
 * hero CTA, the Hybrid Score numeral) bloomed through that blur and read as a
 * glow behind the logo. A solid base fill removes the effect entirely and,
 * being the page's own colour, does not read as a band either.
 *
 * ── Frame ─────────────────────────────────────────────────────────────────
 * Full width with --gutter side margins (app/globals.css), the same margins
 * as the home hero's copy, so the logo and the nav line up with it.
 *
 * Phones (below md): logo and a menu button; the menu is MobileMenu.
 * From md: logo left, links right, plus the "Test yourself" button on the
 * info pages (HeaderTestButton).
 */

const NAV_LINK =
  "text-[15px] font-medium tracking-[-0.005em] text-white/80 transition-colors duration-150 " +
  "hover:text-white aria-[current=page]:text-white 2xl:text-base";

// "Has the hero gone up behind the header?" read straight from the page, so
// it is right on the first frame after a reload part-way down, and on pages
// without a hero it is simply false.
function subscribe(onChange: () => void) {
  window.addEventListener("scroll", onChange, { passive: true });
  window.addEventListener("resize", onChange);
  return () => {
    window.removeEventListener("scroll", onChange);
    window.removeEventListener("resize", onChange);
  };
}
function heroIsBehindHeader() {
  const hero = document.getElementById("hero");
  const header = document.getElementById("site-header");
  if (!hero || !header) return false;
  return hero.getBoundingClientRect().bottom <= header.offsetHeight + 1;
}

export default function Header() {
  const pathname = usePathname();
  const toolScreen = useToolScreen();
  const isTool = pathname === "/tool";
  const hasHero = pathname === "/" || (isTool && toolScreen === "results");
  const pastHero = useSyncExternalStore(subscribe, heroIsBehindHeader, () => false);
  const overPhoto = hasHero && !pastHero;

  if (isTool && toolScreen === "steps") {
    return (
      <header id="site-header" className="absolute inset-x-0 top-0 z-50">
        <div className="flex h-[var(--header-h)] items-center px-[var(--gutter)]">
          <Link href="/" className="flex shrink-0 items-center">
            <LogoMark className="lg:hidden" />
            <Logo className="hidden lg:block" />
          </Link>
        </div>
      </header>
    );
  }

  return (
    <header
      id="site-header"
      data-over-photo={overPhoto}
      className={`${hasHero ? "fixed inset-x-0" : "sticky"} top-0 z-50 w-full`}
    >
      {/* The fill. Faded rather than swapped, so the change reads as the page
          settling, not a bar appearing. */}
      <div
        aria-hidden="true"
        className={
          "absolute inset-0 border-b border-white/[0.06] bg-canvas transition-opacity duration-300 ease-out " +
          (overPhoto ? "opacity-0" : "opacity-100")
        }
      />

      <div className="relative flex h-[var(--header-h)] items-center justify-between px-[var(--gutter)]">
        <Link href="/" className="flex shrink-0 items-center">
          <Logo />
        </Link>

        <nav aria-label="Main" className="hidden items-center gap-8 md:flex lg:gap-10">
          {NAV_LINKS.map(({ href, label }) => (
            <Link
              key={href}
              href={href}
              aria-current={isCurrent(pathname, href) ? "page" : undefined}
              className={NAV_LINK}
            >
              {label}
            </Link>
          ))}

          {/* Info pages only (see HeaderTestButton). */}
          <HeaderTestButton />
        </nav>

        <MobileMenu pathname={pathname} />
      </div>
    </header>
  );
}
