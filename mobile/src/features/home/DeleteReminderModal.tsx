import { Modal, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button, Card, Text } from '../../components/ui';
import { colors, spacing } from '../../theme';

type Props = {
  /** Reminder title captured when the delete was requested. */
  title: string | null;
  onCancel: () => void;
  onConfirm: () => void;
};

/** In-app confirmation (not Alert.alert). Visible only while a delete is pending. */
export function DeleteReminderModal({ title, onCancel, onConfirm }: Props) {
  const { t } = useTranslation();
  return (
    <Modal visible={title !== null} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.backdrop} testID="delete-backdrop">
        <Card style={styles.dialog} accessibilityViewIsModal testID="delete-dialog">
          <View style={styles.titleWrap} testID="delete-title-wrap">
            <Text variant="heading" accessibilityRole="header" style={styles.title}>
              {t('home.delete.title')}
            </Text>
          </View>
          <Text tone="secondary" style={styles.message}>
            {t('home.delete.message', { title: title ?? '' })}
          </Text>
          <View style={styles.actions} testID="delete-actions">
            <View style={styles.action}>
              <Button label={t('home.delete.cancel')} variant="secondary" onPress={onCancel} />
            </View>
            <View style={styles.action}>
              <Button label={t('home.delete.confirm')} variant="danger" onPress={onConfirm} />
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
    // Fully opaque: nothing behind the dialog shows through.
    backgroundColor: colors.background,
  },
  dialog: { alignSelf: 'stretch', backgroundColor: colors.surface },
  message: { marginTop: spacing.sm },
  titleWrap: { alignSelf: 'stretch', alignItems: 'center' },
  title: { textAlign: 'center' },
  // Cancel then Delete, side by side, equal width.
  actions: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.xl },
  action: { flex: 1 },
});
