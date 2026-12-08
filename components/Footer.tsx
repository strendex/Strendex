// components/Footer.tsx
import Link from "next/link";
import Image from "next/image";

export default function Footer() {
  return (
    <footer className="border-t border-white/10 bg-black/30">
      <div className="mx-auto max-w-6xl px-4 py-10">
        <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div className="text-sm text-white/70">
            <Image
              src="/brand/strendex-wordmark-mono-white.svg"
              alt="Strendex"
              width={8619}
              height={926}
              unoptimized
              style={{ height: "16px", width: "auto" }}
            />
            <div className="mt-1">
              Strength and endurance, benchmarked together.
            </div>
          </div>

          <nav className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <Link className="text-white/70 hover:text-white" href="/about">
              About
            </Link>
            <Link className="text-white/70 hover:text-white" href="/methodology">
              Methodology
            </Link>
            <Link className="text-white/70 hover:text-white" href="/contact">
              Contact
            </Link>
            <Link className="text-white/70 hover:text-white" href="/privacy">
              Privacy
            </Link>
            <Link className="text-white/70 hover:text-white" href="/terms">
              Terms
            </Link>
            <Link className="text-white/70 hover:text-white" href="/refunds">
              Refunds
            </Link>
          </nav>
        </div>

        <div className="mt-8 text-xs text-white/50">
          © {new Date().getFullYear()} Strendex. All rights reserved.
        </div>
      </div>
    </footer>
  );
}