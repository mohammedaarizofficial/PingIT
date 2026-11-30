import { Tabs } from 'expo-router';
import { useRef } from 'react';
import {
  Pressable,
  StyleSheet,
  Text as RNText,
  View,
  type AccessibilityActionEvent,
  type ColorValue,
  type GestureResponderEvent,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '../../components/ui';
import { useRecording, type DragAction } from '../../features/record/RecordingProvider';
import { ConnectedRecordingWave } from '../../features/record/RecordingWave';
import { borders, colors, motion, sizes, spacing, typography } from '../../theme';

/**
 * While the bar mic is held, Home becomes a keyboard (type instead, on the left) and Profile a
 * tick (finish, on the right). The one the drag is heading for is highlighted. They return to
 * the normal icons as soon as the hold ends.
 */
function HomeTabIcon({ color }: { color: ColorValue }) {
  const { holding, dragAction } = useRecording();
  if (!holding) return <Icon name="home" size={sizes.icon} color={color} />;
  return <Icon name="keyboard" size={sizes.icon} color={dragAction === 'keyboard' ? colors.accent : colors.textPrimary} />;
}

function ProfileTabIcon({ color }: { color: ColorValue }) {
  const { holding, dragAction } = useRecording();
  if (!holding) return <Icon name="profile" size={sizes.icon} color={color} />;
  return <Icon name="check" size={sizes.icon} color={dragAction === 'finish' ? colors.accent : colors.textPrimary} />;
}

/** Label under the Home tab: "Home" normally, "Keyboard" while the bar mic is held. */
function HomeTabLabel({ color }: { color: ColorValue }) {
  const { t } = useTranslation();
  const { holding } = useRecording();
  return <RNText style={[styles.tabLabel, { color }]}>{holding ? t('tabs.keyboard') : t('tabs.home')}</RNText>;
}

/** Label under the Profile tab: "Profile" normally, "Confirm" while the bar mic is held. */
function ProfileTabLabel({ color }: { color: ColorValue }) {
  const { t } = useTranslation();
  const { holding } = useRecording();
  return <RNText style={[styles.tabLabel, { color }]}>{holding ? t('tabs.confirm') : t('tabs.profile')}</RNText>;
}

/** Horizontal drag (px) past which a hold means finish (right) or type instead (left). */
export const DRAG_THRESHOLD_PX = 80;

export function dragActionFor(dx: number): DragAction {
  if (dx > DRAG_THRESHOLD_PX) return 'finish';
  if (dx < -DRAG_THRESHOLD_PX) return 'keyboard';
  return null;
}

type RecordButtonProps = {
  onPress?: (event: GestureResponderEvent) => void;
  /** React Navigation reports the focused state through this prop. */
  'aria-selected'?: boolean;
};

/** Hold time before a press on the bar button starts a recording. */
const LONG_PRESS_MS = 250;

/**
 * Raised, plain red circle for the Record tab. A short tap opens the Record screen. Holding it
 * (about 250 ms) opens the Record screen AND asks it to start recording. While held, dragging
 * right (finish) or left (type instead) past 80 px chooses what the release does; releasing
 * without a drag stops and interprets as usual. The Record screen owns the recording; this
 * button only sends requests.
 */
function RecordTabButton({ onPress, 'aria-selected': ariaSelected }: RecordButtonProps) {
  const { t } = useTranslation();
  const { requestRecording, setHolding, setDragAction } = useRecording();
  const selected = ariaSelected ?? false;
  const held = useRef(false);
  const startX = useRef(0);
  const action = useRef<DragAction>(null);

  const endHold = () => {
    if (!held.current) return;
    held.current = false;
    const chosen = action.current;
    action.current = null;
    setHolding(false);
    setDragAction(null);
    // Release stops (and interprets), unless the user dragged left to type instead.
    requestRecording(chosen === 'keyboard' ? 'keyboard' : 'stop');
  };

  const onAccessibilityAction = (event: AccessibilityActionEvent) => {
    const name = event.nativeEvent.actionName;
    if (name === 'finish') requestRecording('stop');
    else if (name === 'keyboard') {
      onPress?.({} as GestureResponderEvent);
      requestRecording('keyboard');
    }
  };

  return (
    <View style={styles.recordSlot}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('tabs.record')}
        accessibilityHint={t('tabs.recordHint')}
        accessibilityState={{ selected }}
        accessibilityActions={[
          { name: 'finish', label: t('tabs.finishRecording') },
          { name: 'keyboard', label: t('tabs.typeInstead') },
        ]}
        onAccessibilityAction={onAccessibilityAction}
        delayLongPress={LONG_PRESS_MS}
        // Keeps the press alive while the finger drags sideways (a plain number applies to every side).
        pressRetentionOffset={400}
        onPress={onPress}
        onLongPress={(event) => {
          held.current = true;
          action.current = null;
          setHolding(true);
          onPress?.(event); // works from any tab: go to the Record screen...
          requestRecording('start'); // ...and start recording there
        }}
        onPressOut={endHold}
        onTouchStart={(event) => {
          startX.current = event.nativeEvent.pageX;
        }}
        onTouchMove={(event) => {
          if (!held.current) return; // swipes only count while held, never on a short tap
          const next = dragActionFor(event.nativeEvent.pageX - startX.current);
          if (next !== action.current) {
            action.current = next;
            setDragAction(next);
          }
        }}
        style={({ pressed }) => [styles.recordButton, pressed && styles.recordPressed]}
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
    <View style={styles.root}>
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
      {/* No page title on Home and Profile: the tab label already names the screen. */}
      <Tabs.Screen
        name="index"
        options={{
          title: t('tabs.home'),
          headerShown: false,
          tabBarIcon: ({ color }) => <HomeTabIcon color={color} />,
          tabBarLabel: ({ color }) => <HomeTabLabel color={color} />,
          tabBarAccessibilityLabel: t('tabs.home'),
        }}
      />
      <Tabs.Screen
        name="record"
        options={{
          title: t('tabs.record'),
          tabBarButton: (props) => <RecordTabButton {...props} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: t('tabs.profile'),
          headerShown: false,
          tabBarIcon: ({ color }) => <ProfileTabIcon color={color} />,
          tabBarLabel: ({ color }) => <ProfileTabLabel color={color} />,
          tabBarAccessibilityLabel: t('tabs.profile'),
        }}
      />
      {/* Routes that stay reachable but are not in the bar. */}
      <Tabs.Screen name="reminders" options={{ href: null, title: t('tabs.reminders') }} />
      <Tabs.Screen name="household" options={{ href: null, title: t('tabs.household') }} />
    </Tabs>
    {/* Sits on the bar's top edge while recording; never blocks taps. */}
    <ConnectedRecordingWave bottom={sizes.tabBar + insets.bottom} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  tabLabel: { fontSize: 11, fontWeight: '500' },
  recordSlot: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  recordButton: {
    width: sizes.fab,
    height: sizes.fab,
    borderRadius: sizes.fab / 2,
    backgroundColor: colors.recording,
    alignItems: 'center',
    justifyContent: 'center',
    // Protrudes above the bar. Plain red circle: no border in any state.
    top: -spacing.lg,
  },
  recordPressed: { opacity: motion.pressedOpacity },
});
