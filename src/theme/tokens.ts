/** Design tokens (§4.1). Dark only in v1. */
export const color = {
  bg: '#0B0B0F', // app background
  surface: '#15151B', // cards, sheets
  surfaceRaised: '#1E1E26', // panels, inputs
  glass: 'rgba(30,30,38,0.72)', // tool dock
  stroke: 'rgba(255,255,255,0.08)',
  text: '#F4F4F6',
  textMuted: '#9A9AA6',
  textFaint: '#5E5E6A',
  accent: '#C6FF3D', // electric lime: primary actions, active states, handles
  accentInk: '#0B0B0F', // text on accent
  danger: '#FF5A5F',
  dimOverlay: 'rgba(0,0,0,0.55)', // outside trim/crop selection
} as const;

export const radius = { sm: 10, md: 14, lg: 20, xl: 28, pill: 999 } as const;
export const space = [0, 4, 8, 12, 16, 20, 24, 32, 40, 56] as const;

/** Minimum touch target (dp). */
export const HIT = 44;

/** Shared spring (§4.3): damping ~18, stiffness ~180. */
export const spring = { damping: 18, stiffness: 180, mass: 1 } as const;
export const PANEL_MS = 240;
