import { Pressable, StyleSheet, View } from 'react-native';

import { borders, colors, motion, radius, sizes, spacing } from '../../theme';
import { LoadingIndicator } from './LoadingIndicator';
import { Text } from './Text';

export type ButtonProps = {
  label: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
  loading?: boolean;
  testID?: string;
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  testID,
}: ButtonProps) {
  const inactive = disabled || loading;
  const primary = variant === 'primary';

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={inactive ? undefined : onPress}
      style={({ pressed }) => [
        styles.base,
        primary ? styles.primary : styles.secondary,
        pressed && { opacity: motion.pressedOpacity },
        inactive && { opacity: motion.disabledOpacity },
      ]}
    >
      <View style={styles.content}>
        {loading && (
          <View style={styles.indicator}>
            <LoadingIndicator size="small" color={primary ? colors.onAccent : colors.accent} />
          </View>
        )}
        <Text variant="label" style={{ color: primary ? colors.onAccent : colors.textPrimary }}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: sizes.touchTarget,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: { backgroundColor: colors.accent },
  secondary: {
    backgroundColor: colors.surface,
    borderWidth: borders.width,
    borderColor: colors.border,
  },
  content: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  indicator: { marginEnd: spacing.sm },
});
