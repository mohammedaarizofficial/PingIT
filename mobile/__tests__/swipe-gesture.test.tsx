import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import HomeScreen from '../src/features/home/HomeScreen';
import { REVEAL_COLORS } from '../src/features/home/SwipeableReminderCard';
import { colors } from '../src/theme';
import { Providers } from './helpers/Providers';

// Drives the real PanResponder handlers with synthetic touch histories.
type Host = { props: Record<string, (event: unknown) => unknown> };

function touch(x: number, y: number, t: number, prevX: number, prevY = 0) {
  return {
    nativeEvent: { touches: [{ pageX: x, pageY: y }] },
    touchHistory: {
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: t,
      numberActiveTouches: 1,
      touchBank: [
        {
          touchActive: true,
          startPageX: 0,
          startPageY: 0,
          startTimeStamp: 1,
          currentPageX: x,
          currentPageY: y,
          currentTimeStamp: t,
          previousPageX: prevX,
          previousPageY: prevY,
          previousTimeStamp: t - 1,
        },
      ],
    },
  };
}

const card = (title: string) => screen.getByRole('checkbox', { name: title });
const host = (title: string) => card(title).parent as unknown as Host;
const reveal = (title: string) => card(title).parent!.parent!.children[0] as never as { props: { style: unknown } };

/** Starts a drag; returns false if the card does not claim it. */
async function beginDrag(title: string, firstMove: number) {
  const h = host(title);
  // The responder system calls the capture handlers first; they initialise and update the gesture state.
  h.props.onStartShouldSetResponderCapture(touch(0, 0, 1, 0));
  const move = touch(firstMove, 0, 2, 0);
  h.props.onMoveShouldSetResponderCapture(move);
  const claims = h.props.onMoveShouldSetResponder(move);
  if (claims) {
    await act(async () => {
      h.props.onResponderGrant(touch(firstMove, 0, 2, 0));
    });
  }
  return Boolean(claims);
}

async function moveTo(title: string, x: number, prev: number, t: number) {
  await act(async () => {
    host(title).props.onResponderMove(touch(x, 0, t, prev));
  });
}

async function release(title: string, x: number, prev: number, t: number) {
  await act(async () => {
    host(title).props.onResponderRelease(touch(x, 0, t, prev));
  });
}

const revealBackground = (title: string) =>
  StyleSheet.flatten(
    screen.getAllByTestId('swipe-reveal')[
      screen.getAllByRole('checkbox').findIndex((el) => el.props.accessibilityLabel === title)
    ].props.style,
  ).backgroundColor;

describe('swipe reveal colours', () => {
  it('uses the success and delete tokens', () => {
    expect(colors.success).toBe('#2E9E5B');
    expect(colors.delete).toBe('#E53935');
    expect(REVEAL_COLORS).toEqual({ complete: colors.success, delete: colors.delete });
  });

  it('right-to-left drag reveals green with a white check, and completes past the threshold', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    expect(revealBackground('Call Amaan')).toBeUndefined(); // nothing at rest
    expect(await beginDrag('Call Amaan', -30)).toBe(true);
    await moveTo('Call Amaan', -150, -30, 3);
    expect(revealBackground('Call Amaan')).toBe(colors.success);
    expect(screen.getByTestId('icon-check', { includeHiddenElements: true })).toHaveStyle({ color: '#FFFFFF' });
    expect(screen.queryByTestId('icon-trash', { includeHiddenElements: true })).toBeNull();
    await release('Call Amaan', -150, -150, 4);
    expect(revealBackground('Call Amaan')).toBeUndefined(); // springs back
    expect(card('Call Amaan').props.accessibilityState.checked).toBe(true);
  });

  it('left-to-right drag reveals red with a white trash and only requests a delete', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    expect(await beginDrag('Call Amaan', 30)).toBe(true);
    await moveTo('Call Amaan', 150, 30, 3);
    expect(revealBackground('Call Amaan')).toBe(colors.delete);
    expect(screen.getByTestId('icon-trash', { includeHiddenElements: true })).toHaveStyle({ color: '#FFFFFF' });
    expect(screen.queryByTestId('icon-check', { includeHiddenElements: true })).toBeNull();
    await release('Call Amaan', 150, 150, 4);
    expect(screen.getByText("Are you sure you want to delete 'Call Amaan'?")).toBeTruthy();
    expect(screen.getAllByRole('checkbox')).toHaveLength(6); // not deleted
  });

  it('springs back without acting when released before the threshold', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    expect(await beginDrag('Call Amaan', -30)).toBe(true);
    await moveTo('Call Amaan', -60, -30, 3);
    expect(revealBackground('Call Amaan')).toBe(colors.success); // visible while dragging
    await release('Call Amaan', -60, -60, 4);
    expect(revealBackground('Call Amaan')).toBeUndefined();
    expect(card('Call Amaan').props.accessibilityState.checked).toBe(false);
    expect(screen.queryByText('Delete reminder')).toBeNull();
  });
});

describe('completed cards', () => {
  it('do not claim a right-to-left swipe, so there is no reveal and no completion', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    expect(await beginDrag('Water the plants', -30)).toBe(false);
    expect(revealBackground('Water the plants')).toBeUndefined();
    expect(screen.queryByTestId('icon-check', { includeHiddenElements: true })).toBeNull();
  });

  it('still accept the left-to-right delete swipe', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    expect(await beginDrag('Water the plants', 30)).toBe(true);
    await moveTo('Water the plants', 150, 30, 3);
    expect(revealBackground('Water the plants')).toBe(colors.delete);
    await release('Water the plants', 150, 150, 4);
    expect(screen.getByText("Are you sure you want to delete 'Water the plants'?")).toBeTruthy();
  });

  it('ignore a complete accessibility action', async () => {
    await render(<HomeScreen />, { wrapper: Providers });
    await fireEvent(card('Water the plants'), 'accessibilityAction', { nativeEvent: { actionName: 'complete' } });
    expect(card('Water the plants').props.accessibilityState.checked).toBe(true);
    expect(screen.getAllByText('Completed')).toHaveLength(1);
  });
});
