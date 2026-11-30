import React, { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ICON_STROKE, IconReset } from '../../components/icons';
import { color, font } from '../../theme';

/** Title + value on the left, optional Reset on the right. */
export const PanelHeader = memo(function PanelHeaderImpl(props: {
  title: string;
  value?: string;
  onReset?: () => void;
  resetDisabled?: boolean;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.left}>
        <Text style={styles.title}>{props.title}</Text>
        {props.value ? <Text style={styles.value}>{props.value}</Text> : null}
      </View>
      {props.onReset ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Reset ${props.title.toLowerCase()}`}
          accessibilityState={{ disabled: !!props.resetDisabled }}
          disabled={props.resetDisabled}
          onPress={props.onReset}
          hitSlop={10}
          style={[styles.reset, props.resetDisabled && styles.disabled]}
        >
          <IconReset size={14} color={color.text} strokeWidth={ICON_STROKE} />
          <Text style={styles.resetText}>Reset</Text>
        </Pressable>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 28,
  },
  left: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  title: {
    fontFamily: font.semibold,
    fontSize: 16,
    lineHeight: 22,
    color: color.text,
  },
  value: {
    fontFamily: font.medium,
    fontSize: 14,
    color: color.textMuted,
    fontVariant: ['tabular-nums'],
  },
  reset: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 32,
    paddingHorizontal: 4,
  },
  resetText: { fontFamily: font.medium, fontSize: 14, color: color.text },
  disabled: { opacity: 0.35 },
});
