import React, { memo, useCallback, useEffect, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { color, font, radius, spring } from '../theme';
import { hapticTick } from '../lib/haptics';

interface Option<T> {
  value: T;
  label: string;
  accessibilityLabel?: string;
  disabled?: boolean;
}

interface Props<T> {
  options: readonly Option<T>[];
  value: T;
  onChange: (value: T) => void;
  accessibilityLabel: string;
}

/** surfaceRaised track with an accent thumb that springs between segments (UI thread). */
function SegmentedControlInner<T extends string | number>({
  options,
  value,
  onChange,
  accessibilityLabel,
}: Props<T>) {
  const [width, setWidth] = useState(0);
  const index = Math.max(
    0,
    options.findIndex(o => o.value === value),
  );
  const segment = options.length > 0 ? width / options.length : 0;
  const x = useSharedValue(0);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const target = index * segment;
    x.value =
      reduceMotion || segment === 0 ? target : withSpring(target, spring);
  }, [index, segment, reduceMotion, x]);

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }],
  }));
  const onLayout = useCallback(
    (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width - 8),
    [],
  );

  return (
    <View
      style={styles.track}
      onLayout={onLayout}
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
    >
      {segment > 0 ? (
        <Animated.View style={[styles.thumb, { width: segment }, thumbStyle]} />
      ) : null}
      {options.map(o => {
        const selected = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            accessibilityRole="radio"
            accessibilityLabel={o.accessibilityLabel ?? o.label}
            accessibilityState={{ selected, disabled: !!o.disabled }}
            disabled={o.disabled}
            onPress={() => {
              if (!selected) {
                hapticTick();
                onChange(o.value);
              }
            }}
            style={styles.segment}
          >
            <Text
              style={[
                styles.label,
                selected && styles.labelSelected,
                o.disabled && styles.labelDisabled,
              ]}
              numberOfLines={1}
            >
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export const SegmentedControl = memo(
  SegmentedControlInner,
) as typeof SegmentedControlInner;

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    backgroundColor: color.surfaceRaised,
    borderRadius: radius.pill,
    padding: 4,
    minHeight: 44,
  },
  thumb: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
  },
  segment: {
    flex: 1,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontFamily: font.medium,
    fontSize: 14,
    color: color.text,
    fontVariant: ['tabular-nums'],
  },
  labelSelected: { color: color.accentInk, fontFamily: font.semibold },
  labelDisabled: { color: color.textFaint },
});
