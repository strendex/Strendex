"use client";

// A paid Blueprint: waiting for the payment's confirmation, building the report,
// and the report. Reached from a URL anyone can type, so it shows only what the
// report API answers for this browser (lib/athleteReview/deliveryClient.ts).
//
// An attempt starts by itself exactly once, when the server says nothing has
// been started for a confirmed order. After any failure, interruption or lost
// answer, only a tap starts another: each one is a paid model call.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { scoreBand, trackAthleteReview } from "@/lib/athleteReview/analytics";
import {
  deliveryNotice,
  fetchDelivery,
  startGeneration,
  type Delivery,
} from "@/lib/athleteReview/deliveryClient";
import { haptic } from "@/lib/haptics";
import { showScreen } from "@/lib/ui/screen";
import { GeneratingScreen } from "./screens";
import { Kicker, PRIMARY_BUTTON, SECONDARY_BUTTON } from "./primitives";
import { isBlueprintV2Result } from "@/lib/blueprint/reportTypes";
import BlueprintReport from "./blueprint-v2/BlueprintReport";
import ReportView from "./ReportView";
import SavedLinkBox from "./SavedLinkBox";
import { accessNote } from "./report/ReportActions";

const CONFIRMING_POLL_MS = 3_000;
/** About two minutes, then the page stops asking by itself. */
const MAX_CONFIRMING_POLLS = 40;
/**
 * While the report is being written. Short, so the buyer sees it within about
 * two seconds of it being saved: writing takes about ten (delivery.ts). Ends by
 * itself: the server stops answering "generating" when the lease runs out.
 */
const GENERATING_POLL_MS = 2_000;
/** After a dropped connection: not a failure yet, but no reason to hurry. */
const RETRY_READ_MS = 5_000;
/** A dropped connection while waiting is not a failure yet. */
const MAX_FAILED_READS = 5;

type Screen =
  | { kind: "loading" }
  | { kind: "confirming" }
  | { kind: "generating" }
  | { kind: "settled"; delivery: Delivery };

export default function DeliveryScreen({ orderId }: { orderId: string | null }) {
  const [screen, setScreen] = useState<Screen>({ kind: "loading" });
  // Which run of the effect below is current, and whether it begins with a start.
  const [run, setRun] = useState<{ n: number; start: string | null }>({ n: 0, start: null });
  const started = useRef(false);
  const building = useRef(false);
  // The order's saved link, once any read has given it.
  const [savedLink, setSavedLink] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let confirmingPolls = 0;
    let failedReads = 0;

    const readLater = (ms: number) => {
      timer = setTimeout(() => void read(), ms);
    };

    async function read() {
      const d = await fetchDelivery(orderId, { signal });
      if (!signal.aborted) await show(d);
    }

    async function start(id: string) {
      started.current = true;
      building.current = true;
      setScreen({ kind: "generating" });
      trackAthleteReview("athlete_review_generation_started");
      const d = await startGeneration(id);
      if (signal.aborted) return;
      // Its answer was lost: ask what happened, never send it again.
      if (d.state === "unreachable") readLater(RETRY_READ_MS);
      // "complete" here carries no report; the next read does.
      else if (d.state === "complete") await read();
      else await show(d);
    }

    async function show(d: Delivery) {
      if (d.savedLink) setSavedLink(d.savedLink);
      if (d.state === "unreachable" && failedReads < MAX_FAILED_READS && (building.current || confirmingPolls > 0)) {
        failedReads += 1;
        readLater(RETRY_READ_MS);
        return;
      }
      if (d.state !== "unreachable") failedReads = 0;

      if (d.state === "confirming" && confirmingPolls < MAX_CONFIRMING_POLLS) {
        confirmingPolls += 1;
        setScreen({ kind: "confirming" });
        readLater(CONFIRMING_POLL_MS);
        return;
      }
      if (d.state === "generating") {
        building.current = true;
        setScreen({ kind: "generating" });
        readLater(GENERATING_POLL_MS);
        return;
      }
      if (d.state === "ready" && d.orderId && !started.current) {
        await start(d.orderId);
        return;
      }
      if (d.state === "complete" && !d.result) {
        setScreen({ kind: "settled", delivery: { ...d, state: "unavailable" } });
        return;
      }

      if (building.current) {
        building.current = false;
        if (d.result) {
          haptic("report");
          trackAthleteReview("athlete_review_generated", {
            model: d.result.meta?.model ?? null,
            primary_scenario_id: d.result.scenarios.find((s) => s.isPrimary)?.id ?? null,
            score_band: scoreBand(d.result.computed.hq),
          });
        } else {
          trackAthleteReview("athlete_review_generation_failed", { error_type: d.state });
        }
      }
      setScreen({ kind: "settled", delivery: d });
    }

    // Follows the server, an external system. Deferred, so that a development
    // double-mount cancels the first run before it can start anything.
    timer = setTimeout(() => void (run.start ? start(run.start) : read()), 0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [orderId, run]);

  const check = useCallback(() => {
    // Asked for by a tap, so a confirmed order that never started may start.
    started.current = false;
    setScreen({ kind: "loading" });
    setRun((r) => ({ n: r.n + 1, start: null }));
  }, []);

  const tryAgain = useCallback((id: string) => {
    setScreen({ kind: "generating" });
    setRun((r) => ({ n: r.n + 1, start: id }));
  }, []);

  // A repeated answer while waiting is the same screen; only a new one moves
  // focus to its heading.
  const root = useRef<HTMLDivElement>(null);
  const screenKey = screen.kind === "settled" ? screen.delivery.state : screen.kind;
  useEffect(() => {
    if (screenKey === "loading") return;
    showScreen(root.current?.querySelector<HTMLElement>("[data-screen-heading]") ?? null);
  }, [screenKey]);

  if (screen.kind === "loading") return <div className="min-h-[40vh]" aria-busy="true" />;

  return (
    <div ref={root} key={screenKey} className="screen-in">
      <DeliveryContent screen={screen} savedLink={savedLink} tryAgain={tryAgain} check={check} />
    </div>
  );
}

function DeliveryContent({
  screen,
  savedLink,
  tryAgain,
  check,
}: {
  screen: Exclude<Screen, { kind: "loading" }>;
  savedLink: string | null;
  tryAgain: (orderId: string) => void;
  check: () => void;
}) {
  if (screen.kind === "confirming") {
    return (
      <Centered title="Confirming your payment" role="status">
        This usually takes a few seconds. This page updates by itself.
      </Centered>
    );
  }

  if (screen.kind === "generating") {
    return (
      <div>
        <GeneratingScreen />
        <p className="mx-auto max-w-xs text-center text-xs leading-relaxed text-white/65">
          {savedLink
            ? "This can take a few minutes. Your purchase is saved, so you can reopen this page in this browser or from your saved link."
            : "This can take a few minutes. Your purchase is saved, so you can reopen this page in this browser."}
        </p>
        {savedLink ? <SavedLinkBox link={savedLink} className="mx-auto mt-8 max-w-md" /> : null}
      </div>
    );
  }

  const { delivery } = screen;
  if (delivery.state === "complete" && delivery.result) {
    return (
      <div className="ph-no-capture">
        {/* A v2 report has the plan engine's plan; anything else is the original format. */}
        {isBlueprintV2Result(delivery.result) ? (
          <>
            <BlueprintReport result={delivery.result} />
            <div className="mx-auto max-w-[880px] pb-8">
              {savedLink ? <SavedLinkBox link={savedLink} /> : null}
              <p className="mt-4 text-xs leading-relaxed text-white/55">{accessNote(Boolean(savedLink))}</p>
            </div>
          </>
        ) : (
          <ReportView result={delivery.result} savedLink={savedLink ?? undefined} />
        )}
      </div>
    );
  }

  const notice = deliveryNotice(delivery);
  let action: ReactNode = null;
  if (notice.action === "start" && delivery.orderId) {
    const id = delivery.orderId;
    action = (
      <button type="button" onClick={() => tryAgain(id)} className={`${PRIMARY_BUTTON} w-full`}>
        {notice.label}
      </button>
    );
  } else if (notice.action === "check") {
    action = (
      <button type="button" onClick={check} className={`${PRIMARY_BUTTON} w-full`}>
        {notice.label}
      </button>
    );
  } else if (notice.action !== "none") {
    const href = { contact: "/contact", home: "/", checkout: "/athlete-review?step=check", start: "/contact" }[notice.action];
    action = (
      <Link href={href} className={`${SECONDARY_BUTTON} w-full`}>
        {notice.label}
      </Link>
    );
  }

  return (
    <Centered title={notice.title} role="alert" action={action} reference={notice.action === "contact" ? delivery.orderId : null}>
      {notice.message}
    </Centered>
  );
}

function Centered({
  title,
  role,
  children,
  action,
  reference,
}: {
  title: string;
  role: "status" | "alert";
  children: ReactNode;
  action?: ReactNode;
  reference?: string | null;
}) {
  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center text-center">
      <div role={role}>
        <Kicker>Performance Blueprint</Kicker>
        <h1 data-screen-heading tabIndex={-1} className="type-h3 mt-3 text-white outline-none">{title}</h1>
        <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-white/60">{children}</p>
      </div>
      {reference ? (
        <p className="mt-4 max-w-full text-xs text-white/65">
          Order reference <span className="select-all break-all text-white/75">{reference}</span>
        </p>
      ) : null}
      {action ? <div className="mt-6 w-full max-w-xs">{action}</div> : null}
    </div>
  );
}
