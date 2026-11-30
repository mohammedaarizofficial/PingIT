import fs from 'fs';
import path from 'path';

import { colors, sizes } from '../src/theme';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

describe('design tokens', () => {
  it('matches the specified palette', () => {
    expect(colors.background).toBe('#000000');
    expect(colors.surface).toBe('#15191F');
    expect(colors.textPrimary).toBe('#F5F5F5');
    expect(colors.textSecondary).toBe('#9298A3');
    expect(colors.accent).toBe('#8FA8FF');
  });

  it('keeps a 44 px minimum touch target', () => {
    expect(sizes.touchTarget).toBe(44);
  });

  it.each([
    ['textPrimary', 'background'],
    ['textPrimary', 'surface'],
    ['textSecondary', 'background'],
    ['textSecondary', 'surface'],
    ['accent', 'background'],
    ['accent', 'surface'],
    ['danger', 'surface'],
    ['onAccent', 'accent'],
  ] as const)('%s on %s meets WCAG AA (4.5:1)', (fg, bg) => {
    expect(contrast(colors[fg], colors[bg])).toBeGreaterThanOrEqual(4.5);
  });
});

describe('source conventions', () => {
  const files = sourceFiles(path.join(__dirname, '..', 'src'));

  it('uses logical start/end style properties only', () => {
    const physical = /\b(margin|padding)(Left|Right)\b|\bborder(Left|Right)\w*\b|\b(left|right)\s*:\s*[\d'"-]/;
    const offenders = files.filter((f) => physical.test(fs.readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('keeps hex colours inside the theme tokens', () => {
    const offenders = files
      .filter((f) => !f.endsWith(path.join('theme', 'tokens.ts')))
      .filter((f) => /#[0-9a-fA-F]{6}\b/.test(fs.readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
