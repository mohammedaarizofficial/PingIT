import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Card, LoadingIndicator, Input, Text } from '../../components/ui';
import { DeleteReminderModal } from '../home/DeleteReminderModal';
import { colors, spacing } from '../../theme';
import type { Reminder } from '../../types/reminders';
import { formatDateTime } from '../../utils/reminderDates';
import { useReminders } from './RemindersProvider';
import { writeFailureMessageKey } from './writeMessages';
import { defaultDueParts, dueParts, resolveDueInput } from './dueTime';

/**
 * The reminder list. A notification tap opens it with `reminderId`, and that reminder is highlighted.
 * A reminder that no longer exists is simply not highlighted; nothing else changes.
 */
export default function RemindersScreen() {
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const { reminders, ready, toggleCompleted, deleteReminder, updateDueAt, writeFailure, accountMode, canToggle } =
    useReminders();
  const { reminderId } = useLocalSearchParams<{ reminderId?: string }>();
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string } | null>(null);
  const [editing, setEditing] = useState<{ id: string; date: string; time: string } | null>(null);
  const [editError, setEditError] = useState<string | undefined>();

  const padding = { paddingTop: spacing.xl + insets.top, paddingBottom: spacing.xl + insets.bottom };

  if (!ready) {
    return (
      <View style={[styles.container, styles.centered, padding]}>
        <LoadingIndicator size="large" />
      </View>
    );
  }

  const active = reminders.filter((r) => !r.completed);
  const completed = reminders.filter((r) => r.completed);

  const startEdit = (reminder: Reminder) => {
    const parts = reminder.dueAt ? dueParts(reminder.dueAt) : defaultDueParts(new Date());
    setEditError(undefined);
    setEditing({ id: reminder.id, date: parts.date, time: parts.time });
  };

  const saveEdit = () => {
    if (!editing) return;
    const due = resolveDueInput(editing.date, editing.time, new Date());
    if (!due.ok) {
      setEditError(
        due.error === 'incomplete'
          ? t('record.due.incomplete')
          : due.error === 'past'
            ? t('record.due.past')
            : t('record.due.invalid'),
      );
      return;
    }
    // An account reminder must keep a time. The check is shown here, before anything is sent.
    if (accountMode && due.dueAt === null) {
      setEditError(t('record.due.requiredAccount'));
      return;
    }
    updateDueAt(editing.id, due.dueAt);
    setEditing(null);
  };

  const renderRow = (reminder: Reminder) => {
    const selected = reminder.id === reminderId;
    const isEditing = editing?.id === reminder.id;
    return (
      <Card
        key={reminder.id}
        testID={`reminder-row-${reminder.id}`}
        style={[styles.row, selected && styles.selected]}
      >
        {reminder.source === 'demo' && (
          <Text variant="caption" tone="accent" testID="demo-badge">
            {t('home.demo.badge')}
          </Text>
        )}
        <Text variant="heading">{reminder.title}</Text>
        <Text tone="secondary" style={styles.due}>
          {reminder.dueAt
            ? t('reminders.dueAt', { when: formatDateTime(reminder.dueAt, i18n.language) })
            : t('reminders.noTime')}
        </Text>
        {isEditing ? (
          <View style={styles.editor}>
            <Input
              label={t('record.due.dateLabel')}
              value={editing.date}
              onChangeText={(value) => setEditing({ ...editing, date: value })}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="numbers-and-punctuation"
            />
            <Input
              label={t('record.due.timeLabel')}
              value={editing.time}
              onChangeText={(value) => setEditing({ ...editing, time: value })}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="numbers-and-punctuation"
            />
            {editError && (
              <Text tone="danger" accessibilityRole="alert" accessibilityLiveRegion="polite">
                {editError}
              </Text>
            )}
            <View style={styles.actions}>
              <Button label={t('reminders.action.save')} onPress={saveEdit} />
              <Button label={t('reminders.action.cancel')} variant="secondary" onPress={() => setEditing(null)} />
            </View>
          </View>
        ) : (
          <View style={styles.actions}>
            {/* A completed account reminder cannot be reopened, so it has no Undo action. */}
            {canToggle(reminder) && (
              <Button
                label={reminder.completed ? t('reminders.action.undo') : t('reminders.action.complete')}
                variant="secondary"
                onPress={() => toggleCompleted(reminder.id)}
              />
            )}
            <Button label={t('reminders.action.changeTime')} variant="secondary" onPress={() => startEdit(reminder)} />
            <Button
              label={t('reminders.action.delete')}
              variant="danger"
              onPress={() => setPendingDelete({ id: reminder.id, title: reminder.title })}
            />
          </View>
        )}
      </Card>
    );
  };

  return (
    <>
      <ScrollView style={styles.container} contentContainerStyle={[styles.content, padding]}>
        {writeFailure && (
          <Text tone="danger" accessibilityRole="alert" accessibilityLiveRegion="polite">
            {t(writeFailureMessageKey(writeFailure))}
          </Text>
        )}
        {reminders.length === 0 ? (
          <Card testID="reminders-empty">
            <Text variant="heading">{t('reminders.empty.title')}</Text>
            <Text tone="secondary" style={styles.due}>
              {t('reminders.empty.message')}
            </Text>
          </Card>
        ) : (
          <>
            {active.length > 0 && <Text variant="label" tone="secondary">{t('reminders.section.active')}</Text>}
            {active.map(renderRow)}
            {completed.length > 0 && (
              <Text variant="label" tone="secondary" style={styles.section}>
                {t('reminders.section.completed')}
              </Text>
            )}
            {completed.map(renderRow)}
          </>
        )}
      </ScrollView>
      <DeleteReminderModal
        title={pendingDelete?.title ?? null}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) deleteReminder(pendingDelete.id);
          setPendingDelete(null);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.xl, gap: spacing.md },
  centered: { alignItems: 'center', justifyContent: 'center' },
  section: { marginTop: spacing.lg },
  row: { gap: spacing.sm },
  selected: { borderWidth: 1, borderColor: colors.accent },
  due: { marginTop: spacing.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  editor: { gap: spacing.sm, marginTop: spacing.sm },
});
