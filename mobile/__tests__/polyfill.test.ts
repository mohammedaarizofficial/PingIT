describe('Intl.PluralRules polyfill guard', () => {
  it('does not replace a complete native implementation', () => {
    const native = Intl.PluralRules;
    jest.isolateModules(() => {
      require('../src/i18n/polyfill');
    });
    expect(Intl.PluralRules).toBe(native);
  });

  it('installs the polyfill when PluralRules is missing', () => {
    const native = Intl.PluralRules;
    // @ts-expect-error simulate an engine without Intl.PluralRules
    delete Intl.PluralRules;
    try {
      jest.isolateModules(() => {
        require('../src/i18n/polyfill');
      });
      expect(typeof Intl.PluralRules).toBe('function');
      expect(new Intl.PluralRules('en').select(2)).toBe('other');
    } finally {
      (Intl as { PluralRules: unknown }).PluralRules = native;
    }
  });
});
