/**
 * Single source of design values. Components import from here; no hardcoded
 * colours, spacing or radii in components.
 */
export const colors = {
  // Specified palette
  background: '#000000',
  surface: '#15191F',
  textPrimary: '#F5F5F5',
  textSecondary: '#9298A3',
  accent: '#8FA8FF',
  // Derived values (reasons documented in mobile/README.md)
  border: '#262B33', // subtle separator on background and surface
  onAccent: '#0B0D10', // text/indicator on an accent-coloured fill (same as background)
  danger: '#FF8A80', // error text and borders
  shadow: '#000000', // shadow colour only
  // Recording only: the Record tab button and recording-related states. Nothing else is red.
  recording: '#E53935',
  onRecording: '#FFFFFF',
  // Swipe reveal only: complete (green) and delete request (red). Separate from `recording`.
  success: '#2E9E5B',
  delete: '#E53935',
  onReveal: '#FFFFFF',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

export const radius = {
  sm: 8,
  md: 12,
} as const;

export const sizes = {
  /** Minimum touch target (iOS HIG). */
  touchTarget: 44,
  icon: 24,
  iconSmall: 18,
  /** Mic on the large Record screen button. */
  iconLarge: 40,
  /** Raised Record button in the tab bar. */
  fab: 56,
  /** Large microphone button on the Record screen. */
  micLarge: 88,
  /** Static ring around the recording controls. */
  ring: 3,
  /** Status dot. */
  dot: 12,
  /** Tab bar height above the bottom safe-area inset. */
  tabBar: 52,
} as const;

export const borders = {
  width: 1,
} as const;

export const shadows = {
  subtle: {
    shadowColor: colors.shadow,
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
} as const;

export const typography = {
  title: { fontSize: 32, lineHeight: 40, fontWeight: '700' },
  heading: { fontSize: 22, lineHeight: 28, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
} as const;

export type TypographyVariant = keyof typeof typography;

/** Restrained motion: only a press-state opacity change. */
export const motion = {
  pressedOpacity: 0.7,
  disabledOpacity: 0.5,
} as const;

export const theme = { colors, spacing, radius, sizes, borders, shadows, typography, motion } as const;
