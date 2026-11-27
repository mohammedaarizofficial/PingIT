import { useTranslation } from 'react-i18next';

import { PlaceholderScreen } from '../../components/PlaceholderScreen';

export default function HouseholdScreen() {
  const { t } = useTranslation();
  return <PlaceholderScreen title={t('household.title')} message={t('household.comingSoon')} />;
}
