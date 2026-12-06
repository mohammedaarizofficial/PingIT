import { useCallback, useEffect, useState } from 'react';
import { AppState, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Card, Text } from '../../src/components/ui';
import { colors, spacing } from '../../src/theme';
import { clearEvents, getEvents, subscribeToEvents, type SpikeEvent } from './eventLog';
import { REGION_COUNT } from './geo';
import {
  distancesToActiveRegions,
  isMonitoring,
  permissionSummary,
  requestSpikePermissions,
  startSpike,
  stopSpike,
  type PermissionSummary,
} from './spike';

/**
 * Throwaway feasibility screen for the geofencing spike. Reached only when the spike is enabled
 * (see src/app/dev/geofence-spike.tsx). It shows identifiers and distances, never coordinates.
 */
export default function SpikeScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [permissions, setPermissions] = useState<PermissionSummary | null>(null);
  const [monitoring, setMonitoring] = useState(false);
  const [regions, setRegions] = useState<string[]>([]);
  const [distances, setDistances] = useState<{ identifier: string; metres: number }[]>([]);
  const [events, setEvents] = useState<readonly SpikeEvent[]>(getEvents());
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setPermissions(await permissionSummary());
    setMonitoring(await isMonitoring());
  }, []);

  useEffect(() => {
    void refresh();
    // Permissions can change in Settings while the app is in the background, so re-read on return.
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    const unsubscribe = subscribeToEvents(() => setEvents([...getEvents()]));
    return () => {
      appState.remove();
      unsubscribe();
    };
  }, [refresh]);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[styles.content, { paddingTop: spacing.xl + insets.top, paddingBottom: spacing.xl + insets.bottom }]}
    >
      <Card>
        <Text variant="heading">{t('spike.geofence.title')}</Text>
        <Text tone="secondary">{t('spike.geofence.warning')}</Text>
      </Card>

      <Card>
        <Text variant="label" tone="secondary">{t('spike.geofence.permissions')}</Text>
        <Text testID="spike-foreground">
          {t('spike.geofence.foreground', { status: permissions?.foreground ?? '…' })}
        </Text>
        <Text testID="spike-background">
          {t('spike.geofence.background', { status: permissions?.background ?? '…' })}
        </Text>
        <Text testID="spike-notifications">
          {t('spike.geofence.notifications', { status: permissions?.notifications ?? '…' })}
        </Text>
        <View style={styles.action}>
          <Button label={t('spike.geofence.requestPermissions')} disabled={busy} onPress={() => run(requestSpikePermissions)} />
        </View>
      </Card>

      <Card>
        <Text variant="label" tone="secondary">{t('spike.geofence.monitoring')}</Text>
        <Text testID="spike-monitoring">
          {monitoring ? t('spike.geofence.monitoringOn', { count: regions.length || REGION_COUNT }) : t('spike.geofence.monitoringOff')}
        </Text>
        <View style={styles.action}>
          <Button
            label={t('spike.geofence.start')}
            disabled={busy}
            onPress={() => run(async () => setRegions(await startSpike()))}
          />
          <View style={styles.gap} />
          <Button label={t('spike.geofence.stop')} variant="secondary" disabled={busy} onPress={() => run(async () => {
            await stopSpike();
            setRegions([]);
            setDistances([]);
          })} />
        </View>
        {regions.length > 0 && (
          <Text tone="secondary" style={styles.message}>
            {t('spike.geofence.regions', { ids: regions.join(', ') })}
          </Text>
        )}
      </Card>

      <Card>
        <Text variant="label" tone="secondary">{t('spike.geofence.distances')}</Text>
        {distances.map((d) => (
          <Text key={d.identifier}>{t('spike.geofence.distanceRow', { id: d.identifier, metres: d.metres })}</Text>
        ))}
        <View style={styles.action}>
          <Button
            label={t('spike.geofence.checkDistances')}
            variant="secondary"
            disabled={busy}
            onPress={() => run(async () => setDistances(await distancesToActiveRegions()))}
          />
        </View>
      </Card>

      <Card>
        <Text variant="label" tone="secondary">{t('spike.geofence.events')}</Text>
        {events.length === 0 && <Text tone="secondary">{t('spike.geofence.noEvents')}</Text>}
        {events.map((event) => (
          <Text key={`${event.at}-${event.kind}-${'regionId' in event ? event.regionId : event.message}`} testID="spike-event">
            {describeEvent(event)}
          </Text>
        ))}
        <View style={styles.action}>
          <Button label={t('spike.geofence.clearEvents')} variant="secondary" onPress={() => clearEvents()} />
        </View>
      </Card>
    </ScrollView>
  );
}

/** Diagnostic lines are plain text by design: this screen is a throwaway spike. */
function describeEvent(event: SpikeEvent): string {
  const time = new Date(event.at).toLocaleTimeString();
  if ('regionId' in event) return `${time}  ${event.kind}  ${event.regionId}`;
  return `${time}  ${event.kind}  ${event.message}`;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.xl, gap: spacing.md },
  action: { marginTop: spacing.md },
  gap: { height: spacing.sm },
  message: { marginTop: spacing.sm },
});
