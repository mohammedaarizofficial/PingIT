import { Modal, StyleSheet, View } from 'react-native';

import { Button, Card, Text } from '../../components/ui';
import { colors, spacing } from '../../theme';

type Props = {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
  busy?: boolean;
};

/** In-app confirmation for a destructive action. Cancel is the default, and nothing happens until Confirm. */
export function ConfirmDialog({ visible, title, message, confirmLabel, cancelLabel, onCancel, onConfirm, busy }: Props) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.backdrop} testID="confirm-backdrop">
        <Card style={styles.dialog} accessibilityViewIsModal testID="confirm-dialog">
          <Text variant="heading" accessibilityRole="header" style={styles.title}>
            {title}
          </Text>
          <Text tone="secondary" style={styles.message}>
            {message}
          </Text>
          <View style={styles.actions}>
            <View style={styles.action}>
              <Button label={cancelLabel} variant="secondary" onPress={onCancel} disabled={busy} />
            </View>
            <View style={styles.action}>
              <Button label={confirmLabel} variant="danger" onPress={onConfirm} loading={busy} />
            </View>
          </View>
        </Card>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: spacing.xl,
    // Fully opaque, so nothing behind the dialog shows through.
    backgroundColor: colors.background,
  },
  dialog: { alignSelf: 'stretch', backgroundColor: colors.surface },
  title: { textAlign: 'center' },
  message: { marginTop: spacing.sm },
  actions: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.xl },
  action: { flex: 1 },
});
