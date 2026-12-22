"use client";

// The athlete type's emblem. Plays once, when it is scrolled into view, then
// stays on its last frame; with reduced motion it is only the last frame.
// Decorative. Only this athlete's own emblem is ever downloaded, and if it does
// not arrive the space closes up and the name stands on its own.

import { useEffect, useRef, useState } from "react";
import { ATHLETE_TYPE } from "@/lib/tool/athleteType";
import type { Archetype } from "@/lib/scoring/core";

export default function Emblem({ archetype, className }: { archetype: Archetype; className: string }) {
  const { emblem } = ATHLETE_TYPE[archetype];
  const src = `/images/emblems/${emblem}.webp`;
  const ref = useRef<HTMLSpanElement | null>(null);
  const [picture, setPicture] = useState<"loading" | "ready" | "failed">("loading");
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    let current = true;
    const img = new Image();
    img.onload = () => current && setPicture("ready");
    img.onerror = () => current && setPicture("failed");
    img.src = src;
    return () => {
      current = false;
    };
  }, [src]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setSeen(true);
        observer.disconnect();
      },
      { threshold: 0.7 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  if (picture === "failed") return null;
  return (
    <span
      ref={ref}
      aria-hidden="true"
      data-play={picture === "ready" && seen}
      data-fade={archetype === "BASE BUILDER" || undefined}
      className={`emblem ${className}`}
      style={picture === "ready" ? { backgroundImage: `url(${src})` } : undefined}
    />
  );
}
