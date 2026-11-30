import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  PanResponder,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { useTranslation } from 'react-i18next';

import { Icon } from '../../components/ui';
import { colors, radius, sizes, spacing } from '../../theme';
import { shouldStartHorizontalPan, swipeOutcome } from '../../utils/swipe';

type Props = {
  children: (accessibility: {
    accessibilityActions: { name: string; label: string }[];
    onAccessibilityAction: (event: AccessibilityActionEvent) => void;
  }) => ReactNode;
  /** A completed reminder cannot be completed again: no right-to-left reveal, swipe or action. */
  completed: boolean;
  /** Right-to-left swipe. */
  onComplete: () => void;
  /** Left-to-right swipe: a request only; the screen must confirm before deleting. */
  onDeleteRequest: () => void;
};

const MAX_TRAVEL = 140;

/** Reveal backgrounds follow the drag direction. Exported for tests. */
export const REVEAL_COLORS = { complete: colors.success, delete: colors.delete } as const;

/**
 * Swipe actions with core PanResponder + Animated (no gesture libraries).
 * Right-to-left = complete (green reveal, white check), left-to-right = delete request
 * (red reveal, white trash). The same actions are exposed as accessibility actions, so the
 * gestures are never the only way. Completed cards offer only the delete action.
 */
export function SwipeableReminderCard({ children, completed, onComplete, onDeleteRequest }: Props) {
  const { t } = useTranslation();
  const [translateX] = useState(() => new Animated.Value(0));
  const width = useRef(0);
  const [reveal, setReveal] = useState<'complete' | 'delete' | null>(null);

  // The responder is created once; it always reads the latest props through this ref.
  const latest = useRef({ completed, onComplete, onDeleteRequest });
  useEffect(() => {
    latest.current = { completed, onComplete, onDeleteRequest };
  });

  const springBack = () => {
    setReveal(null);
    Animated.spring(translateX, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
  };

  // The responder callbacks read `latest.current` only when a gesture event fires, never in render.
  // eslint-disable-next-line react-hooks/refs
  const [panResponder] = useState(() =>
    PanResponder.create({
      // Horizontal only when clearly dominant, so vertical scrolling keeps working.
      // A completed card does not claim a right-to-left drag at all.
      onMoveShouldSetPanResponder: (_e, g) =>
        shouldStartHorizontalPan(g.dx, g.dy) && !(latest.current.completed && g.dx < 0),
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_e, g) => {
        const min = latest.current.completed ? 0 : -MAX_TRAVEL;
        const dx = Math.max(min, Math.min(MAX_TRAVEL, g.dx));
        translateX.setValue(dx);
        setReveal(dx < 0 ? 'complete' : dx > 0 ? 'delete' : null);
      },
      onPanResponderRelease: (_e, g) => {
        const outcome = swipeOutcome(g.dx, g.dy, width.current);
        springBack();
        if (outcome === 'complete' && !latest.current.completed) latest.current.onComplete();
        else if (outcome === 'delete-request') latest.current.onDeleteRequest();
      },
      onPanResponderTerminate: springBack,
    }),
  );

  const onAccessibilityAction = (event: AccessibilityActionEvent) => {
    const name = event.nativeEvent.actionName;
    if (name === 'complete' && !completed) onComplete();
    else if (name === 'delete') onDeleteRequest();
  };

  const actions = [
    // The "complete" action is removed (not just disabled) on completed cards.
    ...(completed ? [] : [{ name: 'complete', label: t('home.swipe.complete') }]),
    { name: 'delete', label: t('home.swipe.delete') },
  ];

  return (
    <View
      style={styles.wrap}
      onLayout={(e: LayoutChangeEvent) => {
        width.current = e.nativeEvent.layout.width;
      }}
    >
      {/* Revealed behind the card while dragging; transparent at rest. */}
      <View
        testID="swipe-reveal"
        pointerEvents="none"
        style={[
          styles.reveal,
          reveal === 'complete' && styles.revealComplete,
          reveal === 'delete' && styles.revealDelete,
        ]}
      >
        {reveal === 'delete' && (
          <Icon name="trash" size={sizes.icon} color={colors.onReveal} />
        )}
        {reveal === 'complete' && (
          <View style={styles.checkSlot}>
            <Icon name="check" size={sizes.icon} color={colors.onReveal} />
          </View>
        )}
      </View>
      <Animated.View
        testID="swipe-card"
        style={{ transform: [{ translateX }] }}
        {...panResponder.panHandlers}
      >
        {children({ accessibilityActions: actions, onAccessibilityAction })}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: spacing.md },
  reveal: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingHorizontal: spacing.xl,
    borderRadius: radius.md,
  },
  revealComplete: { backgroundColor: REVEAL_COLORS.complete, justifyContent: 'flex-end' },
  revealDelete: { backgroundColor: REVEAL_COLORS.delete, justifyContent: 'flex-start' },
  checkSlot: { alignItems: 'center' },
});
