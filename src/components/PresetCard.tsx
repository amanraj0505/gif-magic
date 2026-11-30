import React, { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { color, font, radius } from '../theme';

export const PresetCard = memo(function PresetCardImpl(props: {
  title: string;
  subtitle: string;
  selected: boolean;
  disabled?: boolean;
  badge?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={`${props.title}, ${props.subtitle}`}
      accessibilityState={{
        selected: props.selected,
        disabled: !!props.disabled,
      }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.card,
        props.selected && styles.selected,
        props.disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.head}>
        <Text style={[styles.title, props.selected && styles.titleSelected]}>
          {props.title}
        </Text>
        {props.badge ? <Text style={styles.badge}>{props.badge}</Text> : null}
      </View>
      <Text style={styles.subtitle} numberOfLines={2}>
        {props.subtitle}
      </Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  card: {
    flex: 1,
    minHeight: 84,
    borderRadius: radius.md,
    padding: 12,
    backgroundColor: color.surfaceRaised,
    borderWidth: 1.5,
    borderColor: 'transparent',
    gap: 4,
  },
  selected: { borderColor: color.accent },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.85 },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontFamily: font.semibold,
    fontSize: 16,
    lineHeight: 22,
    color: color.text,
  },
  titleSelected: { color: color.accent },
  badge: { fontFamily: font.medium, fontSize: 11, color: color.textMuted },
  subtitle: {
    fontFamily: font.regular,
    fontSize: 12,
    lineHeight: 16,
    color: color.textMuted,
  },
});
