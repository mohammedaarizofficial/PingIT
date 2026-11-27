import './polyfill';

import { getLocales } from 'expo-localization';
import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';

import common from '../locales/en/common.json';

export const defaultNamespace = 'common';

function deviceLanguage(): string {
  try {
    return getLocales()[0]?.languageCode ?? 'en';
  } catch {
    return 'en';
  }
}

const i18n = createInstance();

void i18n.use(initReactI18next).init({
  resources: { en: { common } },
  lng: deviceLanguage(),
  fallbackLng: 'en',
  supportedLngs: ['en'],
  defaultNS: defaultNamespace,
  ns: [defaultNamespace],
  interpolation: { escapeValue: false },
  initAsync: false,
});

export default i18n;
