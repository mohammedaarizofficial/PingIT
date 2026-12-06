import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAuth } from '../../auth/AuthProvider';
import { Button, Card, LoadingIndicator, Text } from '../../components/ui';
import { colors, spacing } from '../../theme';

/** Profile switches on the auth state owned by AuthProvider. */
export default function ProfileScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { status, user, sessionExpired, storageReadFailed, retry, signOut, pendingUserId } = useAuth();
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
    }
  };

  let body;
  if (status === 'loading') {
    body = (
      <View style={styles.centered} accessibilityLabel={t('profile.loading')}>
        <LoadingIndicator />
      </View>
    );
  } else if (status === 'unreachable') {
    body = (
      <Card>
        <Text variant="heading">{t('profile.unreachable.title')}</Text>
        <Text tone="secondary" style={styles.message} accessibilityLiveRegion="polite">
          {t('profile.unreachable.message')}
        </Text>
        <View style={styles.action}>
          <Button label={t('profile.unreachable.retry')} onPress={() => void retry()} />
        </View>
      </Card>
    );
  } else if (status === 'logout-pending') {
    // The previous account is not rendered here. Retry calls signOut again (same logout, no duplicate).
    body = (
      <Card>
        <Text variant="heading">{t('auth.logoutPending.title')}</Text>
        <Text tone="secondary" style={styles.message} accessibilityLiveRegion="polite">
          {t('auth.logoutPending.message')}
        </Text>
        {pendingUserId && (
          // Same-account recovery only: the login route shows the recovery form for the pending account.
          <View style={styles.action}>
            <Button
              label={t('auth.logoutPending.signIn')}
              onPress={() => router.push('/login')}
              disabled={signingOut}
            />
          </View>
        )}
        <View style={styles.action}>
          <Button
            label={t('auth.logoutPending.retry')}
            variant="secondary"
            onPress={handleSignOut}
            loading={signingOut}
          />
        </View>
      </Card>
    );
  } else if (status === 'signed-in' && user) {
    body = (
      <Card>
        <Text variant="label" tone="secondary">
          {t('profile.account.title')}
        </Text>
        <Text variant="heading" style={styles.message}>
          {user.display_name}
        </Text>
        <Text tone="secondary">{user.email}</Text>
        <View style={styles.action}>
          <Button label={t('devices.title')} variant="secondary" onPress={() => router.push('/devices')} />
        </View>
        <View style={styles.action}>
          <Button
            label={t('profile.account.signOut')}
            variant="secondary"
            onPress={handleSignOut}
            loading={signingOut}
          />
        </View>
      </Card>
    );
  } else {
    body = (
      <Card>
        <Text variant="heading">{t('profile.signedOut.title')}</Text>
        {sessionExpired && (
          <Text tone="accent" style={styles.message} accessibilityLiveRegion="polite">
            {t('profile.signedOut.sessionEnded')}
          </Text>
        )}
        {storageReadFailed && (
          <Text tone="secondary" style={styles.message} accessibilityLiveRegion="polite">
            {t('profile.signedOut.storageFailed')}
          </Text>
        )}
        <Text tone="secondary" style={styles.message}>
          {t('profile.signedOut.message')}
        </Text>
        <View style={styles.action}>
          <Button label={t('profile.signedOut.login')} onPress={() => router.push('/login')} />
          <View style={styles.gap} />
          <Button
            label={t('profile.signedOut.register')}
            variant="secondary"
            onPress={() => router.push('/register')}
          />
        </View>
      </Card>
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        { paddingTop: spacing.xl + insets.top, paddingBottom: spacing.xl + insets.bottom },
      ]}
    >
      {body}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.xl },
  centered: { padding: spacing.xxl, alignItems: 'center' },
  message: { marginTop: spacing.sm },
  action: { marginTop: spacing.lg },
  gap: { height: spacing.md },
});
