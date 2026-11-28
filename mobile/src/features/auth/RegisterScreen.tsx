import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AccountServiceNotConnectedError, register } from '../../auth/accountService';
import {
  DISPLAY_NAME_MAX_CHARACTERS,
  validateConfirmPassword,
  validateDisplayName,
  validateEmail,
  validateNewPassword,
} from '../../auth/validation';
import { Button, Input, Text } from '../../components/ui';
import { colors, sizes, spacing } from '../../theme';
import { PasswordField } from './PasswordField';

type Errors = { displayName?: string; email?: string; password?: string; confirm?: string };

export default function RegisterScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [status, setStatus] = useState<{ kind: 'error' | 'success'; text: string } | undefined>();
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false); // synchronous double-press guard

  const submit = async () => {
    if (inFlight.current) return;
    const name = validateDisplayName(displayName);
    const mail = validateEmail(email);
    const pass = validateNewPassword(password);
    const match = validateConfirmPassword(password, confirm);
    const next: Errors = {
      displayName: name
        ? name === 'required'
          ? t('auth.validation.displayNameRequired')
          : t('auth.validation.displayNameTooLong')
        : undefined,
      email: mail
        ? mail === 'required'
          ? t('auth.validation.emailRequired')
          : t('auth.validation.emailInvalid')
        : undefined,
      password: pass
        ? pass === 'required'
          ? t('auth.validation.passwordRequired')
          : pass === 'tooShort'
            ? t('auth.validation.passwordTooShort')
            : t('auth.validation.passwordTooLong')
        : undefined,
      confirm: match ? t('auth.validation.confirmMismatch') : undefined,
    };
    setErrors(next);
    setStatus(undefined);
    if (name || mail || pass || match) return;

    inFlight.current = true;
    setSubmitting(true);
    try {
      await register({ displayName: displayName.trim(), email: email.trim(), password });
      // Neutral copy: it never says whether the account is new or already existed.
      setStatus({ kind: 'success', text: t('auth.register.success') });
    } catch (e) {
      setStatus({
        kind: 'error',
        text:
          e instanceof AccountServiceNotConnectedError
            ? t('auth.errors.notConnected')
            : t('auth.errors.generic'),
      });
    } finally {
      // Passwords are never kept after an attempt.
      setPassword('');
      setConfirm('');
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
        label={t('auth.fields.displayName')}
        value={displayName}
        onChangeText={setDisplayName}
        error={errors.displayName}
        maxLength={DISPLAY_NAME_MAX_CHARACTERS}
        autoComplete="name"
        textContentType="name"
      />
      <Input
        label={t('auth.fields.email')}
        value={email}
        onChangeText={setEmail}
        error={errors.email}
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
        error={errors.password}
        autoComplete="new-password"
        textContentType="newPassword"
        visible={showPassword}
        onToggleVisible={() => setShowPassword((v) => !v)}
      />
      <PasswordField
        label={t('auth.fields.confirmPassword')}
        value={confirm}
        onChangeText={setConfirm}
        error={errors.confirm}
        autoComplete="new-password"
        textContentType="newPassword"
        visible={showPassword}
        onToggleVisible={() => setShowPassword((v) => !v)}
        hideToggle
      />

      {status && (
        <Text
          tone={status.kind === 'error' ? 'danger' : 'accent'}
          accessibilityLiveRegion="polite"
          accessibilityRole={status.kind === 'error' ? 'alert' : undefined}
        >
          {status.text}
        </Text>
      )}

      <Button label={t('auth.register.submit')} onPress={submit} loading={submitting} />

      <Pressable accessibilityRole="link" onPress={() => router.replace('/login')} style={styles.link}>
        <Text tone="accent">{t('auth.register.haveAccount')}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.xl, gap: spacing.md },
  link: { minHeight: sizes.touchTarget, justifyContent: 'center', alignItems: 'center' },
});
