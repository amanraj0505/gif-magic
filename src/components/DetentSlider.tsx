import React, { memo, useCallback, useEffect, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { color, spring } from '../theme';
import { hapticGrab, hapticTick } from '../lib/haptics';

const THUMB = 28;

interface Props {
  detents: readonly number[];
  value: number;
  /** Committed on release. */
  onChange: (value: number) => void;
  /** Live detent while dragging (for labels). */
  onPreview?: (value: number) => void;
  accessibilityLabel: string;
  formatValue: (v: number) => string;
}

/**
 * Slider with evenly spaced detents. The thumb follows the finger on the UI thread, ticks when it
 * crosses a detent, and springs onto the nearest detent on release (when the value is committed).
 */
export const DetentSlider = memo(function DetentSliderImpl({
  detents,
  value,
  onChange,
  onPreview,
  accessibilityLabel,
  formatValue,
}: Props) {
  const [width, setWidth] = useState(0);
  const track = useSharedValue(1);
  const x = useSharedValue(0);
  const startX = useSharedValue(0);
  const idx = useSharedValue(Math.max(0, detents.indexOf(value)));
  const dragging = useSharedValue(false);
  const reduceMotion = useReducedMotion();
  const steps = detents.length - 1;

  useEffect(() => {
    const i = Math.max(0, detents.indexOf(value));
    if (!dragging.value) {
      idx.value = i;
      // Use the measured width from React state: reading a shared value on the JS thread right
      // after writing it can return the stale value.
      x.value = steps > 0 ? (i / steps) * Math.max(0, width) : 0;
    }
  }, [value, detents, steps, idx, x, dragging, width]);

  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const w = e.nativeEvent.layout.width - THUMB;
      setWidth(w);
      track.value = Math.max(1, w);
    },
    [track],
  );

  const emitPreview = useCallback(
    (i: number) => onPreview?.(detents[i]),
    [onPreview, detents],
  );
  const commit = useCallback(
    (i: number) => onChange(detents[i]),
    [onChange, detents],
  );

  const pan = usePanGesture({
    minDistance: 0,
    hitSlop: { top: 12, bottom: 12 },
    onBegin: e => {
      'worklet';
      dragging.value = true;
      // Tap-to-jump: start from where the finger landed.
      const target = Math.min(Math.max(e.x - THUMB / 2, 0), track.value);
      startX.value = target;
      x.value = target;
      scheduleOnRN(hapticGrab);
    },
    onUpdate: e => {
      'worklet';
      const nx = Math.min(
        Math.max(startX.value + e.translationX, 0),
        track.value,
      );
      x.value = nx;
      const i = Math.round((nx / track.value) * steps);
      if (i !== idx.value) {
        idx.value = i;
        scheduleOnRN(hapticTick);
        scheduleOnRN(emitPreview, i);
      }
    },
    onFinalize: () => {
      'worklet';
      const i = Math.round((x.value / track.value) * steps);
      idx.value = i;
      const target = (i / steps) * track.value;
      x.value = reduceMotion
        ? target
        : withSpring(target, { ...spring, overshootClamping: true });
      dragging.value = false;
      scheduleOnRN(emitPreview, i);
      scheduleOnRN(commit, i);
    },
  });

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }],
  }));
  const fillStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: track.value > 0 ? x.value / track.value : 0 }],
  }));

  const i = Math.max(0, detents.indexOf(value));
  return (
    <GestureDetector gesture={pan}>
      <View
        style={styles.root}
        onLayout={onLayout}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={{ text: formatValue(value) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={e => {
          const next =
            e.nativeEvent.actionName === 'increment'
              ? Math.min(steps, i + 1)
              : Math.max(0, i - 1);
          if (next !== i) onChange(detents[next]);
        }}
      >
        <View style={styles.track}>
          <Animated.View style={[styles.fill, fillStyle]} />
        </View>
        {width > 0
          ? detents.map((d, k) => (
              <View
                key={d}
                style={[
                  styles.tick,
                  { left: THUMB / 2 + (k / steps) * width - 1 },
                ]}
                pointerEvents="none"
              />
            ))
          : null}
        <Animated.View
          style={[styles.thumb, thumbStyle]}
          pointerEvents="none"
        />
      </View>
    </GestureDetector>
  );
});

const styles = StyleSheet.create({
  root: { height: 44, justifyContent: 'center' },
  track: {
    position: 'absolute',
    left: THUMB / 2,
    right: THUMB / 2,
    height: 4,
    borderRadius: 2,
    backgroundColor: color.surfaceRaised,
    overflow: 'hidden',
  },
  fill: {
    width: '100%',
    height: 4,
    backgroundColor: color.accent,
    transformOrigin: 'left',
  },
  tick: {
    position: 'absolute',
    top: 30,
    width: 2,
    height: 6,
    borderRadius: 1,
    backgroundColor: color.textFaint,
  },
  thumb: {
    position: 'absolute',
    left: 0,
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    backgroundColor: color.accent,
    borderWidth: 4,
    borderColor: color.bg,
  },
});
