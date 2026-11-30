import {
  shouldStartHorizontalPan,
  swipeOutcome,
  swipeThreshold,
  SWIPE_THRESHOLD_PX,
} from '../src/utils/swipe';

describe('shouldStartHorizontalPan', () => {
  it('needs clearly dominant horizontal movement', () => {
    expect(shouldStartHorizontalPan(13, 0)).toBe(true);
    expect(shouldStartHorizontalPan(-13, 5)).toBe(true);
    expect(shouldStartHorizontalPan(12, 0)).toBe(false); // not beyond 12
    expect(shouldStartHorizontalPan(30, 15)).toBe(false); // not 2x the vertical movement
    expect(shouldStartHorizontalPan(30, 14)).toBe(true);
    expect(shouldStartHorizontalPan(0, 80)).toBe(false);
  });
});

describe('swipeThreshold', () => {
  it('is 30% of the width, capped at 96 px', () => {
    expect(swipeThreshold(200)).toBe(60);
    expect(swipeThreshold(320)).toBe(SWIPE_THRESHOLD_PX);
    expect(swipeThreshold(390)).toBe(SWIPE_THRESHOLD_PX);
    expect(swipeThreshold(0)).toBe(SWIPE_THRESHOLD_PX);
  });
});

describe('swipeOutcome', () => {
  it('right-to-left completes', () => {
    expect(swipeOutcome(-120, 0, 350)).toBe('complete');
    expect(swipeOutcome(-96, 10, 350)).toBe('complete');
  });

  it('left-to-right is only a delete request', () => {
    expect(swipeOutcome(120, 0, 350)).toBe('delete-request');
    expect(swipeOutcome(96, -10, 350)).toBe('delete-request');
  });

  it('does nothing for small movement', () => {
    expect(swipeOutcome(-95, 0, 350)).toBe('none');
    expect(swipeOutcome(60, 0, 350)).toBe('none');
    expect(swipeOutcome(0, 0, 350)).toBe('none');
  });

  it('does nothing for mostly vertical movement', () => {
    expect(swipeOutcome(-120, 100, 350)).toBe('none');
    expect(swipeOutcome(120, -200, 350)).toBe('none');
  });

  it('uses a smaller threshold on a narrow card', () => {
    expect(swipeOutcome(-70, 0, 200)).toBe('complete');
    expect(swipeOutcome(-50, 0, 200)).toBe('none');
  });
});
