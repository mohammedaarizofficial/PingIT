import type { ReactNode } from 'react';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { borders, colors, radius, sizes, spacing, typography } from '../../theme';
import { Text } from './Text';

export type InputProps = Omit<TextInputProps, 'style'> & {
  label: string;
  error?: string;
  /** Rendered inside the field, on its end edge, within the border (for example a show/hide control). */
  endAdornment?: ReactNode;
};

export function Input({ label, error, accessibilityLabel, editable, endAdornment, ...rest }: InputProps) {
  return (
    <View style={styles.container}>
      <Text variant="label" tone="secondary" style={styles.label}>
        {label}
      </Text>
      <View style={[styles.field, error ? styles.fieldError : null]} testID="input-row">
        <TextInput
          placeholderTextColor={colors.textSecondary}
          selectionColor={colors.accent}
          {...rest}
          editable={editable}
          accessibilityLabel={accessibilityLabel ?? label}
          accessibilityState={{ disabled: editable === false }}
          // Reading the error as the hint announces it together with the field.
          accessibilityHint={error || rest.accessibilityHint}
          style={styles.input}
        />
        {endAdornment}
      </View>
      {error ? (
        <Text variant="caption" tone="danger" accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignSelf: 'stretch' },
  label: { marginBottom: spacing.xs },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: sizes.touchTarget,
    borderRadius: radius.sm,
    borderWidth: borders.width,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  fieldError: { borderColor: colors.danger },
  input: {
    flex: 1,
    minHeight: sizes.touchTarget,
    paddingStart: spacing.md,
    paddingEnd: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.textPrimary,
    fontSize: typography.body.fontSize,
  },
  error: { marginTop: spacing.xs },
});
