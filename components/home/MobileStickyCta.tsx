"use client";

/**
 * Phones only (below md): a sticky "Test yourself" bar along the bottom.
 *
 * It appears once the hero's CTA has scrolled up out of view and goes away
 * as soon as the final CTA section reaches the screen. It stays away below
 * that point too, so it never covers the final CTA or the footer links.
 * Same destination as the hero CTA.
 */

import { useEffect, useState } from "react";
import CtaButton from "./CtaButton";

export const HERO_CTA_ID = "hero-cta";
export const FINAL_CTA_ID = "final-cta";

export default function MobileStickyCta() {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const hero = document.getElementById(HERO_CTA_ID);
      const final = document.getElementById(FINAL_CTA_ID);
      if (!hero || !final) return setShown(false);
      // The sticky header covers the top of the viewport: the hero CTA is out
      // of view once it has gone up behind it.
      const headerBottom = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
      const heroGone = hero.getBoundingClientRect().bottom <= headerBottom;
      const finalReached = final.getBoundingClientRect().top < window.innerHeight;
      setShown(heroGone && !finalReached);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div
      aria-hidden={!shown}
      inert={!shown}
      className={
        "fixed inset-x-0 bottom-0 z-40 border-t border-hairline bg-base px-4 pt-3 " +
        "pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:hidden " +
        "transition-[transform,opacity] duration-200 ease-out motion-reduce:transition-none " +
        (shown ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-full opacity-0")
      }
    >
      <CtaButton href="/tool" placement="sticky" className="w-full">
        Test yourself
      </CtaButton>
    </div>
  );
}
