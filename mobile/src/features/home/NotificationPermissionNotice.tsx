import { useCallback, useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button, Card, Text } from '../../components/ui';
import { getNotificationPermission, openNotificationSettings, type NotificationPermission } from '../../notifications';
import { spacing } from '../../theme';

/**
 * The current system permission. It is read on mount and whenever the app returns to the foreground,
 * so enabling notifications in Settings is noticed without a restart. It never prompts.
 */
function useNotificationPermission(): NotificationPermission | null {
  const [permission, setPermission] = useState<NotificationPermission | null>(null);
  const refresh = useCallback(() => {
    getNotificationPermission()
      .then(setPermission)
      .catch(() => setPermission(null));
  }, []);

  useEffect(() => {
    refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  return permission;
}

/**
 * Shown only after the user has denied notifications. It explains the consequence and offers the
 * system Settings screen. The app never requests permission again after a denial, because iOS does
 * not show the prompt again.
 */
export function NotificationPermissionNotice() {
  const { t } = useTranslation();
  const permission = useNotificationPermission();
  if (permission !== 'denied') return null;
  return (
    <Card testID="notification-permission-notice">
      <Text variant="heading">{t('notifications.permission.title')}</Text>
      <Text tone="secondary" style={styles.message}>
        {t('notifications.permission.message')}
      </Text>
      <View style={styles.action}>
        <Button
          label={t('notifications.permission.open')}
          variant="secondary"
          onPress={() => void openNotificationSettings()}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  message: { marginTop: spacing.sm },
  action: { marginTop: spacing.lg },
});
