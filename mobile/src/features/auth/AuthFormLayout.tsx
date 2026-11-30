import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, spacing } from '../../theme';

/** Approximate native header height; the keyboard offset on iOS is this plus the top inset. */
const IOS_HEADER_HEIGHT = 44;
const FORM_MAX_WIDTH = 440;

/**
 * Centres a compact form vertically and horizontally. The submit button stays inside the
 * ScrollView, so it can be scrolled into view when the keyboard is open.
 */
export function AuthFormLayout({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView
      testID="auth-kav"
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top + IOS_HEADER_HEIGHT : 0}
    >
      <ScrollView
        testID="auth-scroll"
        contentContainerStyle={[
          styles.content,
          { paddingTop: spacing.xl, paddingBottom: spacing.xl + insets.bottom },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.form}>{children}</View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: spacing.xl },
  form: { width: '100%', maxWidth: FORM_MAX_WIDTH, alignSelf: 'center', gap: spacing.md },
});
