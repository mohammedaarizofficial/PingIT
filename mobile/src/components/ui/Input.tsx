import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { borders, colors, radius, sizes, spacing, typography } from '../../theme';
import { Text } from './Text';

export type InputProps = Omit<TextInputProps, 'style'> & {
  label: string;
  error?: string;
};

export function Input({ label, error, accessibilityLabel, editable, ...rest }: InputProps) {
  return (
    <View style={styles.container}>
      <Text variant="label" tone="secondary" style={styles.label}>
        {label}
      </Text>
      <TextInput
        placeholderTextColor={colors.textSecondary}
        selectionColor={colors.accent}
        {...rest}
        editable={editable}
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ disabled: editable === false }}
        // Reading the error as the hint announces it together with the field.
        accessibilityHint={error || rest.accessibilityHint}
        style={[styles.input, error ? styles.inputError : null]}
      />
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
  input: {
    minHeight: sizes.touchTarget,
    paddingStart: spacing.md,
    paddingEnd: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
    borderWidth: borders.width,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    fontSize: typography.body.fontSize,
  },
  inputError: { borderColor: colors.danger },
  error: { marginTop: spacing.xs },
});
