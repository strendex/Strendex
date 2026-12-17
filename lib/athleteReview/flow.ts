// Questionnaire navigation for the Performance Blueprint. Pure module — no
// React, and no direct `window` access: the page passes in `window.history`,
// tests pass in a fake.
//
// The URL is the source of truth for which screen is showing:
//   /athlete-review                 intro
//   /athlete-review?step=2          questionnaire step 2
//   /athlete-review?step=2&edit=1   step 2, edited from the check screen
//   /athlete-review?step=check      check your answers
//   /athlete-review?step=get        the paywall
//   /athlete-review?checkout=cancelled   the paywall, back from Stripe
//   /athlete-review?order=<id>      back from Stripe, or reopened: that order
//   /athlete-review?view=blueprint  this browser's newest paid order
//   /athlete-review?checkout=success     the same; the return URL of older checkouts
// An order id in the URL proves nothing and grants nothing: the report API checks
// the browser's cookie, the payment and the entitlement every time.
// Screens change with history.pushState, which the Next.js app router supports
// and keeps in sync with useSearchParams. A refresh therefore reopens the same
// screen, and the browser's back and forward buttons move between screens
// without reloading anything.
//
// On-page Back must not walk out of the questionnaire by accident. Every entry
// this flow pushes records the screen it was pushed FROM. The entries behind
// an entry never change, so when that record matches where Back should go,
// the previous entry is known to be that screen of this questionnaire and
// history.back() is safe. Otherwise Back replaces the current entry instead.
// The record lives in history.state, which browsers keep across a refresh, so
// nothing is lost when the page reloads.

import type { StepNumber } from "./questions";

export type StepN = StepNumber;

const LAST_STEP: StepN = 4;

export type FlowView =
  | { phase: "intro" }
  | { phase: "assessment"; step: StepN; editing: boolean }
  | { phase: "review" }
  | { phase: "paywall" }
  | { phase: "delivery"; orderId: string | null };

/** Where this browser's newest paid Blueprint opens. */
export const MY_BLUEPRINT_HREF = "/athlete-review?view=blueprint";

const ORDER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Where Continue goes from a step. Editing from the check screen returns to it. */
export function continueTarget(step: StepN, editing: boolean): FlowView {
  if (editing || step === LAST_STEP) return { phase: "review" };
  return { phase: "assessment", step: (step + 1) as StepN, editing: false };
}

/** Where Back goes from a step. */
export function backTarget(step: StepN, editing: boolean): FlowView {
  if (editing) return { phase: "review" };
  if (step === 1) return { phase: "intro" };
  return { phase: "assessment", step: (step - 1) as StepN, editing: false };
}

/**
 * The view that may actually show. The check screen and the paywall need a
 * complete questionnaire, however the athlete reached their URL. `blockedStep`
 * is the step holding an answer that cannot go further: 1 for someone under 16,
 * who sees nothing past it, or 3 for a target that does not make sense.
 */
export function allowedView(
  view: FlowView,
  questionnaireComplete: boolean,
  blockedStep: StepN | null = null,
): FlowView {
  const needsComplete = view.phase === "review" || view.phase === "paywall";
  const pastBlock = needsComplete || (view.phase === "assessment" && blockedStep === 1 && view.step > 1);
  if (blockedStep !== null && pastBlock) return { phase: "assessment", step: blockedStep, editing: false };
  return needsComplete && !questionnaireComplete ? { phase: "intro" } : view;
}

/** The query string for a view ("" for the intro). */
export function viewToSearch(view: FlowView): string {
  if (view.phase === "intro") return "";
  if (view.phase === "review") return "?step=check";
  if (view.phase === "paywall") return "?step=get";
  if (view.phase === "delivery") return view.orderId ? `?order=${view.orderId}` : "?view=blueprint";
  return `?step=${view.step}${view.editing ? "&edit=1" : ""}`;
}

/** The view a query string describes. Anything unrecognised is the intro. */
export function viewFromSearch(search: string | URLSearchParams): FlowView {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const step = params.get("step");
  if (step === "check") return { phase: "review" };
  if (step === "get") return { phase: "paywall" };
  // The questionnaire once had a fifth step: its links open the check screen.
  if (step === "5") return { phase: "review" };
  if (step !== null && /^[1-4]$/.test(step)) {
    return { phase: "assessment", step: Number(step) as StepN, editing: params.get("edit") === "1" };
  }
  // Stripe's return URLs (lib/server/payments/checkout.ts), which carry no step.
  if (step === null && params.get("checkout") === "cancelled") return { phase: "paywall" };
  if (step === null) {
    const order = params.get("order");
    if (order !== null) return ORDER_ID.test(order) ? { phase: "delivery", orderId: order } : { phase: "intro" };
    if (params.get("checkout") === "success" || params.get("view") === "blueprint") {
      return { phase: "delivery", orderId: null };
    }
  }
  return { phase: "intro" };
}

/** Whether the paywall is showing because a checkout was cancelled. */
export function isCheckoutCancelled(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.get("step") === null && params.get("checkout") === "cancelled";
}

/** The subset of window.history this module uses. */
export type HistoryLike = {
  readonly state: unknown;
  pushState(data: unknown, unused: string, url?: string | null): void;
  replaceState(data: unknown, unused: string, url?: string | null): void;
  back(): void;
};

const MARK = "strendexBlueprint";

function stateObject(state: unknown): Record<string, unknown> {
  return typeof state === "object" && state !== null ? (state as Record<string, unknown>) : {};
}

/**
 * The screen the current entry was pushed from, as a query string — or null
 * when this flow did not push the current entry (a direct visit, a link from
 * elsewhere on the site, or the header).
 */
export function pushedFrom(state: unknown): string | null {
  const mark = stateObject(state)[MARK];
  if (typeof mark !== "object" || mark === null) return null;
  const from = (mark as Record<string, unknown>).from;
  return typeof from === "string" ? from : null;
}

/**
 * Show `next` in a new entry, recording `current` as where it came from.
 *
 * Only this flow's own key is passed. The Next.js app router patches
 * pushState/replaceState: it copies its own keys (`__NA` and the router tree)
 * onto the new entry and updates useSearchParams — but only for calls that do
 * NOT already carry `__NA`, which it treats as its own internal writes and
 * leaves unsynced. So the router's keys must never be passed in from here.
 */
export function pushView(history: HistoryLike, pathname: string, current: FlowView, next: FlowView): void {
  history.pushState({ [MARK]: { from: viewToSearch(current) } }, "", pathname + viewToSearch(next));
}

/**
 * Go back to `target`: through history when the previous entry is known to be
 * one of this questionnaire's screens, otherwise by replacing the current
 * entry. Returns which. After "back", call settleBack once the new entry shows.
 */
export function goBackTo(history: HistoryLike, pathname: string, target: FlowView): "back" | "replace" {
  if (pushedFrom(history.state) === viewToSearch(target)) {
    history.back();
    return "back";
  }
  // The entry behind this one is unchanged, so this entry's record stays true.
  const mark = stateObject(history.state)[MARK];
  history.replaceState(mark === undefined ? {} : { [MARK]: mark }, "", pathname + viewToSearch(target));
  return "replace";
}

/**
 * Finish a goBackTo that stepped through history. The previous entry is
 * always this questionnaire's (its record proved it), but it can show a
 * different step than recorded: an earlier on-page Back may have replaced it
 * (e.g. Back from a step the athlete resumed at). If the landed screen is not
 * the one Back meant, correct this entry in place. Returns whether it did.
 */
export function settleBack(
  history: HistoryLike,
  pathname: string,
  expected: FlowView,
  landed: FlowView,
): boolean {
  if (viewToSearch(landed) === viewToSearch(expected)) return false;
  const mark = stateObject(history.state)[MARK];
  history.replaceState(mark === undefined ? {} : { [MARK]: mark }, "", pathname + viewToSearch(expected));
  return true;
}
