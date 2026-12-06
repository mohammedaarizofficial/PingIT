import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { login } from '../../auth/accountService';
import { useAuth } from '../../auth/AuthProvider';
import { PendingAccountMismatchError } from '../../auth/authErrors';
import { validateEmail, validateLoginPassword } from '../../auth/validation';
import { Button, Card, Input, Text } from '../../components/ui';
import { sizes } from '../../theme';
import { accountErrorMessage } from './accountMessages';
import { AuthFormLayout } from './AuthFormLayout';
import { PasswordField } from './PasswordField';

export default function LoginScreen() {
  const { t } = useTranslation();
  const { signIn, signOut, status: authStatus, pendingUserId } = useAuth();
  // Set by the reset screen after a successful password change. Shown once, as a notice only.
  const { passwordReset } = useLocalSearchParams<{ passwordReset?: string }>();
  const resetDone = passwordReset === '1';

  // Recovery: the pending account can sign in again to finish its sign-out. Nothing else can.
  const recovering = authStatus === 'logout-pending' && !!pendingUserId;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [emailError, setEmailError] = useState<string | undefined>();
  const [passwordError, setPasswordError] = useState<string | undefined>();
  const [status, setStatus] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false); // synchronous double-press guard

  const submit = async () => {
    if (inFlight.current) return;
    // Pending without a known identity: no credentials are sent at all.
    if (authStatus === 'logout-pending' && !pendingUserId) return;
    const emailCode = validateEmail(email);
    const passwordCode = validateLoginPassword(password);
    setEmailError(
      emailCode === 'required'
        ? t('auth.validation.emailRequired')
        : emailCode === 'invalid'
          ? t('auth.validation.emailInvalid')
          : undefined,
    );
    setPasswordError(passwordCode ? t('auth.validation.passwordRequired') : undefined);
    setStatus(undefined);
    if (emailCode || passwordCode) return;

    inFlight.current = true;
    setSubmitting(true);
    try {
      const session = await login({ email: email.trim(), password });
      await signIn(session);
      router.replace('/profile');
    } catch (e) {
      // Never keep the password after a failed attempt, and never show server text.
      setPassword('');
      setStatus(
        e instanceof PendingAccountMismatchError
          ? t('auth.logoutPending.mismatch')
          : accountErrorMessage(t, e),
      );
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  if (authStatus === 'logout-pending' && !pendingUserId) {
    // The pending account is unknown, so no credential form is shown.
    return (
      <AuthFormLayout>
        <Card>
          <Text variant="heading">{t('auth.logoutPending.title')}</Text>
          <Text tone="secondary" accessibilityLiveRegion="polite">
            {t('auth.logoutPending.blocked')}
          </Text>
          <Button label={t('auth.logoutPending.retry')} onPress={() => void signOut()} />
        </Card>
      </AuthFormLayout>
    );
  }

  return (
    <AuthFormLayout>
      {recovering && (
        <Card>
          <Text variant="heading">{t('auth.logoutPending.title')}</Text>
          <Text tone="secondary" accessibilityLiveRegion="polite">
            {t('auth.logoutPending.recoverMessage')}
          </Text>
          <Button
            label={t('auth.logoutPending.retry')}
            variant="secondary"
            onPress={() => void signOut()}
            disabled={submitting}
          />
        </Card>
      )}

      <Input
        label={t('auth.fields.email')}
        value={email}
        onChangeText={setEmail}
        error={emailError}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
        autoCorrect={false}
        textContentType="emailAddress"
      />
      <PasswordField
        label={t('auth.fields.password')}
        value={password}
        onChangeText={setPassword}
        error={passwordError}
        autoComplete="password"
        textContentType="password"
        visible={showPassword}
        onToggleVisible={() => setShowPassword((v) => !v)}
      />

      <Pressable
        accessibilityRole="link"
        onPress={() => router.push('/forgot-password')}
        style={styles.forgot}
      >
        <Text tone="accent">{t('auth.login.forgotPassword')}</Text>
      </Pressable>

      {resetDone && !status && (
        <Text tone="accent" accessibilityLiveRegion="polite" testID="password-reset-notice">
          {t('auth.login.passwordReset')}
        </Text>
      )}

      {status && (
        <Text tone="danger" accessibilityLiveRegion="polite" accessibilityRole="alert">
          {status}
        </Text>
      )}

      <Button label={t('auth.login.submit')} onPress={submit} loading={submitting} />

      {!recovering && (
        <Pressable
          accessibilityRole="link"
          onPress={() => router.replace('/register')}
          style={styles.link}
        >
          <Text tone="accent">{t('auth.login.noAccount')}</Text>
        </Pressable>
      )}
    </AuthFormLayout>
  );
}

const styles = StyleSheet.create({
  link: { minHeight: sizes.touchTarget, justifyContent: 'center', alignItems: 'center' },
  forgot: { minHeight: sizes.touchTarget, justifyContent: 'center', alignItems: 'flex-end' },
});
