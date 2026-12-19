"use client";

// The paywall: the only screen that shows the Blueprint's price, reached after
// a completed questionnaire (lib/athleteReview/flow.ts allowedView).
//
// Payment is offered only once the server says it is available; otherwise the
// action stays disabled and says so. Paying happens on Stripe's page. Nothing
// here grants access to a report.
//
// A short checkout page: on a 390×844 phone the whole price card, button
// included, fits the first screen. The "A look inside" card sits below the
// price card and appears only once it has loaded, so nothing above it moves.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { trackAthleteReview } from "@/lib/athleteReview/analytics";
import {
  UNREACHABLE_MESSAGE,
  fetchCheckoutAvailability,
  startCheckout,
  type CheckoutProblem,
} from "@/lib/athleteReview/checkoutClient";
import { confirmationsFor, type ConfirmationId } from "@/lib/athleteReview/confirmations";
import { BLUEPRINT_DELIVERABLES } from "@/lib/athleteReview/contents";
import { MY_BLUEPRINT_HREF } from "@/lib/athleteReview/flow";
import { BLUEPRINT_PRICE_SHORT, BLUEPRINT_PRICE_TERMS } from "@/lib/athleteReview/pricing";
import { fetchLookInside, type LookInside } from "@/lib/athleteReview/previewClient";
import { PAYWALL_ASSUMPTIONS } from "@/lib/athleteReview/safetyCopy";
import type { AssessmentAnswers, ResultSnapshotV1 } from "@/lib/athleteReview/types";
import Spinner from "@/components/Spinner";
import LookInsideCard from "./LookInsideCard";
import { ConfirmationBox, confirmationDomId } from "./notices";
import { FOCUS_RING, KICKER_CLASS, Kicker, PRIMARY_BUTTON, SECONDARY_BUTTON } from "./primitives";

export type PaymentState =
  | { status: "checking" }
  | { status: "unavailable" }
  | { status: "ready" }
  | { status: "starting" }
  | { status: "problem"; problem: CheckoutProblem; retry: "check" | "pay" };

const PAY_BUTTON = "mt-4 w-full";
const DISABLED_BUTTON =
  "inline-flex h-[52px] w-full cursor-not-allowed items-center justify-center rounded-[14px] border border-dashed border-white/20 px-6 text-[16px] font-semibold text-white/50";

/** The payment action and its one line of status, for every state. */
export function PaymentAction({
  state,
  onPay,
  onRetry,
  onBack,
}: {
  state: PaymentState;
  onPay: () => void;
  onRetry: () => void;
  onBack: () => void;
}) {
  let action: ReactNode = null;
  let message = "";

  if (state.status === "ready") {
    action = (
      <button
        type="button"
        onClick={onPay}
        aria-describedby="checkout-status"
        className={`${PRIMARY_BUTTON} ${PAY_BUTTON}`}
      >
        {`Get my plan — ${BLUEPRINT_PRICE_SHORT}`}
      </button>
    );
  } else if (state.status === "problem") {
    message = state.problem.message;
    if (state.problem.action === "retry") {
      action = (
        <button type="button" onClick={onRetry} aria-describedby="checkout-status" className={`${PRIMARY_BUTTON} ${PAY_BUTTON}`}>
          Try again
        </button>
      );
    } else if (state.problem.action === "restart") {
      // Not the primary style: someone who already paid should not press it.
      action = (
        <>
          <Link href={MY_BLUEPRINT_HREF} className={`${SECONDARY_BUTTON} ${PAY_BUTTON}`}>
            Open my Blueprint
          </Link>
          <button type="button" onClick={onRetry} aria-describedby="checkout-status" className={`${SECONDARY_BUTTON} mt-2 w-full`}>
            Start a new checkout
          </button>
        </>
      );
    } else if (state.problem.action === "open") {
      action = (
        <Link href={MY_BLUEPRINT_HREF} className={`${PRIMARY_BUTTON} ${PAY_BUTTON}`}>
          Open my Blueprint
        </Link>
      );
    } else if (state.problem.action === "answers") {
      action = (
        <button type="button" onClick={onBack} aria-describedby="checkout-status" className={`${PRIMARY_BUTTON} ${PAY_BUTTON}`}>
          Check my answers
        </button>
      );
    } else if (state.problem.action === "recalculate") {
      action = (
        <Link href="/tool?intent=athlete-review" className={`${PRIMARY_BUTTON} ${PAY_BUTTON}`}>
          Recalculate my score
        </Link>
      );
    }
  } else if (state.status === "starting") {
    action = (
      <button
        type="button"
        disabled
        aria-busy="true"
        aria-describedby="checkout-status"
        className={`${PRIMARY_BUTTON} ${PAY_BUTTON} cursor-wait gap-2`}
      >
        <Spinner />
        Opening checkout…
      </button>
    );
  } else {
    const label = {
      checking: `Get my plan — ${BLUEPRINT_PRICE_SHORT}`,
      unavailable: "Payment not available yet",
    }[state.status];
    if (state.status === "unavailable") {
      message =
        "Checkout isn’t open, so you can’t buy a Blueprint today and nothing has been charged. Your answers stay saved in this browser tab.";
    }
    action = (
      <button
        type="button"
        disabled
        aria-busy={state.status !== "unavailable"}
        aria-describedby="checkout-status"
        className={`${DISABLED_BUTTON} ${PAY_BUTTON}`}
      >
        {label}
      </button>
    );
  }

  // The purchase terms go under a button that starts a payment, and only there.
  const buying = state.status !== "problem" || state.problem.action === "retry" || state.problem.action === "restart";

  return (
    <>
      {action}
      {buying ? <PurchaseTerms /> : null}
      <p
        id="checkout-status"
        role={state.status === "problem" ? "alert" : "status"}
        className={`text-xs leading-relaxed text-white/65 ${message ? "mt-3" : ""}`}
      >
        {message}
      </p>
    </>
  );
}

const SMALL_LINK = "rounded underline underline-offset-2 hover:text-white/80";

/** The purchase terms, under the buy button. */
function PurchaseTerms() {
  return (
    <p className="mt-3 text-xs leading-relaxed text-white/55">
      <Link href="/refunds" className={SMALL_LINK}>
        14-day refund
      </Link>{" "}
      · Secure checkout by Stripe · By continuing you agree to the{" "}
      <Link href="/terms" className={SMALL_LINK}>
        Terms
      </Link>{" "}
      and{" "}
      <Link href="/privacy" className={SMALL_LINK}>
        Privacy Policy
      </Link>
    </p>
  );
}

export default function PaywallScreen({
  snapshot,
  answers,
  cancelled = false,
  onBack,
}: {
  snapshot: ResultSnapshotV1;
  answers: Partial<AssessmentAnswers>;
  /** Back from a cancelled checkout. */
  cancelled?: boolean;
  onBack: () => void;
}) {
  const [payment, setPayment] = useState<PaymentState>({ status: "checking" });
  const [checks, setChecks] = useState(0);
  // The boxes this athlete must tick. Asked again each time the paywall opens.
  const confirmations = confirmationsFor(answers);
  const [ticked, setTicked] = useState<Partial<Record<ConfirmationId, true>>>({});
  const [showUnticked, setShowUnticked] = useState(false);
  // The request in flight. Set until it fails or this page is shown again, so
  // repeated clicks cannot send a second one.
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetchCheckoutAvailability({ signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (result === "available") setPayment({ status: "ready" });
      else if (result === "unavailable") setPayment({ status: "unavailable" });
      else {
        setPayment({
          status: "problem",
          problem: { kind: "problem", code: "UNREACHABLE", message: UNREACHABLE_MESSAGE, action: "retry" },
          retry: "check",
        });
      }
    });
    return () => controller.abort();
  }, [checks]);

  const recheck = useCallback(() => {
    setPayment({ status: "checking" });
    setChecks((n) => n + 1);
  }, []);

  useEffect(() => {
    // The browser's Back from Stripe can restore this page exactly as it was
    // left, mid-redirect. Start again from a working button.
    const onShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      inFlight.current?.abort();
      inFlight.current = null;
      recheck();
    };
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("pageshow", onShow);
      // Left the paywall while a checkout was opening: do not redirect later.
      inFlight.current?.abort();
      inFlight.current = null;
    };
  }, [recheck]);

  async function pay(newAttempt = false) {
    if (inFlight.current) return;
    const unticked = confirmations.find((c) => !ticked[c.id]);
    if (unticked) {
      setShowUnticked(true);
      document.getElementById(confirmationDomId(unticked.id))?.focus();
      return;
    }
    const controller = new AbortController();
    inFlight.current = controller;
    setPayment({ status: "starting" });

    const outcome = await startCheckout(snapshot, { ...answers, ...ticked }, { newAttempt, signal: controller.signal });
    if (controller.signal.aborted) return;
    if (outcome.kind === "redirect") {
      window.location.assign(outcome.url);
      return;
    }

    inFlight.current = null;
    if (outcome.kind === "unavailable") {
      setPayment({ status: "unavailable" });
      return;
    }
    if (outcome.blockedHost !== undefined) {
      trackAthleteReview("athlete_review_checkout_blocked", { host: outcome.blockedHost });
    }
    setPayment({ status: "problem", problem: outcome, retry: "pay" });
  }

  // Fetched once; until it arrives, or if it fails, the card is not there.
  const [session, setSession] = useState<LookInside | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetchLookInside(snapshot, answers, { signal: controller.signal }).then((next) => {
      if (!controller.signal.aborted) setSession(next);
    });
    return () => controller.abort();
    // The answers are complete and fixed on this screen: fetched once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div>
      {cancelled ? (
        <p
          role="status"
          className="mb-5 rounded-xl border border-white/15 bg-white/[0.03] px-4 py-3 text-sm leading-relaxed text-white/80"
        >
          Checkout was cancelled. Your answers are saved.
        </p>
      ) : null}
      <Kicker>Performance Blueprint</Kicker>
      <h1
        data-screen-heading
        tabIndex={-1}
        className="type-h1 mt-2 text-white outline-none"
      >
        Your 8-week plan is ready.
      </h1>
      <p className="mt-3 text-base leading-relaxed text-white/70">
        Built from your {snapshot.display.hybridScore} Hybrid Score, your goals and your
        schedule.
      </p>

      <section aria-label="Price" className="mt-5 rounded-2xl border border-white/15 bg-[#16191F] p-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p className="text-[32px] font-semibold leading-none tracking-tight tabular-nums text-white">
            {BLUEPRINT_PRICE_SHORT}
          </p>
          <p className="text-sm text-white/65">{BLUEPRINT_PRICE_TERMS}</p>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-white/85">{PAYWALL_ASSUMPTIONS}</p>
        {confirmations.length > 0 ? (
          <div className="mt-3 space-y-2">
            {confirmations.map((c) => (
              <ConfirmationBox
                key={c.id}
                confirmation={c}
                checked={ticked[c.id] === true}
                error={showUnticked && !ticked[c.id]}
                disabled={payment.status === "starting"}
                onChange={(on) =>
                  setTicked((prev) => {
                    const next = { ...prev };
                    if (on) next[c.id] = true;
                    else delete next[c.id];
                    return next;
                  })
                }
              />
            ))}
          </div>
        ) : null}

        <PaymentAction
          state={payment}
          onPay={() => pay()}
          onRetry={() => {
            if (payment.status !== "problem") return;
            if (payment.retry === "check") recheck();
            else void pay(payment.problem.action === "restart");
          }}
          onBack={onBack}
        />
      </section>

      {session ? <LookInsideCard session={session} /> : null}

      <section aria-labelledby="paywall-contents" className="mt-8">
        <h2 id="paywall-contents" className={KICKER_CLASS}>
          What’s included
        </h2>
        <ul className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
          {BLUEPRINT_DELIVERABLES.map((row) => (
            <li key={row.title} className="flex items-center gap-2.5 text-sm text-white/85">
              <svg
                aria-hidden="true"
                viewBox="0 0 12 12"
                className="h-3 w-3 shrink-0 text-white/55"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              >
                <path d="M2.5 6.2 5 8.6l4.5-5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {row.title}
            </li>
          ))}
        </ul>
      </section>

      <button type="button" onClick={onBack} className={`-ml-1 mt-5 inline-flex h-11 items-center px-1 text-sm text-white/65 underline underline-offset-4 hover:text-white ${FOCUS_RING} rounded`}>
        Back to my answers
      </button>

      <p className="mt-3 text-xs leading-relaxed text-white/65">
        Scores and the plan are calculated by Strendex. Two short passages may be
        written by AI from your results and answers. Training guidance, not
        medical advice.
      </p>
    </div>
  );
}
