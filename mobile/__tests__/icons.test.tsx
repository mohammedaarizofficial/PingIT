import Ionicons from '@expo/vector-icons/Ionicons';
import { render, screen } from '@testing-library/react-native';
import fs from 'fs';
import path from 'path';

import { ICON_GLYPHS, Icon, type IconName } from '../src/components/ui';
import { sizes } from '../src/theme';

const names = Object.keys(ICON_GLYPHS) as IconName[];

describe('Icon', () => {
  it.each(names)('renders %s with its Ionicons outline glyph', async (name) => {
    await render(<Icon name={name} />);
    const icon = screen.getByTestId(`icon-${name}`, { includeHiddenElements: true });
    const glyph = Ionicons.glyphMap[ICON_GLYPHS[name]] as number;
    expect(typeof glyph).toBe('number');
    expect([icon.props.children].flat()[0]).toBe(String.fromCodePoint(glyph));
  });

  it.each(names)('hides %s from accessibility', async (name) => {
    await render(<Icon name={name} />);
    const icon = screen.getByTestId(`icon-${name}`, { includeHiddenElements: true });
    expect(icon.props.accessible).toBe(false);
    expect(icon.props.accessibilityElementsHidden).toBe(true);
    expect(icon.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(screen.queryByTestId(`icon-${name}`)).toBeNull(); // not in the accessibility tree
  });

  it('uses the outline family (except the filled completed check)', () => {
    for (const [name, glyph] of Object.entries(ICON_GLYPHS)) {
      if (name === 'completed') continue;
      expect(glyph).toMatch(/-outline$/);
    }
  });

  it('applies size and colour', async () => {
    await render(<Icon name="home" size={sizes.iconSmall} color="#123456" />);
    expect(screen.getByTestId('icon-home', { includeHiddenElements: true })).toHaveStyle({
      fontSize: sizes.iconSmall,
      color: '#123456',
    });
  });
});

describe('icon sources', () => {
  const root = path.join(__dirname, '..', 'src');
  const iconSource = fs.readFileSync(path.join(root, 'components', 'ui', 'Icon.tsx'), 'utf8');

  it('Icon.tsx imports @expo/vector-icons and draws no shapes', () => {
    expect(iconSource).toContain("@expo/vector-icons/Ionicons");
    expect(iconSource).not.toMatch(/borderRadius|borderWidth|StyleSheet|<View/);
  });

  it('no password control or icon is a text label or Unicode glyph', () => {
    const field = fs.readFileSync(path.join(root, 'features', 'auth', 'PasswordField.tsx'), 'utf8');
    expect(field).not.toMatch(/auth\.(show|hide)Password'/);
    expect(field).toContain('<Icon');
    expect(iconSource).not.toMatch(/[\u0080-\uFFFF]/); // no Unicode glyphs or emoji in the source
  });
});
