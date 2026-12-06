import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { currentDeviceMetadata } from '../../auth/deviceInfo';
import { getDeviceId } from '../../auth/deviceId';
import { useAuth } from '../../auth/AuthProvider';
import { Button, Card, LoadingIndicator, Text } from '../../components/ui';
import { formatDateTime } from '../../utils/reminderDates';
import { colors, spacing } from '../../theme';
import {
  designateReminderDevice,
  getDevice,
  revokeDevice,
  updateDeviceMetadata,
  type Device,
} from '../../services/devices';
import { ConfirmDialog } from './ConfirmDialog';
import { deviceErrorMessage } from './deviceMessages';
import { DeviceGuestInvitation } from './DeviceGuestInvitation';

type Notice = { kind: 'success' | 'error'; text: string };
type Load = 'loading' | 'loaded' | 'notFound' | 'error';

/**
 * One device of the signed-in account.
 * - The current device can refresh its own details, or log out. It has NO remove action, so it
 *   cannot be revoked by accident from the device list or from here.
 * - Other devices can be made the reminder device, or removed after a confirmation.
 * - Every action is guarded against duplicates. Any 404 shows one safe message, without saying
 *   whether the device was foreign, missing or revoked.
 */
export default function DeviceDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const deviceId = typeof id === 'string' ? id : '';
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const { status, user, authRequest, applyUser, signOut } = useAuth();

  const userId = status === 'signed-in' && user ? user.id : null;
  // The loaded device is kept with the account and device it belongs to, so a stale device from an
  // earlier account or screen is never shown.
  const [loaded, setLoaded] = useState<{ key: string; load: Load; device: Device | null; currentId: string | null }>({
    key: '',
    load: 'loading',
    device: null,
    currentId: null,
  });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const inFlight = useRef(false); // synchronous guard against duplicate actions
  const key = userId ? `${userId}:${deviceId}` : '';

  useEffect(() => {
    if (!userId || !deviceId) return;
    let cancelled = false;
    // No synchronous reset here: a record whose key does not match this account and device counts as loading.
    Promise.all([getDevice(authRequest, deviceId), getDeviceId()])
      .then(([device, currentId]) => {
        if (!cancelled) setLoaded({ key, load: 'loaded', device, currentId });
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        const notFound = (e as { status?: number }).status === 404;
        setLoaded({ key, load: notFound ? 'notFound' : 'error', device: null, currentId: null });
        if (!notFound) setNotice({ kind: 'error', text: deviceErrorMessage(t, e) });
      });
    return () => {
      cancelled = true;
    };
  }, [userId, deviceId, key, authRequest, t]);

  const current = loaded.key === key ? loaded : null;
  const device = current?.device ?? null;
  const isCurrent = !!device && device.id === current?.currentId;
  const isReminder = !!device && device.id === user?.reminder_device_id;

  /** Runs one action at a time. A 404 moves the screen to the safe not-found state. */
  const runAction = async (work: () => Promise<void>, success?: string) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice(null);
    try {
      await work();
      if (success) setNotice({ kind: 'success', text: success });
    } catch (e) {
      if ((e as { status?: number }).status === 404) {
        // The not-found card carries the one safe message, so no notice repeats it.
        setLoaded((prev) => ({ ...prev, load: 'notFound', device: null }));
        setNotice(null);
      } else {
        setNotice({ kind: 'error', text: deviceErrorMessage(t, e) });
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const refreshCurrent = () => {
    const metadata = currentDeviceMetadata();
    if (!metadata) {
      setNotice({ kind: 'error', text: t('devices.errors.validation') });
      return;
    }
    void runAction(async () => {
      const updated = await updateDeviceMetadata(authRequest, deviceId, metadata);
      setLoaded((prev) => ({ ...prev, device: updated }));
    }, t('devices.detail.refreshed'));
  };

  const makeReminder = () => {
    if (isReminder) {
      setNotice({ kind: 'success', text: t('devices.detail.alreadyReminder') });
      return;
    }
    void runAction(async () => {
      const updated = await designateReminderDevice(authRequest, deviceId);
      applyUser(updated); // the server's answer is the source of truth for the designation
    }, t('devices.detail.reminderSet'));
  };

  const removeDevice = () => {
    setConfirmRemove(false);
    void runAction(async () => {
      await revokeDevice(authRequest, deviceId);
      // The server clears the reminder designation when it revokes the reminder device.
      if (isReminder && user) applyUser({ ...user, reminder_device_id: null });
      router.replace('/devices');
    });
  };

  const logoutThis = async () => {
    await signOut();
    router.replace('/profile');
  };

  const padding = { paddingTop: spacing.xl + insets.top, paddingBottom: spacing.xl + insets.bottom };

  if (status === 'loading') {
    return (
      <View style={[styles.container, styles.centered, padding]}>
        <LoadingIndicator size="large" />
      </View>
    );
  }
  if (!userId) {
    return (
      <ScrollView style={styles.container} contentContainerStyle={[styles.content, padding]}>
        <DeviceGuestInvitation />
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, padding]}>
      {notice && (
        <Text
          tone={notice.kind === 'success' ? 'accent' : 'danger'}
          accessibilityRole={notice.kind === 'error' ? 'alert' : undefined}
          accessibilityLiveRegion="polite"
          testID={notice.kind === 'success' ? 'device-notice' : 'device-error'}
        >
          {notice.text}
        </Text>
      )}

      {(!current || current.load === 'loading') && (
        <View style={styles.centered} accessibilityLabel={t('devices.loading')} accessibilityState={{ busy: true }}>
          <LoadingIndicator />
        </View>
      )}

      {current?.load === 'notFound' && (
        <Card testID="device-not-found">
          <Text tone="secondary">{t('devices.errors.notFound')}</Text>
          <View style={styles.action}>
            <Button label={t('devices.detail.back')} variant="secondary" onPress={() => router.replace('/devices')} />
          </View>
        </Card>
      )}

      {current?.load === 'error' && (
        <Card testID="device-error-state">
          <Button label={t('devices.retry')} onPress={() => router.replace('/devices')} />
        </Card>
      )}

      {device && (
        <>
          <Card style={styles.card} testID="device-details">
            <Text variant="label" tone="secondary">
              {isCurrent ? t('devices.thisDevice') : t('devices.detail.title')}
            </Text>
            <Text variant="heading">{device.model}</Text>
            <Field label={t('devices.fields.platform')} value={t(`devices.platform.${device.platform}`)} />
            <Field label={t('devices.fields.appVersion')} value={device.appVersion} />
            <Field label={t('devices.fields.osVersion')} value={device.osVersion} />
            <Field label={t('devices.fields.model')} value={device.model} />
            <Field
              label={t('devices.fields.lastSeen')}
              value={
                device.lastSeenAt
                  ? formatDateTime(device.lastSeenAt, i18n.language)
                  : t('devices.never')
              }
            />
          </Card>

          <Card style={styles.card} testID="device-reminder">
            <Text variant="label" tone="secondary">
              {t('devices.detail.reminderHeading')}
            </Text>
            <Text testID="reminder-state">
              {isReminder ? t('devices.detail.isReminder') : t('devices.detail.isNotReminder')}
            </Text>
            {!isReminder && (
              <View style={styles.action}>
                <Button label={t('devices.detail.makeReminder')} onPress={makeReminder} loading={busy} disabled={busy} />
              </View>
            )}
          </Card>

          {isCurrent ? (
            <Card style={styles.card}>
              <Text tone="secondary">{t('devices.detail.currentNote')}</Text>
              <View style={styles.action}>
                <Button label={t('devices.detail.refresh')} onPress={refreshCurrent} loading={busy} disabled={busy} />
              </View>
              <View style={styles.action}>
                <Button label={t('devices.detail.logoutThis')} variant="secondary" onPress={() => void logoutThis()} disabled={busy} />
              </View>
            </Card>
          ) : (
            <Card style={styles.card}>
              <Text tone="secondary">{t('devices.detail.otherNote')}</Text>
              <View style={styles.action}>
                <Button
                  label={t('devices.detail.remove')}
                  variant="danger"
                  onPress={() => setConfirmRemove(true)}
                  disabled={busy}
                />
              </View>
            </Card>
          )}
        </>
      )}

      <ConfirmDialog
        visible={confirmRemove}
        title={t('devices.detail.removeTitle')}
        message={t('devices.detail.removeMessage')}
        confirmLabel={t('devices.detail.removeConfirm')}
        cancelLabel={t('devices.detail.cancel')}
        onCancel={() => setConfirmRemove(false)}
        onConfirm={removeDevice}
        busy={busy}
      />
    </ScrollView>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.field}>
      <Text variant="caption" tone="secondary">
        {label}
      </Text>
      <Text>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.xl, gap: spacing.md },
  centered: { padding: spacing.xxl, alignItems: 'center' },
  card: { gap: spacing.sm },
  field: { gap: spacing.xs, marginTop: spacing.xs },
  action: { marginTop: spacing.md },
});
