import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AccountServiceNotConnectedError, login } from '../../auth/accountService';
import { useAuth } from '../../auth/AuthProvider';
import { validateEmail, validateLoginPassword } from '../../auth/validation';
import { Button, Input, Text } from '../../components/ui';
import { colors, sizes, spacing } from '../../theme';
import { PasswordField } from './PasswordField';

export default function LoginScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { signIn } = useAuth();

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
        e instanceof AccountServiceNotConnectedError ? t('auth.errors.notConnected') : t('auth.errors.generic'),
      );
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[styles.content, { paddingBottom: spacing.xl + insets.bottom }]}
      keyboardShouldPersistTaps="handled"
    >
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

      {status && (
        <Text tone="danger" accessibilityLiveRegion="polite" accessibilityRole="alert">
          {status}
        </Text>
      )}

      <Button label={t('auth.login.submit')} onPress={submit} loading={submitting} />

      <Pressable
        accessibilityRole="link"
        onPress={() => router.replace('/register')}
        style={styles.link}
      >
        <Text tone="accent">{t('auth.login.noAccount')}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.xl, gap: spacing.md },
  link: { minHeight: sizes.touchTarget, justifyContent: 'center', alignItems: 'center' },
});
