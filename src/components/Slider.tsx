import React, { memo, useCallback, useEffect, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { color } from '../theme';
import { hapticGrab } from '../lib/haptics';

const THUMB = 26;

interface Props {
  min: number;
  max: number;
  value: number;
  /** Runs on the UI thread on every move (e.g. to drive a live preview). Must be a worklet. */
  onLive?: (value: number) => void;
  /** Committed on release (JS thread), rounded to [step]. */
  onCommit: (value: number) => void;
  /** JS-thread preview, called only when the stepped value changes (e.g. for a label). */
  onPreview?: (value: number) => void;
  accessibilityLabel: string;
  step?: number;
}

/** Continuous slider; the thumb and any live preview update on the UI thread. */
export const Slider = memo(function SliderImpl({
  min,
  max,
  value,
  onLive,
  onCommit,
  accessibilityLabel,
  step = 0.05,
  onPreview,
}: Props) {
  const [width, setWidth] = useState(0);
  const lastStep = useSharedValue(Number.NaN);
  const track = useSharedValue(1);
  const x = useSharedValue(0);
  const startX = useSharedValue(0);
  const dragging = useSharedValue(false);
  const toX = useCallback(
    (v: number, w: number) => ((v - min) / (max - min)) * w,
    [min, max],
  );

  useEffect(() => {
    if (!dragging.value) x.value = toX(value, Math.max(0, width));
  }, [value, width, toX, x, dragging]);

  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const w = e.nativeEvent.layout.width - THUMB;
      setWidth(w);
      track.value = Math.max(1, w);
    },
    [track],
  );

  const valueAt = (px: number) => {
    'worklet';
    return min + (px / track.value) * (max - min);
  };
  const stepped = (v: number) => {
    'worklet';
    return Math.min(
      max,
      Math.max(min, min + Math.round((v - min) / step) * step),
    );
  };
  const preview = (v: number) => {
    'worklet';
    const s2 = stepped(v);
    if (s2 !== lastStep.value) {
      lastStep.value = s2;
      if (onPreview) scheduleOnRN(onPreview, s2);
    }
  };

  const pan = usePanGesture({
    minDistance: 0,
    hitSlop: { top: 12, bottom: 12 },
    onBegin: e => {
      'worklet';
      dragging.value = true;
      const nx = Math.min(Math.max(e.x - THUMB / 2, 0), track.value);
      startX.value = nx;
      x.value = nx;
      if (onLive) onLive(valueAt(nx));
      preview(valueAt(nx));
      scheduleOnRN(hapticGrab);
    },
    onUpdate: e => {
      'worklet';
      const nx = Math.min(
        Math.max(startX.value + e.translationX, 0),
        track.value,
      );
      x.value = nx;
      if (onLive) onLive(valueAt(nx));
      preview(valueAt(nx));
    },
    onFinalize: () => {
      'worklet';
      if (!dragging.value) return;
      dragging.value = false;
      scheduleOnRN(
        onCommit,
        onPreview ? stepped(valueAt(x.value)) : valueAt(x.value),
      );
    },
  });

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }],
  }));
  const fillStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: x.value / track.value }],
  }));

  return (
    <GestureDetector gesture={pan}>
      <View
        style={styles.root}
        onLayout={onLayout}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={{
          min: 0,
          max: 100,
          now: Math.round(((value - min) / (max - min)) * 100),
        }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={e => {
          const d =
            (max - min) *
            0.1 *
            (e.nativeEvent.actionName === 'increment' ? 1 : -1);
          onCommit(
            Math.min(max, Math.max(min, Math.round((value + d) / step) * step)),
          );
        }}
      >
        <View style={styles.track}>
          <Animated.View style={[styles.fill, fillStyle]} />
        </View>
        <Animated.View
          style={[styles.thumb, thumbStyle]}
          pointerEvents="none"
        />
      </View>
    </GestureDetector>
  );
});

const styles = StyleSheet.create({
  root: { height: 44, justifyContent: 'center', flex: 1 },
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
