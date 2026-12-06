import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { requestPasswordReset } from '../../auth/passwordRecovery';
import { validateEmail } from '../../auth/validation';
import { Button, Input, Text } from '../../components/ui';
import { sizes, spacing } from '../../theme';
import { AuthFormLayout } from './AuthFormLayout';
import { recoveryErrorMessage } from './recoveryMessages';

/**
 * Asks for a reset email. The screen never says whether an account exists: the success message
 * is the same for every email that passes validation. It is only shown after the server accepted
 * the request. Nothing here runs on open; the request starts only when the user submits.
 */
export default function ForgotPasswordScreen() {
  const { t } = useTranslation();

  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | undefined>();
  const [status, setStatus] = useState<{ kind: 'error' | 'success'; text: string } | undefined>();
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false); // synchronous double-press guard

  const submit = async () => {
    if (inFlight.current) return;
    const emailCode = validateEmail(email);
    setEmailError(
      emailCode === 'required'
        ? t('auth.validation.emailRequired')
        : emailCode === 'invalid'
          ? t('auth.validation.emailInvalid')
          : undefined,
    );
    setStatus(undefined);
    if (emailCode) return;

    inFlight.current = true;
    setSubmitting(true);
    try {
      await requestPasswordReset(email.trim());
      // The same neutral copy whether or not an account exists.
      setStatus({ kind: 'success', text: t('auth.forgot.success') });
    } catch (e) {
      setStatus({ kind: 'error', text: recoveryErrorMessage(t, e) });
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  return (
    <AuthFormLayout>
      <Text variant="heading" accessibilityRole="header">
        {t('auth.forgot.title')}
      </Text>
      <Text tone="secondary">{t('auth.forgot.message')}</Text>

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
        returnKeyType="send"
        onSubmitEditing={submit}
        editable={!submitting}
      />

      {status && (
        <Text
          tone={status.kind === 'error' ? 'danger' : 'accent'}
          accessibilityRole={status.kind === 'error' ? 'alert' : undefined}
          accessibilityLiveRegion="polite"
          testID={status.kind === 'success' ? 'forgot-success' : 'forgot-error'}
        >
          {status.text}
        </Text>
      )}

      <Button label={t('auth.forgot.submit')} onPress={submit} loading={submitting} />

      {status?.kind === 'success' && (
        <Button
          label={t('auth.forgot.haveToken')}
          variant="secondary"
          onPress={() => router.push('/reset-password')}
        />
      )}

      <Pressable
        accessibilityRole="link"
        onPress={() => router.replace('/login')}
        style={styles.link}
      >
        <Text tone="accent">{t('auth.forgot.back')}</Text>
      </Pressable>
    </AuthFormLayout>
  );
}

const styles = StyleSheet.create({
  link: { minHeight: sizes.touchTarget, justifyContent: 'center', alignItems: 'center', marginTop: spacing.sm },
});
