import Ionicons from '@expo/vector-icons/Ionicons';
import { render, screen } from '@testing-library/react-native';
import fs from 'fs';
import path from 'path';

import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';

import { ICON_GLYPHS, Icon, MATERIAL_ICON_GLYPHS, type IconName } from '../src/components/ui';
import { sizes } from '../src/theme';

const names = Object.keys(ICON_GLYPHS) as (keyof typeof ICON_GLYPHS)[];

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

  // Changed from "except completed": these glyphs have no outline variant in Ionicons.
  const NON_OUTLINE = ['completed', 'clear', 'check', 'back'];

  it('uses the outline family (except the glyphs that have no outline variant)', () => {
    for (const [name, glyph] of Object.entries(ICON_GLYPHS)) {
      if (NON_OUTLINE.includes(name)) continue;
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

describe('keyboard icon', () => {
  it('uses the outline keyboard glyph (Ionicons has none) and is hidden from accessibility', async () => {
    await render(<Icon name={'keyboard' satisfies IconName} />);
    const icon = screen.getByTestId('icon-keyboard', { includeHiddenElements: true });
    const glyph = MaterialCommunityIcons.glyphMap[MATERIAL_ICON_GLYPHS.keyboard] as number;
    expect([icon.props.children].flat()[0]).toBe(String.fromCodePoint(glyph));
    expect(icon.props.accessible).toBe(false);
    expect(icon.props.accessibilityElementsHidden).toBe(true);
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
