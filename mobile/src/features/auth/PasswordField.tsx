import { Pressable, StyleSheet, type TextInputProps } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Icon, Input } from '../../components/ui';
import { colors, sizes } from '../../theme';

type Props = Pick<TextInputProps, 'value' | 'onChangeText' | 'autoComplete' | 'textContentType' | 'returnKeyType' | 'editable'> & {
  label: string;
  error?: string;
  visible: boolean;
  onToggleVisible: () => void;
  testID?: string;
};

/**
 * Password input with the show/hide control (eye icons) INSIDE the field, on its end edge.
 * Accessibility labels: "Show password" / "Hide password". The error text sits below the field.
 */
export function PasswordField({ visible, onToggleVisible, ...input }: Props) {
  const { t } = useTranslation();
  return (
    <Input
      {...input}
      secureTextEntry={!visible}
      autoCapitalize="none"
      autoCorrect={false}
      endAdornment={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={visible ? t('auth.hidePasswordLabel') : t('auth.showPasswordLabel')}
          onPress={onToggleVisible}
          style={styles.toggle}
        >
          <Icon name={visible ? 'eyeOff' : 'eye'} size={sizes.icon} color={colors.accent} />
        </Pressable>
      }
    />
  );
}

const styles = StyleSheet.create({
  toggle: {
    width: sizes.touchTarget,
    height: sizes.touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
