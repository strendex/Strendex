"use client";

// The shareable athlete card. The picture on the page IS the file that is
// shared or downloaded (lib/tool/shareCard.ts), drawn as soon as the results
// show: iPhone Safari refuses to share anything that is made after the tap.

import { useEffect, useRef, useState } from "react";
import { CALCULATOR_URL } from "@/lib/site";
import { SHARE_CARD_FILE, drawShareCard, shareCardAlt, type ShareCardData } from "@/lib/tool/shareCard";

type Card = { state: "drawing" } | { state: "ready"; file: File; url: string } | { state: "failed" };

function download(url: string) {
  const link = document.createElement("a");
  link.download = SHARE_CARD_FILE;
  link.href = url;
  link.click();
}

/** The phone's own share menu, with the picture. Without one, the picture is downloaded instead. */
async function share(file: File, url: string) {
  if (!navigator.canShare?.({ files: [file] })) return download(url);
  try {
    await navigator.share({ files: [file] });
  } catch (error) {
    // Closing the menu is not a problem to report.
    if (error instanceof DOMException && error.name === "AbortError") return;
    download(url);
  }
}

export default function AthleteCard({ data, wide }: { data: ShareCardData; wide: boolean }) {
  const { name, hybridScore, strengthPercentile, endurancePercentile } = data;
  const [card, setCard] = useState<Card>({ state: "drawing" });
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  useEffect(() => {
    let current = true;
    let url: string | null = null;
    drawShareCard({ name, hybridScore, strengthPercentile, endurancePercentile })
      .then((blob) => {
        if (!current) return;
        url = URL.createObjectURL(blob);
        setCard({ state: "ready", file: new File([blob], SHARE_CARD_FILE, { type: "image/png" }), url });
      })
      .catch(() => {
        if (current) setCard({ state: "failed" });
      });
    return () => {
      current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [name, hybridScore, strengthPercentile, endurancePercentile, attempt]);

  async function copyLink() {
    let done: "yes" | "no" = "yes";
    try {
      // Only the public calculator: nobody's name or numbers.
      await navigator.clipboard.writeText(CALCULATOR_URL);
    } catch {
      done = "no";
    }
    setCopied(done);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(null), 4000);
  }

  const preview = (
    <div className="share-preview" aria-busy={card.state === "drawing"}>
      {card.state === "ready" ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={card.url} alt={shareCardAlt(data)} width={1080} height={1920} />
      ) : null}
    </div>
  );
  const buttons = (
    <>
      {card.state === "failed" ? (
        <button
          type="button"
          className="tool-btn tool-btn-quiet"
          onClick={() => {
            setCard({ state: "drawing" });
            setAttempt((n) => n + 1);
          }}
        >
          Try again
        </button>
      ) : (
        <button
          type="button"
          className="tool-btn tool-btn-quiet"
          disabled={card.state !== "ready"}
          onClick={() => {
            if (card.state !== "ready") return;
            if (wide) download(card.url);
            else void share(card.file, card.url);
          }}
        >
          {wide ? "Download" : "Share"}
        </button>
      )}
      <button type="button" className="tool-btn tool-btn-quiet" onClick={copyLink}>
        {copied === "yes" ? "Link copied" : "Copy link"}
      </button>
    </>
  );
  const messages = (
    <div role="status" className="text-[15px] text-subtle">
      {card.state === "failed" ? <p className="pt-3">We couldn’t make your card. Check your connection and try again.</p> : null}
      {copied === "yes" ? <span className="sr-only">Link copied</span> : null}
      {copied === "no" ? <p className="pt-3">Your browser blocked copying. The link is strendex.fit/tool</p> : null}
    </div>
  );
  const words = (
    <>
      <h3 id="athlete-card" className="tool-title mb-2">
        Your athlete card
      </h3>
      <p className="rcard-text">Post your card. Tag someone who thinks they’d beat you.</p>
    </>
  );

  return wide ? (
    <section
      aria-labelledby="athlete-card"
      className="rcard grid grid-cols-[minmax(0,290px)_minmax(150px,1fr)] items-center gap-7"
    >
      {preview}
      <div>
        {words}
        <div className="mt-[22px] grid gap-2.5">{buttons}</div>
        {messages}
      </div>
    </section>
  ) : (
    <section aria-labelledby="athlete-card" className="rcard">
      {words}
      <div className="mx-auto mt-4 max-w-[440px]">{preview}</div>
      <div className="mt-4 grid grid-cols-2 gap-2.5">{buttons}</div>
      {messages}
    </section>
  );
}
