// Shared classes for the email forms, matching the calculator's controls.

export const FOCUS_RING =
  "outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0E1014]";
export const EMAIL_INPUT =
  "w-full rounded-2xl border border-white/10 bg-black/30 px-4 py-3.5 text-base text-white placeholder:text-white/30 outline-none transition-[border-color,box-shadow] duration-150 focus:border-white/40 focus:ring-2 focus:ring-white/10";
export const BUTTON_PRIMARY = `inline-flex h-[52px] w-full items-center justify-center gap-2 rounded-[14px] bg-accent px-5 text-[16px] font-semibold text-black press hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_RING}`;
export const BUTTON_SECONDARY = `inline-flex h-[52px] items-center justify-center gap-2 rounded-[14px] border border-white/10 bg-white/[0.04] px-5 text-sm font-semibold text-white press hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_RING}`;
