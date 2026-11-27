import { StyleSheet, View, type ViewProps } from 'react-native';

import { borders, colors, radius, shadows, spacing } from '../../theme';

export function Card({ style, ...rest }: ViewProps) {
  return <View {...rest} style={[styles.card, style]} />;
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderWidth: borders.width,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.lg,
    ...shadows.subtle,
  },
});
