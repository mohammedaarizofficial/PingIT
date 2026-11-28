import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { colors, typography } from '../../theme';

export default function AuthLayout() {
  const { t } = useTranslation();
  return (
    <Stack
      screenOptions={{
        headerShown: true,
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.textPrimary,
        headerTitleStyle: { fontWeight: typography.heading.fontWeight },
        headerShadowVisible: false,
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      <Stack.Screen name="login" options={{ title: t('auth.login.title') }} />
      <Stack.Screen name="register" options={{ title: t('auth.register.title') }} />
    </Stack>
  );
}
