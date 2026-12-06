import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { Button, Card, Text } from '../../components/ui';
import { spacing } from '../../theme';

/**
 * Shown instead of device management to guests (no signed-in account). Device APIs are not called.
 * Sign-in is offered as an option, never required.
 */
export function DeviceGuestInvitation() {
  const { t } = useTranslation();
  return (
    <Card testID="devices-guest">
      <Text variant="heading" accessibilityRole="header">
        {t('devices.guest.title')}
      </Text>
      <Text tone="secondary" style={styles.message}>
        {t('devices.guest.message')}
      </Text>
      <View style={styles.actions}>
        <Button label={t('devices.guest.login')} onPress={() => router.push('/login')} />
        <View style={styles.gap} />
        <Button label={t('devices.guest.register')} variant="secondary" onPress={() => router.push('/register')} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  message: { marginTop: spacing.sm },
  actions: { marginTop: spacing.lg },
  gap: { height: spacing.sm },
});
