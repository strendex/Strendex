"use client";

/**
 * Hero — homepage only.
 *
 * ── The photographs ───────────────────────────────────────────────────────
 * Two framings of one scene, both used as supplied (no re-crop, no recolour):
 *   public/images/strendex-hero-desktop.webp  3840×2160 — arch ~19–36%
 *     across and 21–46% down, runner ~37% across and 61% down; the lower
 *     right is dark ground.
 *   public/images/strendex-hero-mobile.webp   1440×3120 — arch ~21–51%
 *     across and 26–38% down, runner ~50% across and 44% down; the lower
 *     half is dark ground.
 * Art direction is one <picture> built with next/image's getImageProps (the
 * documented route for a different photo per screen shape): the wide photo
 * for landscape screens from 640px, the tall one otherwise (HERO_WIDE, kept
 * in step with the `hero-wide` variant in app/globals.css). The browser fetches
 * only the photo that matches, and both preload hints carry the same media
 * query, so only that one is preloaded.
 *
 * ── Crop focal points ─────────────────────────────────────────────────────
 * The photo fills the hero edge to edge (object-cover); the focal point
 * decides what survives when the screen's shape differs from the photo's.
 *   wide, 45% 30% — at 16:9 nothing is cropped. 16:10 and 4:3 lose a little
 *     of each side; 45% keeps the arch's left edge in at 4:3 and square.
 *     Ultrawide crops top and bottom: 30% down keeps the top of the arch
 *     clear of the header and the runner above the bottom, even at 32:9.
 *   tall, 50% 55% — a 390×844 phone matches the photo, nothing is cropped.
 *     Shorter screens (Safari's toolbars, an SE, a tablet held upright) crop
 *     top and bottom: 55% keeps the arch below the header and the runner
 *     above the copy.
 *
 * ── Layout ────────────────────────────────────────────────────────────────
 * At least one full screen (100svh, so mobile toolbars never hide the copy).
 * The fixed, transparent header sits on top. Copy is bottom-right on wide
 * screens, over the dark ground, and along the bottom on tall ones. Its side
 * margin is --gutter, the header's own, so the copy's right edge meets the
 * nav's.
 *
 * ── Headline ──────────────────────────────────────────────────────────────
 * Two sentences, never a word alone on a line: "Built for both." never
 * breaks (type-hero sizes it to fit the column), and the second sentence can
 * only break as "Know where / you stand.".
 *
 * ── Motion ────────────────────────────────────────────────────────────────
 * CSS only where the browser can (see HERO in app/globals.css);
 * HeroScrollFallback covers browsers without scroll-driven animations. Under
 * prefers-reduced-motion nothing moves.
 */

import { useEffect, useRef } from "react";
import Link from "next/link";
import { getImageProps } from "next/image";
import { preload } from "react-dom";
import CtaButton from "./CtaButton";
import { HERO_CTA_ID } from "./MobileStickyCta";

/** Screens that get the wide photo and the bottom-right copy. */
const HERO_WIDE = "(orientation: landscape) and (min-width: 640px)";
const HERO_TALL = "(orientation: portrait), (max-width: 639.98px)";

/* Quality 65 (allowed in next.config.ts): ~10–13% lighter than the default 75
   with no visible softening of the ground texture; at 60 the gravel on the
   phone photo starts to smooth. */
const SHARED = { alt: "", fill: true, sizes: "100vw", quality: 65, preload: true, fetchPriority: "high" } as const;

export default function Hero() {
  const { props: wide } = getImageProps({ ...SHARED, src: "/images/strendex-hero-desktop.webp" });
  const { props: tall } = getImageProps({ ...SHARED, src: "/images/strendex-hero-mobile.webp" });

  // Preload only the photo this screen will show (rendered into <head>).
  preload(wide.src, { as: "image", imageSrcSet: wide.srcSet, imageSizes: wide.sizes, media: HERO_WIDE, fetchPriority: "high" });
  preload(tall.src, { as: "image", imageSrcSet: tall.srcSet, imageSizes: tall.sizes, media: HERO_TALL, fetchPriority: "high" });

  const heroRef = useRef<HTMLElement>(null);
  const photoRef = useRef<HTMLDivElement>(null);
  const shadeRef = useRef<HTMLDivElement>(null);
  const copyRef = useRef<HTMLDivElement>(null);
  useHeroScrollFallback(heroRef, photoRef, shadeRef, copyRef);

  return (
    <section
      ref={heroRef}
      id="hero"
      className="hero relative isolate flex min-h-svh flex-col justify-end overflow-hidden bg-deep"
    >
      {/* Decorative: the headline says what the page is about. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
        <div ref={photoRef} className="hero-photo absolute inset-0">
          <picture>
            <source media={HERO_WIDE} srcSet={wide.srcSet} sizes={wide.sizes} />
            {/* getImageProps art direction: next/image has no <picture> mode. */}
            <img
              {...tall}
              alt=""
              className="object-cover object-[50%_55%] hero-wide:object-[45%_30%]"
            />
          </picture>
        </div>
        <div ref={shadeRef} className="hero-shade absolute inset-0" />
        <div className="hero-scrim absolute inset-0" />
      </div>

      <div className="px-[var(--gutter)] pt-[calc(var(--header-h)+40px)] pb-[clamp(28px,5svh,64px)] hero-wide:pb-[clamp(32px,8.5svh,120px)]">
        <div
          ref={copyRef}
          className="hero-copy max-w-[34rem] hero-wide:ml-auto hero-wide:w-[var(--hero-col)] hero-wide:max-w-none"
        >
          <div className="hero-intro">
            <h1 className="type-hero text-ink">
              <span className="block whitespace-nowrap">Built for both.</span>
              <span className="block">
                <span className="whitespace-nowrap">Know where</span>{" "}
                <span className="whitespace-nowrap">you stand.</span>
              </span>
            </h1>

            <p className="mt-4 max-w-[46ch] text-base leading-[1.55] text-pretty text-lead hero-wide:mt-[clamp(16px,1.6vw,28px)] hero-wide:text-[clamp(16px,1.2vw,20px)]">
              {/* Phones and tablets get the shorter line, so the photo keeps
                  its share of the first screen. */}
              <span className="hero-wide:lg:hidden">
                Enter your lifts and a recent run. Get one score for both sides, and
                see what’s holding you back.
              </span>
              <span className="hidden hero-wide:lg:inline">
                Enter your bodyweight, bench, squat, deadlift and a recent run. See
                your hybrid performance in one clear picture: where you stand, how
                your two sides compare, and what’s limiting the rest of your
                profile.
              </span>
            </p>

            <div
              id={HERO_CTA_ID}
              className="mt-6 flex items-center gap-5 hero-wide:mt-[clamp(24px,2.2vw,40px)] sm:gap-6"
            >
              <CtaButton href="/tool" placement="hero" className="shrink-0">
                Test yourself
              </CtaButton>

              <div className="flex min-w-0 flex-col gap-1 text-sm leading-[1.35] hero-wide:lg:text-[15px]">
                <p className="text-lead">Takes 2 minutes.</p>
                {/* A text link, not a second button: the lime control is the
                    only thing here that should look pressable. */}
                <Link
                  href="#how-it-works"
                  className="hero-link w-fit font-medium text-ink underline decoration-white/35 underline-offset-[5px] transition-[text-decoration-color] duration-150 hover:decoration-white/90"
                >
                  See how it works
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Browsers without CSS scroll-driven animations (Firefox; Safari before 26)
 * get the same scroll-linked values from a passive, rAF-throttled scroll
 * listener: transform and opacity only, written straight to the elements, no
 * React renders. Mirrors the CSS: progress runs from the hero's bottom edge
 * meeting the bottom of the screen to it leaving the top.
 */
function useHeroScrollFallback(
  heroRef: React.RefObject<HTMLElement | null>,
  photoRef: React.RefObject<HTMLDivElement | null>,
  shadeRef: React.RefObject<HTMLDivElement | null>,
  copyRef: React.RefObject<HTMLDivElement | null>,
) {
  useEffect(() => {
    const hero = heroRef.current;
    const photo = photoRef.current;
    const shade = shadeRef.current;
    const copy = copyRef.current;
    if (!hero || !photo || !shade || !copy) return;
    if (typeof CSS !== "undefined" && CSS.supports("animation-timeline: view()")) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const wide = window.matchMedia(HERO_WIDE);
    let frame = 0;
    const update = () => {
      frame = 0;
      const height = hero.offsetHeight;
      const start = Math.max(0, hero.offsetTop + height - window.innerHeight);
      const end = hero.offsetTop + height;
      const p = Math.min(1, Math.max(0, (window.scrollY - start) / Math.max(1, end - start)));
      // As the CSS: the copy is gone by 50% of the way, linearly, on wide
      // screens; by 72%, eased in, on tall ones.
      const isWide = wide.matches;
      const q = Math.min(1, p / (isWide ? 0.5 : 0.72));
      const eased = isWide ? q : q * q;
      photo.style.transform = `translate3d(0, ${(p * 0.3 * height).toFixed(1)}px, 0)`;
      shade.style.opacity = p.toFixed(3);
      copy.style.opacity = (1 - eased).toFixed(3);
      copy.style.transform = `translate3d(0, ${(-40 * eased).toFixed(1)}px, 0)`;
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
      photo.style.transform = "";
      shade.style.opacity = "";
      copy.style.opacity = "";
      copy.style.transform = "";
    };
  }, [heroRef, photoRef, shadeRef, copyRef]);
}
