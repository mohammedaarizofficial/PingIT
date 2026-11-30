import { Link, router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, SectionList, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Card, Icon, Text } from '../../components/ui';
import { getToday } from '../../demo/config';
import { colors, radius, sizes, spacing } from '../../theme';
import type { Reminder } from '../../types/reminders';
import { formatDateTime, formatDayHeading, groupByDate, relativeDay } from '../../utils/reminderDates';
import { filterReminders } from '../../utils/reminderSearch';
import { useReminders } from '../reminders/RemindersProvider';
import { DeleteReminderModal } from './DeleteReminderModal';
import { SearchField } from './SearchField';
import { SwipeableReminderCard } from './SwipeableReminderCard';

type Section = { key: string; title: string; data: Reminder[] };

export default function HomeScreen() {
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const { reminders, toggleCompleted, completeReminder, deleteReminder } = useReminders();
  const [query, setQuery] = useState('');
  // The pending delete keeps the id (not an index) and the title captured when it was requested.
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string } | null>(null);
  const today = getToday();
  const locale = i18n.language;

  const visible = useMemo(
    () => filterReminders(reminders, query),
    [reminders, query],
  );

  const sections = useMemo<Section[]>(
    () =>
      groupByDate(visible).map((group) => {
        if (group.day === null) return { key: 'undated', title: t('home.noDate'), data: group.reminders };
        const date = formatDayHeading(group.day, locale);
        const relative = relativeDay(group.day, today);
        const title =
          relative === 'today'
            ? t('home.dayHeader.today', { date })
            : relative === 'tomorrow'
              ? t('home.dayHeader.tomorrow', { date })
              : date;
        return { key: group.day, title, data: group.reminders };
      }),
    [visible, today, locale, t],
  );

  const footer = __DEV__ ? (
    <View style={styles.devLink} testID="dev-health-link-container">
      <Link href="/dev/health" accessibilityRole="link">
        <Text tone="accent">{t('home.devHealthLink')}</Text>
      </Link>
    </View>
  ) : null;

  if (reminders.length === 0) {
    return (
      <View
        style={[
          styles.container,
          styles.content,
          { paddingTop: spacing.xl + insets.top, paddingBottom: spacing.xl + insets.bottom },
        ]}
      >
        <Card testID="home-empty">
          <Text variant="heading">{t('home.empty.title')}</Text>
          <Text tone="secondary" style={styles.emptyMessage}>
            {t('home.empty.message')}
          </Text>
          <View style={styles.emptyAction}>
            <Button label={t('home.empty.cta')} onPress={() => router.navigate('/record')} />
          </View>
        </Card>
        {footer}
      </View>
    );
  }

  return (
    <>
    <SectionList
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        { paddingTop: spacing.xl + insets.top, paddingBottom: spacing.xl + insets.bottom },
      ]}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={<SearchField value={query} onChangeText={setQuery} />}
      ListEmptyComponent={
        <Card testID="search-empty" style={styles.noResults}>
          <Text variant="heading">{t('home.search.noResults.title')}</Text>
          <Text tone="secondary" style={styles.emptyMessage}>
            {t('home.search.noResults.message', { query: query.trim() })}
          </Text>
          <View style={styles.emptyAction}>
            <Button label={t('home.search.clear')} variant="secondary" onPress={() => setQuery('')} />
          </View>
        </Card>
      }
      sections={sections}
      keyExtractor={(item) => item.id}
      stickySectionHeadersEnabled={false}
      initialNumToRender={20}
      renderSectionHeader={({ section }) => (
        <Text variant="heading" style={styles.sectionTitle} accessibilityRole="header">
          {section.title}
        </Text>
      )}
      renderItem={({ item }) => (
        <SwipeableReminderCard
          completed={item.completed}
          onComplete={() => completeReminder(item.id)}
          onDeleteRequest={() => setPendingDelete({ id: item.id, title: item.title })}
        >
          {(a11y) => (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel={item.title}
              accessibilityHint={t('home.toggleHint')}
              accessibilityState={{ checked: item.completed }}
              accessibilityActions={a11y.accessibilityActions}
              onAccessibilityAction={a11y.onAccessibilityAction}
              onPress={() => toggleCompleted(item.id)}
              style={styles.cardWrap}
            >
              <Card style={styles.reminderCard}>
                <View style={styles.cardRow}>
                  <View style={styles.cardText}>
                    <Text
                      style={[styles.reminderTitle, item.completed && styles.titleDone]}
                      tone={item.completed ? 'secondary' : 'primary'}
                    >
                      {item.title}
                    </Text>
                    <Text tone="secondary">{item.description}</Text>
                    {item.dueAt && (
                      <View style={[styles.metaRow, styles.meta]}>
                        <Icon name="calendar" size={sizes.iconSmall} color={colors.textSecondary} />
                        <Text variant="caption" tone="secondary" style={styles.metaText}>
                          {formatDateTime(item.dueAt, locale)}
                        </Text>
                      </View>
                    )}
                  </View>
                  <View style={[styles.pill, item.completed && styles.pillDone]}>
                    <Icon
                      name={item.completed ? 'completed' : 'pending'}
                      size={sizes.iconSmall}
                      color={item.completed ? colors.accent : colors.textSecondary}
                    />
                    <Text
                      variant="caption"
                      tone={item.completed ? 'accent' : 'secondary'}
                      style={styles.metaText}
                    >
                      {item.completed ? t('reminders.status.completed') : t('reminders.status.pending')}
                    </Text>
                  </View>
                </View>
              </Card>
            </Pressable>
          )}
        </SwipeableReminderCard>
      )}
      ListFooterComponent={footer ?? undefined}
    />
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
  content: { padding: spacing.xl },
  sectionTitle: { marginTop: spacing.lg, marginBottom: spacing.md },
  cardWrap: { minHeight: sizes.touchTarget },
  cardRow: { flexDirection: 'row', alignItems: 'flex-start' },
  cardText: { flex: 1, marginEnd: spacing.md },
  reminderTitle: { fontWeight: '600' },
  titleDone: { textDecorationLine: 'line-through' },
  meta: { marginTop: spacing.sm },
  metaRow: { flexDirection: 'row', alignItems: 'center' },
  metaText: { marginStart: spacing.xs },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.md,
  },
  pillDone: {},
  reminderCard: { borderWidth: 0 },
  noResults: { marginTop: spacing.sm },
  emptyMessage: { marginTop: spacing.sm },
  emptyAction: { marginTop: spacing.lg },
  devLink: {
    minHeight: sizes.touchTarget,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: spacing.lg,
  },
});
