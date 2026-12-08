import { useCallback, useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button, Card, Text } from '../../components/ui';
import { openLocationSettings, readLocationAccess, requestLocationAccess, type LocationAccess } from '../../geofence/access';
import { requestGeofenceCycle } from '../../geofence/cycle';
import { readCoverage } from '../../geofence/store';
import { getDatabase } from '../../storage/database';
import { spacing } from '../../theme';
import { useReminders } from '../reminders/RemindersProvider';

/**
 * Shown only when the user has an active location reminder. Time-only users never see it, and location access is
 * never requested for them.
 *
 * - Access is not "Always": explains why it is needed and offers "Turn on location". Access is requested only on
 *   that tap, foreground first and then background.
 * - Access was denied and cannot be asked again: offers Settings instead of a prompt that iOS would not show.
 * - Access is granted but some reminders have no nearby place yet: says so. Those reminders are not monitored.
 *
 * The status is read on mount and whenever the app returns to the foreground. Nothing here prompts by itself.
 */
export function LocationReminderNotice() {
  const { t } = useTranslation();
  const { reminders } = useReminders();
  const [access, setAccess] = useState<LocationAccess | null>(null);
  const [uncovered, setUncovered] = useState(false);
  // Shown for any active location reminder. Snooze only delays monitoring, so access is still needed.
  const hasLocationReminder = reminders.some(
    (r) => r.triggerType === 'location' && r.status === 'active' && !r.completed,
  );

  const refresh = useCallback(() => {
    readLocationAccess()
      .then(setAccess)
      .catch(() => setAccess(null));
    getDatabase()
      .then((db) => readCoverage(db))
      .then((coverage) => setUncovered(coverage !== null && coverage.uncovered > 0))
      .catch(() => setUncovered(false));
  }, []);

  useEffect(() => {
    refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => subscription.remove();
  }, [refresh, reminders]);

  if (!hasLocationReminder || access === null) return null;

  if (access.background !== 'granted') {
    const canAsk = access.canAskAgain;
    return (
      <Card testID="location-permission-notice">
        <Text variant="heading">{t('location.permission.title')}</Text>
        <Text tone="secondary" style={styles.message}>
          {t('location.permission.message')}
        </Text>
        <View style={styles.action}>
          <Button
            label={canAsk ? t('location.permission.enable') : t('location.permission.open')}
            variant="secondary"
            onPress={() => {
              if (!canAsk) {
                void openLocationSettings();
                return;
              }
              void requestLocationAccess().then((next) => {
                setAccess(next);
                // Access may now allow monitoring: run a cycle straight away, not on the next change.
                requestGeofenceCycle();
              });
            }}
          />
        </View>
      </Card>
    );
  }

  if (!uncovered) return null;
  return (
    <Card testID="location-coverage-notice">
      <Text tone="secondary">{t('location.uncovered.message')}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  message: { marginTop: spacing.sm },
  action: { marginTop: spacing.lg },
});
