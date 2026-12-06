import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { resetPassword } from '../../auth/passwordRecovery';
import {
  validateConfirmPassword,
  validateNewPassword,
  validateResetToken,
} from '../../auth/validation';
import { Button, Input, Text } from '../../components/ui';
import { sizes, spacing } from '../../theme';
import { AuthFormLayout } from './AuthFormLayout';
import { PasswordField } from './PasswordField';
import { recoveryErrorMessage } from './recoveryMessages';

type Errors = { token?: string; password?: string; confirm?: string };

/**
 * Manual reset-token entry (the default delivery, see module-1-authentication.md section 8).
 * The token is trimmed before it is sent; the password never is. Passwords and the token are
 * held in this screen's state only, and are cleared after any attempt. On success the user is sent
 * to login with a notice and is NOT signed in.
 */
export default function ResetPasswordScreen() {
  const { t } = useTranslation();

  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [status, setStatus] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false); // synchronous double-press guard

  const clearSecrets = () => {
    setPassword('');
    setConfirm('');
  };

  const submit = async () => {
    if (inFlight.current) return;
    const tokenCode = validateResetToken(token);
    const passCode = validateNewPassword(password);
    const match = validateConfirmPassword(password, confirm);
    const next: Errors = {
      token: tokenCode ? t('auth.validation.tokenRequired') : undefined,
      password: passCode
        ? passCode === 'required'
          ? t('auth.validation.passwordRequired')
          : passCode === 'invalidCharacters'
            ? t('auth.validation.passwordInvalidCharacters')
            : passCode === 'tooShort'
              ? t('auth.validation.passwordTooShort')
              : t('auth.validation.passwordTooLong')
        : undefined,
      confirm: match ? t('auth.validation.confirmMismatch') : undefined,
    };
    setErrors(next);
    setStatus(undefined);
    if (tokenCode || passCode || match) return;

    inFlight.current = true;
    setSubmitting(true);
    try {
      await resetPassword(token.trim(), password);
      clearSecrets();
      setToken('');
      // replace: the reset screen leaves the stack, so the password cannot be reached with "back".
      router.replace({ pathname: '/login', params: { passwordReset: '1' } });
    } catch (e) {
      // A failed attempt never keeps the passwords. The token is kept so a typo can be fixed.
      clearSecrets();
      setStatus(recoveryErrorMessage(t, e));
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  return (
    <AuthFormLayout>
      <Text variant="heading" accessibilityRole="header">
        {t('auth.reset.title')}
      </Text>
      <Text tone="secondary">{t('auth.reset.message')}</Text>

      <Input
        label={t('auth.reset.tokenLabel')}
        value={token}
        onChangeText={setToken}
        error={errors.token}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        editable={!submitting}
      />
      <PasswordField
        label={t('auth.fields.newPassword')}
        value={password}
        onChangeText={setPassword}
        error={errors.password}
        autoComplete="new-password"
        textContentType="newPassword"
        visible={showPassword}
        onToggleVisible={() => setShowPassword((v) => !v)}
        editable={!submitting}
      />
      <PasswordField
        label={t('auth.fields.confirmPassword')}
        value={confirm}
        onChangeText={setConfirm}
        error={errors.confirm}
        autoComplete="new-password"
        textContentType="newPassword"
        visible={showConfirm}
        onToggleVisible={() => setShowConfirm((v) => !v)}
        editable={!submitting}
      />

      {status && (
        <Text tone="danger" accessibilityRole="alert" accessibilityLiveRegion="polite" testID="reset-error">
          {status}
        </Text>
      )}

      <Button label={t('auth.reset.submit')} onPress={submit} loading={submitting} />

      <Pressable accessibilityRole="link" onPress={() => router.replace('/login')} style={styles.link}>
        <Text tone="accent">{t('auth.reset.back')}</Text>
      </Pressable>
    </AuthFormLayout>
  );
}

const styles = StyleSheet.create({
  link: { minHeight: sizes.touchTarget, justifyContent: 'center', alignItems: 'center', marginTop: spacing.sm },
});
