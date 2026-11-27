import { Text as RNText, type ColorValue } from 'react-native';

import { colors, sizes } from '../../theme';

/**
 * Minimal fallback icon set. `@expo/vector-icons` is not installed with SDK 58
 * and no icon dependency has been approved, so these are Unicode glyphs.
 * Replace the implementation (keep this API) when an icon library is adopted.
 */
const glyphs = {
  home: '⌂',
  reminders: '◷',
  household: '⚇',
  profile: '☺',
} as const;

export type IconName = keyof typeof glyphs;

export type IconProps = {
  name: IconName;
  size?: number;
  color?: ColorValue;
};

export function Icon({ name, size = sizes.icon, color = colors.textSecondary }: IconProps) {
  return (
    <RNText
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ color, fontSize: size, lineHeight: size + 2 }}
    >
      {glyphs[name]}
    </RNText>
  );
}
