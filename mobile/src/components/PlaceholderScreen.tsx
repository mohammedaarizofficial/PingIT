import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { colors, spacing } from '../theme';
import { Card, Text } from './ui';

type Props = { title: string; message: string; children?: ReactNode };

/** Shared body for screens that are not built yet. */
export function PlaceholderScreen({ title, message, children }: Props) {
  return (
    <View style={styles.container}>
      <Card>
        <Text variant="heading">{title}</Text>
        <Text tone="secondary" style={styles.message}>
          {message}
        </Text>
      </Card>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.xl, gap: spacing.lg },
  message: { marginTop: spacing.sm },
});
