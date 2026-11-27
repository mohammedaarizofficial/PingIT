import fs from 'fs';
import path from 'path';

import i18n from '../src/i18n';
import common from '../src/locales/en/common.json';

function flatten(obj: Record<string, unknown>, prefix = ''): Record<string, unknown> {
  return Object.entries(obj).reduce<Record<string, unknown>>((acc, [key, value]) => {
    const full = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'object' && value !== null) {
      Object.assign(acc, flatten(value as Record<string, unknown>, full));
    } else {
      acc[full] = value;
    }
    return acc;
  }, {});
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

describe('i18n', () => {
  const flat = flatten(common);

  it('initialises with English', () => {
    expect(i18n.isInitialized).toBe(true);
    expect(i18n.t('app.name')).toBe('PingIT');
    expect(i18n.t('tabs.reminders')).toBe('Reminders');
  });

  it('has no empty values', () => {
    const empty = Object.entries(flat).filter(([, v]) => typeof v !== 'string' || v.trim() === '');
    expect(empty).toEqual([]);
  });

  it('defines every key used in the source via t("...")', () => {
    const used = new Set<string>();
    for (const file of sourceFiles(path.join(__dirname, '..', 'src'))) {
      for (const match of fs.readFileSync(file, 'utf8').matchAll(/\bt\(\s*'([\w.]+)'/g)) used.add(match[1]);
    }
    expect(used.size).toBeGreaterThan(0);
    const missing = [...used].filter((key) => !(key in flat));
    expect(missing).toEqual([]);
  });

  it('resolves every defined key to its own text, not the key', () => {
    for (const [key, value] of Object.entries(flat)) expect(i18n.t(key as never)).toBe(value);
  });
});
