import { Link, router } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, SectionList, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Card, Icon, Text, type IconName } from '../../components/ui';
import { getToday } from '../../demo/config';
import { borders, colors, radius, sizes, spacing } from '../../theme';
import type { Reminder, ReminderCategory } from '../../types/reminders';
import { formatDateTime, formatDayHeading, groupByDate, relativeDay } from '../../utils/reminderDates';
import { useReminders } from '../reminders/RemindersProvider';

type Section = { key: string; title: string; data: Reminder[] };

const categoryIcon = {
  Shopping: 'shopping',
  Work: 'work',
  Personal: 'personal',
} as const satisfies Record<ReminderCategory, IconName>;

const categoryKey = {
  Shopping: 'reminders.category.shopping',
  Work: 'reminders.category.work',
  Personal: 'reminders.category.personal',
} as const satisfies Record<ReminderCategory, string>;

export default function HomeScreen() {
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const { reminders, toggleCompleted } = useReminders();
  const today = getToday();
  const locale = i18n.language;

  const sections = useMemo<Section[]>(
    () =>
      groupByDate(reminders).map((group) => {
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
    [reminders, today, locale, t],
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
      <View style={[styles.container, styles.content, { paddingBottom: spacing.xl + insets.bottom }]}>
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
    <SectionList
      style={styles.container}
      contentContainerStyle={[styles.content, { paddingBottom: spacing.xl + insets.bottom }]}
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
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel={item.title}
          accessibilityHint={t('home.toggleHint')}
          accessibilityState={{ checked: item.completed }}
          onPress={() => toggleCompleted(item.id)}
          style={styles.cardWrap}
        >
          <Card>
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
                {item.category && (
                  <View style={[styles.metaRow, styles.category]}>
                    <Icon name={categoryIcon[item.category]} size={sizes.iconSmall} color={colors.textSecondary} />
                    <Text variant="caption" tone="secondary" style={styles.metaText}>
                      {`${t('reminders.categoryLabel')}: ${t(categoryKey[item.category])}`}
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
      ListFooterComponent={footer ?? undefined}
    />
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.xl },
  sectionTitle: { marginTop: spacing.lg, marginBottom: spacing.md },
  cardWrap: { marginBottom: spacing.md, minHeight: sizes.touchTarget },
  cardRow: { flexDirection: 'row', alignItems: 'flex-start' },
  cardText: { flex: 1, marginEnd: spacing.md },
  reminderTitle: { fontWeight: '600' },
  titleDone: { textDecorationLine: 'line-through' },
  meta: { marginTop: spacing.sm },
  metaRow: { flexDirection: 'row', alignItems: 'center' },
  metaText: { marginStart: spacing.xs },
  category: { marginTop: spacing.xs },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.md,
    borderWidth: borders.width,
    borderColor: colors.border,
  },
  pillDone: { borderColor: colors.accent },
  emptyMessage: { marginTop: spacing.sm },
  emptyAction: { marginTop: spacing.lg },
  devLink: {
    minHeight: sizes.touchTarget,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: spacing.lg,
  },
});
