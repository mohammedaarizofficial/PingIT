import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Icon } from '../../components/ui';
import { colors, radius, sizes, spacing, typography } from '../../theme';

type Props = { value: string; onChangeText: (value: string) => void };

export function SearchField({ value, onChangeText }: Props) {
  const { t } = useTranslation();
  return (
    <View style={styles.container}>
      <Icon name="search" size={sizes.icon} color={colors.textSecondary} />
      <TextInput
        style={styles.input}
        value={value}
        onChangeText={onChangeText}
        placeholder={t('home.search.placeholder')}
        placeholderTextColor={colors.textSecondary}
        selectionColor={colors.accent}
        accessibilityLabel={t('home.search.label')}
        returnKeyType="search"
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="never"
      />
      {value.length > 0 && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('home.search.clear')}
          onPress={() => onChangeText('')}
          style={styles.clear}
        >
          <Icon name="clear" size={sizes.icon} color={colors.textSecondary} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: sizes.touchTarget,
    marginBottom: spacing.md,
    paddingStart: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  input: {
    flex: 1,
    minHeight: sizes.touchTarget,
    paddingHorizontal: spacing.sm,
    color: colors.textPrimary,
    fontSize: typography.body.fontSize,
  },
  clear: {
    width: sizes.touchTarget,
    height: sizes.touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
