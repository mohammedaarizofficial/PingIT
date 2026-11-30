import { Pressable, StyleSheet, View } from 'react-native';

import { borders, colors, motion, radius, sizes, spacing } from '../../theme';
import { Icon, type IconName } from './Icon';
import { LoadingIndicator } from './LoadingIndicator';
import { Text } from './Text';

export type ButtonProps = {
  label: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary' | 'recording' | 'danger';
  disabled?: boolean;
  loading?: boolean;
  /** Optional leading icon (hidden from accessibility; the label names the button). */
  icon?: IconName;
  testID?: string;
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  icon,
  testID,
}: ButtonProps) {
  const inactive = disabled || loading;
  const primary = variant === 'primary';
  const recording = variant === 'recording';
  const filled = primary || recording;
  const danger = variant === 'danger';
  const labelColor = recording
    ? colors.onRecording
    : primary
      ? colors.onAccent
      : danger
        ? colors.danger
        : colors.textPrimary;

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
        primary ? styles.primary : recording ? styles.recording : danger ? styles.danger : styles.secondary,
        pressed && { opacity: motion.pressedOpacity },
        inactive && { opacity: motion.disabledOpacity },
      ]}
    >
      <View style={styles.content}>
        {loading && (
          <View style={styles.indicator}>
            <LoadingIndicator size="small" color={filled ? labelColor : colors.accent} />
          </View>
        )}
        {icon && !loading && (
          <View style={styles.indicator}>
            <Icon name={icon} size={sizes.icon} color={labelColor} />
          </View>
        )}
        <Text variant="label" style={{ color: labelColor }}>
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
  recording: { backgroundColor: colors.recording },
  danger: {
    backgroundColor: colors.surface,
    borderWidth: borders.width,
    borderColor: colors.danger,
  },
  secondary: {
    backgroundColor: colors.surface,
    borderWidth: borders.width,
    borderColor: colors.border,
  },
  content: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  indicator: { marginEnd: spacing.sm },
});
