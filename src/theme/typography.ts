import { StyleSheet } from 'react-native';
import { color } from './tokens';

/** Inter static instances are linked from assets/fonts (react-native.config.js). */
export const font = {
  regular: 'Inter-Regular',
  medium: 'Inter-Medium',
  semibold: 'Inter-SemiBold',
  bold: 'Inter-Bold',
} as const;

/** Scale (§4.2): 28/34 title, 20/26 heading, 16/22 body, 14/20 label, 12/16 caption. */
export const type = StyleSheet.create({
  title: {
    fontFamily: font.bold,
    fontSize: 28,
    lineHeight: 34,
    color: color.text,
    letterSpacing: -0.4,
  },
  heading: {
    fontFamily: font.semibold,
    fontSize: 20,
    lineHeight: 26,
    color: color.text,
  },
  body: {
    fontFamily: font.regular,
    fontSize: 16,
    lineHeight: 22,
    color: color.text,
  },
  bodyStrong: {
    fontFamily: font.semibold,
    fontSize: 16,
    lineHeight: 22,
    color: color.text,
  },
  label: {
    fontFamily: font.medium,
    fontSize: 14,
    lineHeight: 20,
    color: color.text,
  },
  caption: {
    fontFamily: font.regular,
    fontSize: 12,
    lineHeight: 16,
    color: color.textMuted,
  },
  numeric: { fontVariant: ['tabular-nums'] },
});
