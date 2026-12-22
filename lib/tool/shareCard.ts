// The share image: 1080 × 1920, drawn once and used everywhere (the preview on
// the page, Share and Download).
//
// The photo, its blurred copy behind, the shadow and the logo are one flat
// picture (public/images/tool/share-card-base.webp), so no browser has to blur
// anything. Only the words and the score are drawn here. Positions are read off
// the approved design (design-share-card.html).
//
// Nothing on it says more than the design: no bodyweight, lifts, time, tier or
// athlete type.

import { ANONYMOUS_NAME } from "./scoreSubmission";
import { wholePercent } from "./resultPresentation";

export const SHARE_CARD_WIDTH = 1080;
export const SHARE_CARD_HEIGHT = 1920;
export const SHARE_CARD_BASE = "/images/tool/share-card-base.webp";
export const SHARE_CARD_FILE = "strendex-card.png";

/** The card's text column. */
const LEFT = 154;
const RIGHT = 926;
/** Clear space always kept between the name and the score. */
const NAME_GAP = 36;
const NAME_SIZE = { max: 38, min: 28 } as const;

export type ShareCardData = {
  name: string;
  hybridScore: number;
  strengthPercentile: number;
  endurancePercentile: number;
};

export type ShareCardText = { strength: string; endurance: string; name: string | null; score: string };

/** The words on the card. A blank name is saved as "Anonymous" and counts as no name. */
export function shareCardText(data: ShareCardData): ShareCardText {
  const name = data.name.trim();
  return {
    strength: wholePercent(data.strengthPercentile),
    endurance: wholePercent(data.endurancePercentile),
    name: name && name !== ANONYMOUS_NAME ? name : null,
    score: String(data.hybridScore),
  };
}

/** What the picture says, for people who can't see it. */
export function shareCardAlt(data: ShareCardData): string {
  const t = shareCardText(data);
  return `Your athlete card. Stronger than ${t.strength}, faster than ${t.endurance}. ${nameLine(t.name)}: ${t.score}.`;
}

export function nameLine(name: string | null): string {
  return name ? `${name}’s Hybrid Score` : "Hybrid Score";
}

/**
 * The name line that fits `width`: shrunk first, then shortened with "…".
 * `measure` gives a line's width at a size.
 */
export function fitNameLine(
  name: string | null,
  width: number,
  measure: (text: string, size: number) => number,
): { text: string; size: number } {
  const full = nameLine(name);
  for (let size: number = NAME_SIZE.max; size >= NAME_SIZE.min; size -= 1) {
    if (measure(full, size) <= width) return { text: full, size };
  }
  const letters = Array.from(name ?? "");
  while (letters.length > 1) {
    letters.pop();
    const text = nameLine(`${letters.join("").trimEnd()}…`);
    if (measure(text, NAME_SIZE.min) <= width) return { text, size: NAME_SIZE.min };
  }
  return { text: nameLine(null), size: NAME_SIZE.min };
}

/** The first family of a CSS font list, as written: `"Archivo", "Archivo Fallback"` gives `"Archivo"`. */
export function realFamily(list: string): string {
  return list.split(",")[0].trim();
}

/** The longest the card waits for a font before it is drawn with what there is. */
const FONT_WAIT_MS = 6000;

/**
 * Waits for the card's fonts, and never fails. Ask only for the real family:
 * next/font lists a "Fallback" one after it that is just local("Arial"), and
 * asking for that rejects on a device without Arial, as most Android phones are.
 */
export async function waitForFonts(
  fonts: Pick<FontFaceSet, "load">,
  wanted: ReadonlyArray<{ font: string; text: string }>,
  waitMs: number = FONT_WAIT_MS,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.allSettled(wanted.map(async ({ font, text }) => fonts.load(font, text))),
    new Promise((resolve) => {
      timer = setTimeout(resolve, waitMs);
    }),
  ]);
  clearTimeout(timer);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("share card photo did not load"));
    img.src = src;
  });
}

/** Canvas letter-spacing is not in every Safari: place each letter, keeping the font's own kerning. */
function spacedPositions(ctx: CanvasRenderingContext2D, text: string, spacing: number): { x: number[]; width: number } {
  const letters = Array.from(text);
  const x = letters.map((_, i) => ctx.measureText(letters.slice(0, i + 1).join("")).width - ctx.measureText(letters[i]).width + i * spacing);
  return { x, width: ctx.measureText(text).width + letters.length * spacing };
}

function drawSpaced(ctx: CanvasRenderingContext2D, text: string, left: number, baseline: number, spacing: number): number {
  const { x, width } = spacedPositions(ctx, text, spacing);
  Array.from(text).forEach((letter, i) => ctx.fillText(letter, left + x[i], baseline));
  return width;
}

/** Draws the card. Rejects only when the photo or the browser's canvas is not available. */
export async function drawShareCard(data: ShareCardData): Promise<Blob> {
  const css = getComputedStyle(document.documentElement);
  const token = (name: string) => css.getPropertyValue(name).trim();
  const display = token("--font-archivo") || "sans-serif";
  const body = token("--font-geist") || "sans-serif";
  const lineIn = (family: string) => `700 expanded 67px ${family}`;
  const numberIn = (family: string) => `800 expanded 210px ${family}`;
  const line = lineIn(display);
  const number = numberIn(display);
  const label = (size: number, family = body) => `500 ${size}px ${family}`;
  const text = shareCardText(data);

  const [photo] = await Promise.all([
    loadImage(SHARE_CARD_BASE),
    waitForFonts(document.fonts, [
      { font: lineIn(realFamily(display)), text: "Stronger than Faster than 0123456789%" },
      { font: numberIn(realFamily(display)), text: "0123456789" },
      { font: label(38, realFamily(body)), text: `${nameLine(text.name)}… strendex.fit` },
    ]),
  ]);

  const canvas = document.createElement("canvas");
  canvas.width = SHARE_CARD_WIDTH;
  canvas.height = SHARE_CARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(photo, 0, 0, SHARE_CARD_WIDTH, SHARE_CARD_HEIGHT);
  ctx.textBaseline = "alphabetic";

  // Stronger than 72% / Faster than 58%
  ctx.font = line;
  for (const [words, value, colour, baseline] of [
    ["Stronger than ", text.strength, "--strength", 1231.8],
    ["Faster than ", text.endurance, "--endurance", 1312.2],
  ] as const) {
    ctx.fillStyle = token("--ink");
    const width = drawSpaced(ctx, words, LEFT, baseline, -1.675);
    ctx.fillStyle = token(colour);
    drawSpaced(ctx, value, LEFT + width, baseline, -1.675);
  }

  // The score, against the right edge.
  ctx.font = number;
  ctx.fillStyle = token("--accent");
  const { width: scoreWidth } = spacedPositions(ctx, text.score, -9.45);
  const scoreLeft = RIGHT - scoreWidth;
  drawSpaced(ctx, text.score, scoreLeft, 1539.6, -9.45);

  // The name, in what is left beside it.
  const measure = (value: string, size: number) => {
    ctx.font = label(size);
    return ctx.measureText(value).width;
  };
  const fitted = fitNameLine(text.name, scoreLeft - NAME_GAP - LEFT, measure);
  ctx.font = label(fitted.size);
  ctx.fillStyle = token("--ink");
  ctx.fillText(fitted.text, LEFT, 1478.8);
  ctx.font = label(32);
  ctx.fillStyle = token("--muted");
  ctx.fillText("strendex.fit", LEFT, 1533.9);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no image"))), "image/png");
  });
}
