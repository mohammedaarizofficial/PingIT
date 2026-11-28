import { Pressable, StyleSheet, View, type TextInputProps } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Icon, Input } from '../../components/ui';
import { colors, sizes, spacing } from '../../theme';

type Props = Pick<TextInputProps, 'value' | 'onChangeText' | 'autoComplete' | 'textContentType' | 'returnKeyType'> & {
  label: string;
  error?: string;
  visible: boolean;
  onToggleVisible: () => void;
  /** Hides the Show/Hide control (used on the second password field). */
  hideToggle?: boolean;
  testID?: string;
};

/**
 * Password input with a show/hide control (eye icons). The accessibility labels say
 * "Show password" / "Hide password".
 */
export function PasswordField({ visible, onToggleVisible, hideToggle, ...input }: Props) {
  const { t } = useTranslation();
  return (
    <View>
      <Input {...input} secureTextEntry={!visible} autoCapitalize="none" autoCorrect={false} />
      {!hideToggle && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={visible ? t('auth.hidePasswordLabel') : t('auth.showPasswordLabel')}
          onPress={onToggleVisible}
          style={styles.toggle}
        >
          <Icon name={visible ? 'eyeOff' : 'eye'} size={sizes.icon} color={colors.accent} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  toggle: {
    minHeight: sizes.touchTarget,
    minWidth: sizes.touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-end',
    paddingHorizontal: spacing.sm,
  },
});
