import { Link } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { PlaceholderScreen } from '../../components/PlaceholderScreen';
import { Text } from '../../components/ui';
import { sizes } from '../../theme';

export default function HomeScreen() {
  const { t } = useTranslation();
  return (
    <PlaceholderScreen title={t('home.title')} message={t('home.comingSoon')}>
      {__DEV__ && (
        <View style={styles.devLink} testID="dev-health-link-container">
          <Link href="/dev/health" accessibilityRole="link">
            <Text tone="accent">{t('home.devHealthLink')}</Text>
          </Link>
        </View>
      )}
    </PlaceholderScreen>
  );
}

const styles = StyleSheet.create({
  devLink: { minHeight: sizes.touchTarget, justifyContent: 'center', alignItems: 'center' },
});
