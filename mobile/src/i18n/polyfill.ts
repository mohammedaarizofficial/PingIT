/**
 * Hermes may lack a complete Intl.PluralRules. Install the polyfill only when the
 * runtime has none, or it cannot handle the supported locales ('en' for now).
 * A complete native implementation is never replaced.
 */
function nativePluralRulesIsComplete(): boolean {
  try {
    return (
      typeof Intl !== 'undefined' &&
      typeof Intl.PluralRules === 'function' &&
      Intl.PluralRules.supportedLocalesOf(['en']).length === 1 &&
      new Intl.PluralRules('en').select(1) === 'one'
    );
  } catch {
    return false;
  }
}

if (!nativePluralRulesIsComplete()) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('intl-pluralrules');
}

export {};
