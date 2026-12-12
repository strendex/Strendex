"use client";

// The paywall: the only screen that shows the Blueprint's price, reached after
// a completed questionnaire (lib/athleteReview/flow.ts allowedView).
//
// Payment is offered only once the server says it is available; otherwise the
// action stays disabled and says so. Paying happens on Stripe's page. Nothing
// here grants access to a report.
//
// Above the price: the athlete's real week 1 (lib/athleteReview/previewClient.ts) and
// a blurred, static stand-in for weeks 2–8. Its space is reserved while it
// loads, and it collapses if it fails; either way the payment button keeps its
// place on screen. On phones a glass bar carries the price and the payment
// button while the main one is off screen.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { trackAthleteReview } from "@/lib/athleteReview/analytics";
import {
  UNREACHABLE_MESSAGE,
  fetchCheckoutAvailability,
  startCheckout,
  type CheckoutProblem,
} from "@/lib/athleteReview/checkoutClient";
import { BLUEPRINT_DELIVERABLES } from "@/lib/athleteReview/contents";
import { MY_BLUEPRINT_HREF } from "@/lib/athleteReview/flow";
import { BLUEPRINT_PRICE, BLUEPRINT_PRICE_TERMS } from "@/lib/athleteReview/pricing";
import { fetchWeekOnePreview, type WeekOnePreview } from "@/lib/athleteReview/previewClient";
import { GOAL_OPTIONS } from "@/lib/athleteReview/questions";
import type { AssessmentAnswers, ResultSnapshotV1 } from "@/lib/athleteReview/types";
import { LockedWeeks, WeekOneHeading, WeekOneSkeleton } from "./PaywallPreview";
import { FOCUS_RING, KICKER_CLASS, Kicker, PRIMARY_BUTTON, SECONDARY_BUTTON } from "./primitives";

/** The main "Continue to payment" button, watched by the sticky bar. */
export const PAY_BUTTON_ID = "paywall-pay";

type WeekOneComponent = (props: { preview: WeekOnePreview }) => ReactNode;
type PreviewState =
  | { status: "loading" }
  | { status: "ready"; preview: WeekOnePreview; Week: WeekOneComponent }
  | { status: "failed" };

/** The data and the panel's code arrive together, so the panel appears in one step. */
async function loadWeekOne(
  snapshot: ResultSnapshotV1,
  answers: Partial<AssessmentAnswers>,
  signal: AbortSignal,
): Promise<PreviewState> {
  const [preview, Week] = await Promise.all([
    fetchWeekOnePreview(snapshot, answers, { signal }),
    import("./PaywallWeekOne").then((m) => m.default as WeekOneComponent).catch(() => null),
  ]);
  return preview && Week ? { status: "ready", preview, Week } : { status: "failed" };
}

export type PaymentState =
  | { status: "checking" }
  | { status: "unavailable" }
  | { status: "ready" }
  | { status: "starting" }
  | { status: "problem"; problem: CheckoutProblem; retry: "check" | "pay" };

const PAY_BUTTON = "mt-5 w-full";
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
    message = "You’ll complete payment on Stripe’s secure checkout page.";
    action = (
      <button
        type="button"
        id={PAY_BUTTON_ID}
        onClick={onPay}
        aria-describedby="checkout-status"
        className={`${PRIMARY_BUTTON} ${PAY_BUTTON}`}
      >
        Continue to payment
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
  } else {
    const label = {
      checking: "Continue to payment",
      unavailable: "Payment not available yet",
      starting: "Opening checkout…",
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
        className="mt-3 min-h-5 text-[13px] leading-relaxed text-white/65"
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
    <p className="mt-4 text-xs leading-relaxed text-white/45">
      One-time {BLUEPRINT_PRICE} ·{" "}
      <Link href="/refunds" className={SMALL_LINK}>
        14-day refund
      </Link>{" "}
      · By continuing you agree to the{" "}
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
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [payment, setPayment] = useState<PaymentState>({ status: "checking" });
  const [checks, setChecks] = useState(0);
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
    const controller = new AbortController();
    inFlight.current = controller;
    setPayment({ status: "starting" });

    const outcome = await startCheckout(snapshot, answers, { newAttempt, signal: controller.signal });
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

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  // Week 1 preview. Fetched once; a failure only removes it.
  const [preview, setPreview] = useState<PreviewState>({ status: "loading" });
  const priceRef = useRef<HTMLElement>(null);
  // Where the price card was on screen just before the preview changed size.
  const anchorTop = useRef<number | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void loadWeekOne(snapshot, answers, controller.signal).then((next) => {
      if (controller.signal.aborted) return;
      anchorTop.current = priceRef.current?.getBoundingClientRect().top ?? null;
      setPreview(next);
    });
    return () => controller.abort();
    // The answers are complete and fixed on this screen: fetched once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // If the price card was on screen, keep it exactly where it was: the payment
  // button never moves under a thumb, whatever height the preview turned out.
  useLayoutEffect(() => {
    const before = anchorTop.current;
    anchorTop.current = null;
    const card = priceRef.current;
    if (before === null || !card) return;
    const after = card.getBoundingClientRect().top;
    if (before >= 0 && before <= window.innerHeight && after !== before) window.scrollBy(0, after - before);
  }, [preview.status]);

  // Sticky bar: only while payment is ready and the main button is off screen
  // (and not over the footer).
  const [payOnScreen, setPayOnScreen] = useState(true);
  const ready = payment.status === "ready";
  useEffect(() => {
    if (!ready) return;
    const button = document.getElementById(PAY_BUTTON_ID);
    const footer = document.querySelector("footer");
    if (!button || typeof IntersectionObserver === "undefined") return;
    const seen = new Map<Element, boolean>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) seen.set(entry.target, entry.isIntersecting);
      setPayOnScreen([...seen.values()].some(Boolean));
    });
    observer.observe(button);
    if (footer) observer.observe(footer);
    return () => {
      observer.disconnect();
      setPayOnScreen(true);
    };
  }, [ready]);
  const showBar = ready && !payOnScreen;

  const goal = GOAL_OPTIONS.find((o) => o.value === answers.primaryGoal)?.label;
  const days = answers.daysAvailable;
  const builtFrom = [
    { label: "Hybrid Score", value: String(snapshot.display.hybridScore) },
    ...(goal ? [{ label: "Goal", value: goal }] : []),
    ...(days ? [{ label: "Training", value: `${days} day${days === 1 ? "" : "s"} a week` }] : []),
  ];

  return (
    <div className="pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-0">
      {cancelled ? (
        <p
          role="status"
          className="mb-8 rounded-xl border border-white/15 bg-white/[0.03] px-4 py-3 text-sm leading-relaxed text-white/80"
        >
          Checkout was cancelled. Your answers are saved.
        </p>
      ) : null}
      <Kicker>Performance Blueprint</Kicker>
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="mt-3 text-balance font-display text-[clamp(34px,9vw,52px)] uppercase leading-[0.95] tracking-[0.005em] text-white outline-none"
      >
        Unlock your Performance Blueprint.
      </h1>
      <p className="mt-4 text-[15px] leading-relaxed text-white/70 sm:text-[16px]">
        A personalized eight-week training plan, built from your results,
        training background and goals.
      </p>

      {preview.status === "failed" ? null : (
        <section aria-labelledby="paywall-week-one" aria-busy={preview.status === "loading"} className="mt-8">
          <WeekOneHeading />
          {preview.status === "ready" ? <preview.Week preview={preview.preview} /> : <WeekOneSkeleton />}
          <LockedWeeks />
        </section>
      )}

      <section
        ref={priceRef}
        aria-label="Price"
        className="mt-6 rounded-2xl border border-white/15 bg-[#16191F] p-5 sm:p-6"
      >
        <p className="text-[32px] font-semibold leading-none tracking-tight tabular-nums text-white">
          {BLUEPRINT_PRICE}
        </p>
        <p className="mt-2 text-balance text-[14px] text-white/65">{BLUEPRINT_PRICE_TERMS}</p>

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

        <h2 className={`mt-5 border-t border-white/[0.08] pt-4 ${KICKER_CLASS}`}>Built from</h2>
        <dl className="mt-3 space-y-2 text-[13px]">
          {builtFrom.map((r) => (
            <div key={r.label} className="flex justify-between gap-4">
              <dt className="text-white/50">{r.label}</dt>
              <dd className="min-w-0 text-right text-white/85">{r.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="paywall-contents" className="mt-8">
        <h2 id="paywall-contents" className={KICKER_CLASS}>
          What’s included
        </h2>
        <ul className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
          {BLUEPRINT_DELIVERABLES.map((row) => (
            <li key={row.title} className="flex items-center gap-2.5 text-[14px] text-white/85">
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

      <button type="button" onClick={onBack} className={`${SECONDARY_BUTTON} mt-6 w-full`}>
        Back to my answers
      </button>

      <p className="mt-5 text-xs leading-relaxed text-white/45">
        Scores and the plan are calculated by Strendex. Two short passages are
        written by AI from your results and answers. Training guidance, not
        medical advice.
      </p>

      {/* Phones: the price and the payment button while the main one is off
          screen (.sticky-glass in globals.css, the result bar's style). */}
      {ready ? (
        <div aria-hidden={!showBar} inert={!showBar} data-shown={showBar} className="sticky-glass lg:hidden">
          <div className="flex items-center justify-between gap-3 pl-2">
            <div className="min-w-0">
              <span className="block text-[18px] font-semibold leading-tight tabular-nums text-white">{BLUEPRINT_PRICE}</span>
              <span className="block text-xs text-white/60">One-time</span>
            </div>
            <button
              type="button"
              onClick={() => pay()}
              className={`inline-flex h-[52px] shrink-0 items-center justify-center rounded-[14px] bg-[#DFFF00] px-5 text-[16px] font-semibold text-[#0E1014] transition hover:brightness-105 ${FOCUS_RING}`}
            >
              Continue to payment
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
