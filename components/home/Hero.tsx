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
 * Two versions in the one h1, never a word alone on a line, and no line
 * ever breaks or hyphenates: type-hero sizes the headline so the widest
 * line fits the column (--hero-line-em in app/globals.css).
 *   Phones (under 768px): "Built for both. / Know where you stand.", where
 *     the second sentence can only break as "Know where / you stand.".
 *   768px and up: "Performance / Intelligence / For the / Modern athlete.".
 *
 * ── Motion ────────────────────────────────────────────────────────────────
 * Transform and opacity only; nothing holds the scroll. Timings live in the
 * HERO block of app/globals.css.
 *   Load: the headline's lines rise from behind masks one after another, then
 *     the paragraph, the button and the line beside it fade up (all done by
 *     ~1.3s, pure CSS, so it starts at first paint). The photo waits slightly
 *     close (1.06) and only once it has loaded and decoded does it settle to
 *     1.0 over 2.5s (useHeroPhoto sets data-photo="ready").
 *   Scroll: as the hero leaves, the photo pushes in toward the arch (scale
 *     1 → 1.12 about the arch's opening, while it trails the page, moving
 *     at 30% of its speed, so the arch stays in view as it grows),
 *     darkens into --deep, the tone of the section below, and the copy fades
 *     and drifts up. A CSS scroll-driven animation where the browser has one;
 *     useHeroScrollFallback drives the same values elsewhere.
 *   Mist (HERO_MIST): a faint fog band drifting across the valley and the
 *     cliff, above the runner and the copy.
 * Under prefers-reduced-motion none of it runs: no zoom, slide or mist, and
 * the copy is simply there.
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

/** Drifting mist over the valley and the cliff. One switch: false removes it
    (no element, and its texture is never fetched). */
const HERO_MIST = false;

/** The mist texture: one tile, seamless left to right. */
const MIST_SRC = "/images/hero-mist.webp";
const MIST_TILE = { w: 1024, h: 288 } as const;

/**
 * Where things sit in each photo, as shares of the photo itself, and how the
 * photo is cropped (its object-position, kept in step with the classes on the
 * <img>). Used to aim the camera at the arch and to lay the mist band over the
 * valley at any screen shape.
 */
const FRAMING = {
  wide: { w: 3840, h: 2160, pos: [0.45, 0.3], arch: [0.275, 0.34], mist: [0.17, 0.5] },
  tall: { w: 1440, h: 3120, pos: [0.5, 0.55], arch: [0.36, 0.325], mist: [0.215, 0.4] },
} as const;

/** How far the photo trails the page while the hero leaves (0 = scrolls
    with it, 1 = holds still). Mirrors hero-push in app/globals.css. */
const PUSH_TRAIL = 0.7;
const PUSH_SCALE = 0.12;

export default function Hero() {
  const { props: wide } = getImageProps({ ...SHARED, src: "/images/strendex-hero-desktop.webp" });
  const { props: tall } = getImageProps({ ...SHARED, src: "/images/strendex-hero-mobile.webp" });

  // Preload only the photo this screen will show (rendered into <head>).
  preload(wide.src, { as: "image", imageSrcSet: wide.srcSet, imageSizes: wide.sizes, media: HERO_WIDE, fetchPriority: "high" });
  preload(tall.src, { as: "image", imageSrcSet: tall.srcSet, imageSizes: tall.sizes, media: HERO_TALL, fetchPriority: "high" });

  const heroRef = useRef<HTMLElement>(null);
  const photoRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const shadeRef = useRef<HTMLDivElement>(null);
  const copyRef = useRef<HTMLDivElement>(null);
  useHeroPhoto(heroRef, imgRef);
  useHeroScrollFallback(heroRef, photoRef, shadeRef, copyRef);

  return (
    <section
      ref={heroRef}
      id="hero"
      className="hero relative isolate flex min-h-svh flex-col justify-end overflow-hidden bg-deep"
    >
      {/* Without JS nothing marks the photo ready: show it at rest. */}
      <noscript>
        <style>{`.hero-settle{transform:none!important}`}</style>
      </noscript>

      {/* Decorative: the headline says what the page is about. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
        {/* Two layers so the load settle and the scroll push never fight
            over one transform: .hero-photo pushes, .hero-settle settles. */}
        <div ref={photoRef} className="hero-photo absolute inset-0">
          <div className="hero-settle absolute inset-0">
            <picture>
              <source media={HERO_WIDE} srcSet={wide.srcSet} sizes={wide.sizes} />
              {/* getImageProps art direction: next/image has no <picture> mode. */}
              <img
                ref={imgRef}
                {...tall}
                alt=""
                className="object-cover object-[50%_55%] hero-wide:object-[45%_30%]"
              />
            </picture>
          </div>
          {HERO_MIST && (
            <div className="hero-mist">
              {/* Canvases, not CSS images: a picture that arrives after
                  load would be taken for the page's Largest Contentful
                  Paint. Two tiles of the texture each (useHeroPhoto). */}
              <canvas className="hero-mist-drift" width={MIST_TILE.w * 2} height={MIST_TILE.h} />
              <canvas className="hero-mist-drift hero-mist-far" width={MIST_TILE.w * 2} height={MIST_TILE.h} />
            </div>
          )}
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
            {/* Each .hero-line is a mask its words rise from behind; the
                nowrap rules on them are the headline's line breaks. */}
            {/* One headline and one paragraph, each in two versions: phones
                (under md, 768px) and everything wider. The other version
                is display:none, so it is gone for screen readers too. */}
            <h1 className="type-hero text-ink">
              <span className="hero-head-short block md:hidden">
                <span className="hero-line block whitespace-nowrap"><span>Built for both.</span></span>
                <span className="block">
                  <span className="hero-line whitespace-nowrap"><span>Know where</span></span>{" "}
                  <span className="hero-line whitespace-nowrap"><span>you stand.</span></span>
                </span>
              </span>
              <span className="hero-head-long hidden md:block">
                <span className="hero-line block whitespace-nowrap"><span>Performance</span></span>{" "}
                <span className="hero-line block whitespace-nowrap"><span>intelligence</span></span>{" "}
                <span className="hero-line block whitespace-nowrap"><span>for the</span></span>{" "}
                <span className="hero-line block whitespace-nowrap"><span>modern athlete.</span></span>
              </span>
            </h1>

            <p className="hero-lead mt-4 max-w-[46ch] text-base leading-[1.55] text-pretty text-lead hero-wide:mt-[clamp(16px,1.6vw,28px)] hero-wide:text-[clamp(16px,1.2vw,20px)]">
              <span className="md:hidden">
                Enter your lifts and a recent run. Get one score for both sides, and
                see what’s holding you back.
              </span>
              <span className="hidden md:inline">
                Understand where you stand as a hybrid athlete through a{" "}
                <span className="whitespace-nowrap">data-driven</span> assessment of your strength and endurance, revealing
                how you compare, where you excel and what’s holding you back.
              </span>
            </p>

            <div
              id={HERO_CTA_ID}
              className="mt-6 flex items-center gap-5 hero-wide:mt-[clamp(24px,2.2vw,40px)] sm:gap-6"
            >
              <CtaButton href="/tool" placement="hero" className="hero-cta-button shrink-0">
                Test yourself
              </CtaButton>

              <div className="hero-cta-aside flex min-w-0 flex-col gap-1 text-sm leading-[1.35] hero-wide:lg:text-[15px]">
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

/** Maps a point given as shares of the photo to shares of the hero box,
    through object-fit: cover and the photo's object-position. */
function toBox(boxW: number, boxH: number, f: (typeof FRAMING)["wide" | "tall"], x: number, y: number) {
  const s = Math.max(boxW / f.w, boxH / f.h);
  const w = f.w * s;
  const h = f.h * s;
  return [((boxW - w) * f.pos[0] + x * w) / boxW, ((boxH - h) * f.pos[1] + y * h) / boxH] as const;
}

const pct = (n: number) => `${(n * 100).toFixed(2)}%`;

/** An element's top within an ancestor, from layout offsets (transforms,
    such as the copy's scroll fade, do not count). */
function offsetIn(ancestor: HTMLElement, el: HTMLElement) {
  let y = 0;
  let node: HTMLElement | null = el;
  while (node && node !== ancestor) {
    y += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return node === ancestor ? y : Number.POSITIVE_INFINITY;
}

/**
 * 1. Aims the camera: sets the arch's position in the hero box
 *    (--hero-arch-x/-y, the transform-origin of the settle and the push) and
 *    the mist band (--hero-mist-top/-h), from the crop actually on screen.
 *    Again on resize. Custom properties only: no layout reads by CSS.
 * 2. Marks the photo ready (data-photo="ready") once it has loaded and
 *    decoded, which starts the settle. So the camera never moves a blank or
 *    half-drawn photo.
 * 3. Then, if there is a mist band to fill and motion is allowed, fetches
 *    the mist texture, draws two tiles of it into each mist canvas and marks
 *    the mist ready (data-mist="ready"), which fades it in.
 */
function useHeroPhoto(
  heroRef: React.RefObject<HTMLElement | null>,
  imgRef: React.RefObject<HTMLImageElement | null>,
) {
  useEffect(() => {
    const hero = heroRef.current;
    const img = imgRef.current;
    if (!hero || !img) return;

    let live = true;
    let photoReady = false;
    let mistBand = false;
    let mistStarted = false;
    const canvases = hero.querySelectorAll<HTMLCanvasElement>("canvas.hero-mist-drift");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const loadMist = () => {
      if (mistStarted || !photoReady || !mistBand || !canvases.length || reduce.matches) return;
      mistStarted = true;
      const tex = new Image();
      tex.src = MIST_SRC;
      tex.decode().then(
        () => {
          if (!live) return;
          for (const canvas of canvases) {
            const ctx = canvas.getContext("2d");
            if (!ctx) return;
            ctx.drawImage(tex, 0, 0, MIST_TILE.w, MIST_TILE.h);
            ctx.drawImage(tex, MIST_TILE.w, 0, MIST_TILE.w, MIST_TILE.h);
          }
          hero.dataset.mist = "ready";
        },
        () => {},
      );
    };

    const wide = window.matchMedia(HERO_WIDE);
    const title = hero.querySelector("h1");
    const place = () => {
      const f = wide.matches ? FRAMING.wide : FRAMING.tall;
      const w = hero.clientWidth;
      const h = hero.clientHeight;
      if (!w || !h) return;
      const [ax, ay] = toBox(w, h, f, f.arch[0], f.arch[1]);
      const [, top] = toBox(w, h, f, 0, f.mist[0]);
      const [, bottom] = toBox(w, h, f, 0, f.mist[1]);
      // The mist never reaches the copy: its band ends 16px above the
      // headline (layout offsets, so the scroll transform is ignored).
      // Where that leaves under 40% of the band (phones on their side),
      // there is no room for it to read as mist, so there is none.
      const clear = title ? (offsetIn(hero, title) - 16) / h : 1;
      const end = Math.min(bottom, clear);
      const band = end - top >= 0.4 * (bottom - top) ? end - top : 0;
      hero.style.setProperty("--hero-arch-x", pct(ax));
      hero.style.setProperty("--hero-arch-y", pct(ay));
      hero.style.setProperty("--hero-mist-top", pct(top));
      hero.style.setProperty("--hero-mist-h", pct(band));
      mistBand = band > 0;
      loadMist();
    };
    place();
    // Again when the screen or the copy changes size (a late web font).
    const resize = new ResizeObserver(place);
    resize.observe(hero);
    if (title) resize.observe(title);
    wide.addEventListener("change", place);

    const ready = () => {
      if (!live) return;
      hero.dataset.photo = "ready";
      photoReady = true;
      loadMist();
    };
    // decode() resolves once the chosen source is decoded; a broken image
    // rejects, and is shown at rest all the same.
    const settle = () => {
      img.decode().then(ready, ready);
    };
    if (img.complete) settle();
    else {
      img.addEventListener("load", settle, { once: true });
      img.addEventListener("error", ready, { once: true });
    }

    return () => {
      live = false;
      resize.disconnect();
      wide.removeEventListener("change", place);
      img.removeEventListener("load", settle);
      img.removeEventListener("error", ready);
    };
  }, [heroRef, imgRef]);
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
      // As hero-push and hero-shade-in: the push is linear with the scroll;
      // the photo is fully --deep by 85% of the way, on a q^1.6 ease-in.
      photo.style.transform = `translate3d(0, ${(p * PUSH_TRAIL * height).toFixed(1)}px, 0) scale(${(1 + PUSH_SCALE * p).toFixed(4)})`;
      shade.style.opacity = Math.pow(Math.min(1, p / 0.85), 1.6).toFixed(3);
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
