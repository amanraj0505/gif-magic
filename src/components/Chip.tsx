import React, { memo } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { color, font, radius } from '../theme';

export const Chip = memo(function ChipImpl(props: {
  label: string;
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{
        selected: props.selected,
        disabled: !!props.disabled,
      }}
      accessibilityLabel={props.label}
      disabled={props.disabled}
      onPress={props.onPress}
      style={[
        styles.chip,
        props.selected && styles.selected,
        props.disabled && styles.disabled,
      ]}
    >
      <Text style={[styles.text, props.selected && styles.textSelected]}>
        {props.label}
      </Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  chip: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: color.surfaceRaised,
    justifyContent: 'center',
  },
  selected: { backgroundColor: color.accent },
  disabled: { opacity: 0.4 },
  text: { fontFamily: font.medium, fontSize: 14, color: color.text },
  textSelected: { color: color.accentInk },
});
