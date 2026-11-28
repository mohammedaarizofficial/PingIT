import { Tabs } from 'expo-router';
import { Pressable, StyleSheet, View, type ColorValue, type GestureResponderEvent } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from '../../components/ui';
import { borders, colors, motion, sizes, spacing, typography } from '../../theme';

function tabIcon(name: IconName) {
  function TabIcon({ color }: { color: ColorValue }) {
    return <Icon name={name} size={sizes.icon} color={color} />;
  }
  return TabIcon;
}

type RecordButtonProps = {
  onPress?: (event: GestureResponderEvent) => void;
  /** React Navigation reports the focused state through this prop. */
  'aria-selected'?: boolean;
};

/** Raised, circular centre button for the Record tab. */
function RecordTabButton({ onPress, 'aria-selected': ariaSelected }: RecordButtonProps) {
  const { t } = useTranslation();
  const selected = ariaSelected ?? false;
  return (
    <View style={styles.recordSlot}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('tabs.record')}
        accessibilityState={{ selected }}
        onPress={onPress}
        style={({ pressed }) => [
          styles.recordButton,
          selected && styles.recordSelected,
          pressed && styles.recordPressed,
        ]}
      >
        <Icon name="record" size={sizes.icon} color={colors.onRecording} />
      </Pressable>
    </View>
  );
}

export default function TabsLayout() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenOptions={{
        sceneStyle: { backgroundColor: colors.background },
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.textPrimary,
        headerTitleStyle: { fontWeight: typography.heading.fontWeight },
        headerShadowVisible: false,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          borderTopWidth: borders.width,
          height: sizes.tabBar + insets.bottom,
          paddingBottom: insets.bottom,
        },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textSecondary,
      }}
    >
      <Tabs.Screen name="index" options={{ title: t('tabs.home'), tabBarIcon: tabIcon('home') }} />
      <Tabs.Screen
        name="record"
        options={{
          title: t('tabs.record'),
          tabBarButton: (props) => <RecordTabButton {...props} />,
        }}
      />
      <Tabs.Screen name="profile" options={{ title: t('tabs.profile'), tabBarIcon: tabIcon('profile') }} />
      {/* Routes that stay reachable but are not in the bar. */}
      <Tabs.Screen name="reminders" options={{ href: null, title: t('tabs.reminders') }} />
      <Tabs.Screen name="household" options={{ href: null, title: t('tabs.household') }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  recordSlot: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  recordButton: {
    width: sizes.fab,
    height: sizes.fab,
    borderRadius: sizes.fab / 2,
    backgroundColor: colors.recording,
    alignItems: 'center',
    justifyContent: 'center',
    // Protrudes above the bar.
    top: -spacing.lg,
    borderWidth: sizes.ring,
    borderColor: colors.recording,
  },
  // Static ring (no animation) while the Record tab is the active screen.
  recordSelected: { borderColor: colors.onRecording },
  recordPressed: { opacity: motion.pressedOpacity },
});
