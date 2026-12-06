import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { Button, Card, Text } from '../../components/ui';
import { spacing } from '../../theme';

/**
 * Guest mode notice. Shown only in guest mode (no signed-in account). Login and registration are
 * offered, never required: nothing here blocks the screen or repeats on every visit.
 */
export function GuestCard() {
  const { t } = useTranslation();
  return (
    <Card testID="guest-card" style={styles.card}>
      <Text variant="label" tone="secondary">
        {t('home.guest.label')}
      </Text>
      <Text variant="heading" style={styles.title}>
        {t('home.guest.title')}
      </Text>
      <Text tone="secondary" style={styles.message}>
        {t('home.guest.message')}
      </Text>
      <View style={styles.actions}>
        <Button label={t('home.guest.login')} onPress={() => router.push('/login')} />
        <View style={styles.gap} />
        <Button label={t('home.guest.register')} variant="secondary" onPress={() => router.push('/register')} />
      </View>
    </Card>
  );
}

/**
 * Shown above the list whenever fixture reminders are displayed. They are example data, not the
 * user's reminders, so the notice says so in words, not only by colour.
 */
export function DemoNotice() {
  const { t } = useTranslation();
  return (
    <Card testID="demo-notice" style={styles.card}>
      <Text variant="label" tone="accent">
        {t('home.demo.badge')}
      </Text>
      <Text tone="secondary" style={styles.message}>
        {t('home.demo.notice')}
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: spacing.md },
  title: { marginTop: spacing.xs },
  message: { marginTop: spacing.sm },
  actions: { marginTop: spacing.lg },
  gap: { height: spacing.sm },
});
