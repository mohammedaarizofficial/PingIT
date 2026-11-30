import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type { ComponentProps } from 'react';
import type { ColorValue } from 'react-native';

import { colors, sizes } from '../../theme';

type IonName = ComponentProps<typeof Ionicons>['name'];

/**
 * The only place that knows which glyph each app icon uses. Outline Ionicons throughout
 * for a consistent stroke weight. Add a name here only when the app uses it.
 */
export const ICON_GLYPHS = {
  home: 'home-outline',
  record: 'mic-outline',
  profile: 'person-circle-outline',
  eye: 'eye-outline',
  eyeOff: 'eye-off-outline',
  stop: 'stop-circle-outline',
  calendar: 'calendar-outline',
  clock: 'time-outline',
  completed: 'checkmark-circle',
  pending: 'ellipse-outline',
  search: 'search-outline',
  clear: 'close-circle',
  check: 'checkmark',
  trash: 'trash-outline',
  back: 'chevron-back',
} as const satisfies Record<string, IonName>;

/**
 * Ionicons has no keyboard glyph (only `keypad-outline`, a number pad). The same
 * `@expo/vector-icons` package provides an outline keyboard in MaterialCommunityIcons.
 */
export const MATERIAL_ICON_GLYPHS = {
  keyboard: 'keyboard-outline',
} as const satisfies Record<string, ComponentProps<typeof MaterialCommunityIcons>['name']>;

export type IconName = keyof typeof ICON_GLYPHS | keyof typeof MATERIAL_ICON_GLYPHS;

export type IconProps = {
  name: IconName;
  /** Use `sizes.icon` or `sizes.iconSmall`. */
  size?: number;
  color?: ColorValue;
};

/** Decorative: hidden from accessibility. The control or text next to it carries the label. */
export function Icon({ name, size = sizes.icon, color = colors.textSecondary }: IconProps) {
  const common = {
    size,
    color: color as string,
    accessible: false,
    accessibilityElementsHidden: true,
    importantForAccessibility: 'no-hide-descendants' as const,
    testID: `icon-${name}`,
  };
  if (name in MATERIAL_ICON_GLYPHS) {
    return <MaterialCommunityIcons name={MATERIAL_ICON_GLYPHS[name as keyof typeof MATERIAL_ICON_GLYPHS]} {...common} />;
  }
  return <Ionicons name={ICON_GLYPHS[name as keyof typeof ICON_GLYPHS]} {...common} />;
}
