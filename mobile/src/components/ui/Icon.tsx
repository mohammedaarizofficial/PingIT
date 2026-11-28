import Ionicons from '@expo/vector-icons/Ionicons';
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
  shopping: 'cart-outline',
  work: 'briefcase-outline',
  personal: 'person-outline',
  completed: 'checkmark-circle',
  pending: 'ellipse-outline',
} as const satisfies Record<string, IonName>;

export type IconName = keyof typeof ICON_GLYPHS;

export type IconProps = {
  name: IconName;
  /** Use `sizes.icon` or `sizes.iconSmall`. */
  size?: number;
  color?: ColorValue;
};

/** Decorative: hidden from accessibility. The control or text next to it carries the label. */
export function Icon({ name, size = sizes.icon, color = colors.textSecondary }: IconProps) {
  return (
    <Ionicons
      name={ICON_GLYPHS[name]}
      size={size}
      color={color as string}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={`icon-${name}`}
    />
  );
}
