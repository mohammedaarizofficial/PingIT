import { useTranslation } from 'react-i18next';

import { PlaceholderScreen } from '../../components/PlaceholderScreen';

export default function RemindersScreen() {
  const { t } = useTranslation();
  return <PlaceholderScreen title={t('reminders.title')} message={t('reminders.comingSoon')} />;
}
