/** Minimum horizontal movement (px) before a swipe can start. */
export const SWIPE_START_DISTANCE = 12;
/** Absolute swipe distance (px) that triggers an action, capped by a share of the card width. */
export const SWIPE_THRESHOLD_PX = 96;
export const SWIPE_THRESHOLD_RATIO = 0.3;

export type SwipeOutcome = 'complete' | 'delete-request' | 'none';

/**
 * Should a horizontal pan take over from the vertical scroll? Only when the horizontal
 * movement is clearly dominant: |dx| > 12 and |dx| > 2 * |dy|.
 */
export function shouldStartHorizontalPan(dx: number, dy: number): boolean {
  const ax = Math.abs(dx);
  return ax > SWIPE_START_DISTANCE && ax > 2 * Math.abs(dy);
}

/** Distance the card must travel: 30% of its width, at most 96 px. */
export function swipeThreshold(width: number): number {
  return width > 0 ? Math.min(SWIPE_THRESHOLD_PX, width * SWIPE_THRESHOLD_RATIO) : SWIPE_THRESHOLD_PX;
}

/**
 * Right-to-left (dx < 0) completes. Left-to-right (dx > 0) only REQUESTS a delete (the
 * caller must confirm). Short or mostly vertical movement does nothing.
 */
export function swipeOutcome(dx: number, dy: number, width: number): SwipeOutcome {
  if (!shouldStartHorizontalPan(dx, dy)) return 'none';
  if (Math.abs(dx) < swipeThreshold(width)) return 'none';
  return dx < 0 ? 'complete' : 'delete-request';
}
