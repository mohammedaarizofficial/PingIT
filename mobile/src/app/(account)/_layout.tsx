import { router, Stack } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Icon } from '../../components/ui';
import { colors, sizes, spacing } from '../../theme';

function BackButton() {
  const { t } = useTranslation();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('auth.back')}
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/profile'))}
      style={styles.back}
    >
      <Icon name="back" size={sizes.icon} color={colors.textPrimary} />
    </Pressable>
  );
}

/** Account pages (device management). Reached from Profile, and only for a signed-in account. */
export default function AccountLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: true,
        title: '',
        headerTitle: '',
        headerLeft: () => <BackButton />,
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.textPrimary,
        headerShadowVisible: false,
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      <Stack.Screen name="devices" />
      <Stack.Screen name="device/[id]" />
    </Stack>
  );
}

const styles = StyleSheet.create({
  back: {
    minWidth: sizes.touchTarget,
    minHeight: sizes.touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    marginStart: -spacing.sm,
  },
});
