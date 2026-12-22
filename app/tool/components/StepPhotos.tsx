// The photo behind each step. Decorative: hidden from screen readers.
//
// One <picture> per step, so a phone only ever downloads phone photos and a
// laptop only desktop ones. The next step's photo is on the page, unseen, as
// soon as the current step is (so moving on never waits for it); the results
// photo is preloaded the same way during the last step.

import { preload } from "react-dom";
import type { StepNumber } from "@/lib/tool/stepCheck";

/** Where the desktop layout starts. In step with app/tool/tool.css. */
export const DESKTOP = "(min-width: 1024px)";
const PHONE = "(max-width: 1023.98px)";

export type PhotoName = "step-1" | "step-2" | "step-3" | "results";

const file = (name: PhotoName, screen: "phone" | "desktop", type: "avif" | "webp") =>
  `/images/tool/${name}-${screen}.${type}`;

const SIZE: Record<"step" | "results", { width: number; height: number }> = {
  step: { width: 852, height: 1000 },
  results: { width: 874, height: 1701 },
};

export function Photo({ name, priority }: { name: PhotoName; priority: "high" | "low" }) {
  const size = SIZE[name === "results" ? "results" : "step"];
  return (
    <picture>
      <source media={DESKTOP} type="image/avif" srcSet={file(name, "desktop", "avif")} />
      <source media={DESKTOP} type="image/webp" srcSet={file(name, "desktop", "webp")} />
      <source type="image/avif" srcSet={file(name, "phone", "avif")} />
      {/* Already sized and compressed per screen (public/images/tool). */}
      <img src={file(name, "phone", "webp")} alt="" {...size} fetchPriority={priority} decoding="async" />
    </picture>
  );
}

function preloadResultsPhoto() {
  for (const [screen, media] of [["phone", PHONE], ["desktop", DESKTOP]] as const) {
    preload(file("results", screen, "avif"), { as: "image", type: "image/avif", media, fetchPriority: "low" });
  }
}

export default function StepPhotos({ step }: { step: StepNumber }) {
  if (step === 3) preloadResultsPhoto();
  return (
    <div className="steps-photo" aria-hidden="true">
      {([1, 2, 3] as const)
        // Only the photos seen so far, and the next one.
        .filter((n) => n <= step + 1)
        .map((n) => (
          <div key={n} className="step-shot" data-shot={`step-${n}`} data-on={n === step}>
            <Photo name={`step-${n}`} priority={n === step ? "high" : "low"} />
          </div>
        ))}
    </div>
  );
}
