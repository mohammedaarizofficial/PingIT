import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAuth } from '../../auth/AuthProvider';
import { getDeviceId } from '../../auth/deviceId';
import { Button, Card, LoadingIndicator, Text } from '../../components/ui';
import { colors, spacing } from '../../theme';
import { listDevices, type Device } from '../../services/devices';
import { deviceErrorMessage } from './deviceMessages';
import { DeviceGuestInvitation } from './DeviceGuestInvitation';

/**
 * The signed-in account's active devices. The list is the server's answer, and the current device
 * is matched by the persistent device id. The reminder device comes from the signed-in user.
 *
 * The list is kept together with the user id it was loaded for. A list that does not belong to the
 * current account is never shown, so switching accounts or logging out cannot display another
 * account's devices. Nothing is persisted.
 */
type ListState = { userId: string; load: 'loading' | 'loaded' | 'error'; devices: Device[]; currentId: string | null; error?: string };

export default function DevicesScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { status, user, authRequest, retry } = useAuth();
  const [view, setView] = useState<ListState | null>(null);
  const [attempt, setAttempt] = useState(0);
  const userId = status === 'signed-in' && user ? user.id : null;

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    // No synchronous reset here: a list that does not match this account counts as loading.
    Promise.all([listDevices(authRequest), getDeviceId()])
      .then(([devices, currentId]) => {
        if (!cancelled) setView({ userId, load: 'loaded', devices, currentId });
      })
      .catch((e: unknown) => {
        if (!cancelled) setView({ userId, load: 'error', devices: [], currentId: null, error: deviceErrorMessage(t, e) });
      });
    return () => {
      cancelled = true;
    };
  }, [userId, authRequest, attempt, t]);

  const padding = { paddingTop: spacing.xl + insets.top, paddingBottom: spacing.xl + insets.bottom };

  if (status === 'loading') {
    return (
      <View style={[styles.container, styles.centered, padding]}>
        <LoadingIndicator size="large" />
      </View>
    );
  }
  if (!userId) {
    if (status === 'unreachable') {
      return (
        <ScrollView style={styles.container} contentContainerStyle={[styles.content, padding]}>
          <Card>
            <Text tone="danger">{t('devices.loadError')}</Text>
            <View style={styles.action}>
              <Button label={t('devices.retry')} onPress={() => void retry()} />
            </View>
          </Card>
        </ScrollView>
      );
    }
    return (
      <ScrollView style={styles.container} contentContainerStyle={[styles.content, padding]}>
        <DeviceGuestInvitation />
      </ScrollView>
    );
  }

  // A list that belongs to another account (or to none yet) is treated as loading.
  const current = view && view.userId === userId ? view : null;

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, padding]}>
      <Text tone="secondary" accessibilityRole="text">
        {t('devices.intro')}
      </Text>

      {(!current || current.load === 'loading') && (
        <View style={styles.centered} accessibilityLabel={t('devices.loading')} accessibilityState={{ busy: true }}>
          <LoadingIndicator />
        </View>
      )}

      {current?.load === 'error' && (
        <Card testID="devices-error">
          <Text tone="danger" accessibilityRole="alert">
            {current.error ?? t('devices.loadError')}
          </Text>
          <View style={styles.action}>
            <Button label={t('devices.retry')} onPress={() => {
              setView(null);
              setAttempt((n) => n + 1);
            }} />
          </View>
        </Card>
      )}

      {current?.load === 'loaded' && current.devices.length === 0 && (
        <Card testID="devices-empty">
          <Text tone="secondary">{t('devices.empty')}</Text>
        </Card>
      )}

      {current?.load === 'loaded' &&
        current.devices.map((device) => {
          const isCurrent = device.id === current.currentId;
          const isReminder = device.id === user?.reminder_device_id;
          return (
            <Pressable
              key={device.id}
              accessibilityRole="button"
              accessibilityLabel={`${device.model}, ${t(`devices.platform.${device.platform}`)}${isCurrent ? `, ${t('devices.thisDevice')}` : ''}${isReminder ? `, ${t('devices.reminderDevice')}` : ''}`}
              onPress={() => router.push(`/device/${encodeURIComponent(device.id)}`)}
              style={({ pressed }) => [pressed && styles.pressed]}
              testID="device-row"
            >
              <Card style={styles.row}>
                <View style={styles.badges}>
                  {isCurrent && (
                    <Text variant="caption" tone="accent" testID="badge-current">
                      {t('devices.thisDevice')}
                    </Text>
                  )}
                  {isReminder && (
                    <Text variant="caption" tone="accent" testID="badge-reminder">
                      {t('devices.reminderDevice')}
                    </Text>
                  )}
                </View>
                <Text variant="heading">{device.model}</Text>
                <Text tone="secondary">{t(`devices.platform.${device.platform}`)}</Text>
                <Text tone="secondary" variant="caption">
                  {`${t('devices.fields.appVersion')}: ${device.appVersion} · ${t('devices.fields.osVersion')}: ${device.osVersion}`}
                </Text>
              </Card>
            </Pressable>
          );
        })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.xl, gap: spacing.md },
  centered: { padding: spacing.xxl, alignItems: 'center' },
  row: { gap: spacing.xs },
  badges: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  action: { marginTop: spacing.md },
  pressed: { opacity: 0.8 },
});
