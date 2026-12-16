"use client";

import { useEffect, useState } from "react";
import { SCORE_DURATION_MS, usePrefersReducedMotion } from "@/components/home/motion";

/**
 * The score counting up from 0 once, when it mounts. The final number holds the
 * width, and is the only one screen readers get. Reduced motion shows it at once.
 */
export default function ScoreCountUp({ value }: { value: number }) {
  const reduced = usePrefersReducedMotion();
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (reduced) return;
    let frame = 0;
    let start: number | null = null;
    const tick = (now: number) => {
      start ??= now;
      const t = Math.min(1, (now - start) / SCORE_DURATION_MS);
      setProgress(1 - (1 - t) ** 3);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [reduced]);

  const decimals = Number.isInteger(value) ? 0 : 1;
  const shown = reduced || progress === 1 ? String(value) : (value * progress).toFixed(decimals);

  return (
    <span className="relative inline-block tabular-nums">
      <span className="opacity-0">{value}</span>
      <span aria-hidden="true" className="absolute inset-0">
        {shown}
      </span>
    </span>
  );
}
