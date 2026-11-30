import React, { memo, useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import {
  ICON_STROKE,
  IconArrowLeft,
  IconArrowRight,
  IconBoomerang,
} from '../../components/icons';
import { hapticTick } from '../../lib/haptics';
import type { Direction } from '../../lib/timeline';
import { useProjectStore } from '../../store/projectStore';
import { color, font, radius } from '../../theme';

const OPTIONS: readonly {
  id: Direction;
  label: string;
  icon: typeof IconArrowRight;
  travel: number[];
}[] = [
  { id: 'forward', label: 'Forward', icon: IconArrowRight, travel: [0, 4] },
  { id: 'reverse', label: 'Reverse', icon: IconArrowLeft, travel: [0, -4] },
  { id: 'boomerang', label: 'Boomerang', icon: IconBoomerang, travel: [-4, 4] },
];

/** Selected option's icon drifts in its direction (boomerang: back and forth). */
const DirectionIcon = memo(function DirectionIconImpl(props: {
  icon: typeof IconArrowRight;
  active: boolean;
  travel: number[];
}) {
  const t = useSharedValue(0);
  const reduceMotion = useReducedMotion();
  const [a, b] = props.travel;
  useEffect(() => {
    if (props.active && !reduceMotion) {
      t.value = a;
      t.value = withRepeat(
        withSequence(
          withTiming(b, { duration: 420 }),
          withTiming(a, { duration: 420 }),
        ),
        -1,
      );
    } else {
      cancelAnimation(t);
      t.value = withTiming(0, { duration: 150 });
    }
  }, [props.active, reduceMotion, a, b, t]);
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: t.value }],
  }));
  const Icon = props.icon;
  return (
    <Animated.View style={style}>
      <Icon
        size={22}
        color={props.active ? color.accentInk : color.text}
        strokeWidth={ICON_STROKE}
      />
    </Animated.View>
  );
});

export const DirectionPanel = memo(function DirectionPanelImpl() {
  const direction = useProjectStore(s => s.direction);
  const setDirection = useProjectStore(s => s.setDirection);
  return (
    <View
      style={styles.row}
      accessibilityRole="radiogroup"
      accessibilityLabel="Direction"
    >
      {OPTIONS.map(o => {
        const active = o.id === direction;
        return (
          <Pressable
            key={o.id}
            accessibilityRole="radio"
            accessibilityLabel={o.label}
            accessibilityState={{ selected: active }}
            onPress={() => {
              if (!active) {
                hapticTick();
                setDirection(o.id);
              }
            }}
            style={[styles.option, active && styles.active]}
          >
            <DirectionIcon icon={o.icon} active={active} travel={o.travel} />
            <Text style={[styles.label, active && styles.labelActive]}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8 },
  option: {
    flex: 1,
    minHeight: 72,
    borderRadius: radius.md,
    backgroundColor: color.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  active: { backgroundColor: color.accent },
  label: { fontFamily: font.medium, fontSize: 13, color: color.text },
  labelActive: { color: color.accentInk, fontFamily: font.semibold },
});
