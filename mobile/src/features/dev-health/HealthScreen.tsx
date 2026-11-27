import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button, Text } from '../../components/ui';
import { ApiError, getHealth } from '../../services/api';
import { colors, spacing } from '../../theme';

type State =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'success'; service: string }
  | { phase: 'error'; message: string };

/** Module 0 diagnostic: calls GET /api/health. Mounted only in development. */
export default function HealthScreen() {
  const { t } = useTranslation();
  const [state, setState] = useState<State>({ phase: 'idle' });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const loading = state.phase === 'loading';

  async function testConnection() {
    if (loading) return;
    setState({ phase: 'loading' });
    try {
      const health = await getHealth();
      if (!mounted.current) return;
      setState({ phase: 'success', service: health.service });
    } catch (e) {
      if (!mounted.current) return;
      const message = e instanceof ApiError ? e.message : t('devHealth.genericError');
      setState({ phase: 'error', message });
    }
  }

  return (
    <View style={styles.container}>
      <Text variant="title" style={styles.title}>
        {t('app.name')}
      </Text>

      <Button label={t('devHealth.testConnection')} onPress={testConnection} loading={loading} />

      {state.phase === 'success' && (
        <View style={styles.status}>
          <Text variant="label" tone="accent">
            {t('devHealth.connected')}
          </Text>
          <Text>{state.service}</Text>
        </View>
      )}
      {state.phase === 'error' && (
        <Text tone="danger" style={[styles.status, styles.error]}>
          {state.message}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  title: { marginBottom: spacing.xl },
  status: { marginTop: spacing.xl, alignItems: 'center' },
  error: { textAlign: 'center' },
});
