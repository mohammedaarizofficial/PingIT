import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { ApiError, getHealth } from '../services/api';

type State =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'success'; service: string }
  | { phase: 'error'; message: string };

export default function HomeScreen() {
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
      const message =
        e instanceof ApiError ? e.message : 'Something went wrong while contacting the backend.';
      setState({ phase: 'error', message });
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>PingIT</Text>

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: loading }}
        disabled={loading}
        onPress={testConnection}
        style={[styles.button, loading && styles.buttonDisabled]}
      >
        <Text style={styles.buttonText}>Test backend connection</Text>
      </Pressable>

      {loading && <ActivityIndicator testID="loading-indicator" style={styles.status} />}
      {state.phase === 'success' && (
        <View style={styles.status}>
          <Text style={styles.success}>Backend connected</Text>
          <Text>{state.service}</Text>
        </View>
      )}
      {state.phase === 'error' && <Text style={[styles.status, styles.error]}>{state.message}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  title: { fontSize: 32, fontWeight: '700', marginBottom: 24 },
  button: {
    backgroundColor: '#2563eb',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 8,
  },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: '#fff', fontWeight: '600' },
  status: { marginTop: 24, alignItems: 'center' },
  success: { color: '#15803d', fontWeight: '600' },
  error: { color: '#b91c1c', textAlign: 'center' },
});
