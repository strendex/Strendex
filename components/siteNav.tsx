import Image from "next/image";

/**
 * What the header (components/Header.tsx) and its phone menu
 * (components/MobileMenu.tsx) share.
 */

/** The header's links, in order. Rankings is temporarily hidden from the nav
 *  while the athlete dataset grows; /rankings itself still works. Restore the
 *  link here when rankings open. */
export const NAV_LINKS = [
  { href: "/athlete-review", label: "Performance Blueprint" },
  { href: "/about", label: "About" },
] as const;

/** A link is current on its own page and on the pages under it. */
export function isCurrent(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The lime mark and white wordmark: 18px tall on phones, 20px from md,
 *  20–28px from lg with the width of the screen. */
export function Logo({ className = "" }: { className?: string }) {
  return (
    <Image
      src="/brand/strendex-logo-on-dark.svg"
      alt="Strendex"
      width={8619}
      height={926}
      preload
      unoptimized
      className={`h-[18px] w-auto md:h-5 lg:h-[clamp(20px,1.6vw,28px)] ${className}`}
    />
  );
}

/** The lime mark on its own: the calculator's steps on phones and tablets. */
export function LogoMark({ className = "" }: { className?: string }) {
  return (
    <Image
      src="/brand/strendex-mark-lime.svg"
      alt="Strendex"
      width={100}
      height={100}
      unoptimized
      className={`h-[27px] w-auto ${className}`}
    />
  );
}
