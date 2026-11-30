import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

import { colors, spacing } from '../../theme';
import { useRecording } from './RecordingProvider';

const BAR_COUNT = 20;
export const BAR_HEIGHT = 44;
export const BAR_WIDTH = 4;
const STEP_MS = 90;
/** Bars are flat in silence. */
export const REST_SCALE = 0;
/** Each bar's random share of the level, per update. */
export const MIN_FACTOR = 0.35;
export const MAX_FACTOR = 1;

type Props = {
  /** Distance from the bottom of the screen to the top edge of the tab bar. */
  bottom: number;
  /** Smoothed microphone level, 0 (silence) to 1. */
  level: number;
};

/** Target `scaleY` of one bar: 0 in silence, otherwise the level times a random factor. */
export function barTarget(level: number, random: number): number {
  if (level <= 0) return REST_SCALE;
  return level * (MIN_FACTOR + (MAX_FACTOR - MIN_FACTOR) * random);
}

/**
 * Pure sound-wave strip driven only by `level` (no timer, no loop). In silence (level 0) NO bar
 * is rendered at all, so nothing is drawn and nothing animates. While there is speech, each bar
 * jumps to its own random height (35% to 100% of the level), re-drawn on every level update.
 * Animation uses the native driver (transform scale). The randomness is visual only; it carries
 * no audio information.
 */
export function RecordingWave({ bottom, level }: Props) {
  const [values] = useState(() => Array.from({ length: BAR_COUNT }, () => new Animated.Value(REST_SCALE)));

  useEffect(() => {
    if (level <= 0) {
      values.forEach((value) => value.setValue(REST_SCALE)); // bars are unmounted below: no animation
      return;
    }
    const animations = values.map((value) =>
      Animated.timing(value, {
        toValue: barTarget(level, Math.random()),
        duration: STEP_MS,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    );
    animations.forEach((animation) => animation.start());
    return () => animations.forEach((animation) => animation.stop());
  }, [level, values]);

  return (
    <View
      testID="recording-wave"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.strip, { bottom }]}
    >
      {level > 0 &&
        values.map((value, index) => (
        <Animated.View
          key={index}
          testID="recording-wave-bar"
          style={[styles.bar, { transform: [{ scaleY: value }] }]}
        />
        ))}
    </View>
  );
}

/** Renders the strip only while recording, with the level the Record screen measures. */
export function ConnectedRecordingWave({ bottom }: { bottom: number }) {
  const { isRecording, level } = useRecording();
  if (!isRecording) return null;
  return <RecordingWave bottom={bottom} level={level} />;
}

const styles = StyleSheet.create({
  strip: {
    position: 'absolute',
    start: 0,
    end: 0,
    height: BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-evenly',
    paddingHorizontal: spacing.lg,
  },
  bar: {
    width: BAR_WIDTH,
    height: BAR_HEIGHT,
    borderRadius: 2,
    backgroundColor: colors.recording,
    transformOrigin: ['50%', '100%', 0],
  },
});
