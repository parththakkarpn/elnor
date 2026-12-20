/** Critically damped, non-bouncy monochrome UI motion tokens for Elnor. */

export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

export const FAST = 0.14;
export const NORMAL = 0.18;
export const PANEL = 0.20;

export const MODAL_OVERLAY_TRANSITION = {
  duration: FAST,
  ease: EASE_OUT,
} as const;

export const MODAL_CARD_TRANSITION = {
  duration: NORMAL,
  ease: EASE_OUT,
} as const;

export const VIEW_CROSSFADE_TRANSITION = {
  duration: FAST,
  ease: EASE_OUT,
} as const;
