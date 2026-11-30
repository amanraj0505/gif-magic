import React, { memo } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { HIT, color, font, radius } from '../theme';
import { ICON_STROKE } from './icons';

type IconComponent = React.ComponentType<{
  size?: number;
  color?: string;
  strokeWidth?: number;
}>;

interface ButtonProps {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary';
  icon?: IconComponent;
  disabled?: boolean;
  loading?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
}

/** Primary = accent pill with dark text; secondary = surfaceRaised pill. */
export const Button = memo(function ButtonImpl({
  title,
  onPress,
  variant = 'primary',
  icon: Icon,
  disabled,
  loading,
  compact,
  style,
  accessibilityHint,
}: ButtonProps) {
  const primary = variant === 'primary';
  const fg = primary ? color.accentInk : color.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled, busy: !!loading }}
      disabled={disabled || loading}
      onPress={onPress}
      hitSlop={compact ? 6 : 0}
      style={({ pressed }) => [
        styles.base,
        compact ? styles.compact : styles.regular,
        primary ? styles.primary : styles.secondary,
        pressed && styles.pressed,
        disabled && styles.disabled,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={styles.row}>
          {Icon ? (
            <Icon
              size={compact ? 16 : 20}
              color={fg}
              strokeWidth={ICON_STROKE}
            />
          ) : null}
          <Text
            style={[styles.text, compact && styles.textCompact, { color: fg }]}
            numberOfLines={1}
          >
            {title}
          </Text>
        </View>
      )}
    </Pressable>
  );
});

interface IconButtonProps {
  icon: IconComponent;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: 'raised' | 'plain';
}

/** 40dp circle with a 44dp hit area. */
export const IconButton = memo(function IconButtonImpl({
  icon: Icon,
  label,
  onPress,
  disabled,
  tone = 'raised',
}: IconButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={(HIT - 40) / 2}
      style={({ pressed }) => [
        styles.icon,
        tone === 'raised' && styles.iconRaised,
        pressed && styles.pressed,
        disabled && styles.disabledIcon,
      ]}
    >
      <Icon size={20} color={color.text} strokeWidth={ICON_STROKE} />
    </Pressable>
  );
});

const styles = StyleSheet.create({
  base: {
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  regular: { minHeight: 52, paddingHorizontal: 24 },
  compact: { minHeight: 36, paddingHorizontal: 16 },
  primary: { backgroundColor: color.accent },
  secondary: { backgroundColor: color.surfaceRaised },
  pressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },
  disabled: { opacity: 0.4 },
  disabledIcon: { opacity: 0.3 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  text: { fontFamily: font.semibold, fontSize: 16, lineHeight: 22 },
  textCompact: { fontSize: 14, lineHeight: 20 },
  icon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconRaised: { backgroundColor: color.surfaceRaised },
});
