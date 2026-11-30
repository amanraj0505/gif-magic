import React, { memo, useCallback, useEffect, useState } from 'react';
import {
  Image,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { color, radius } from '../theme';
import { trimReadout } from '../lib/format';
import { hapticGrab, hapticTick } from '../lib/haptics';

const HANDLE = 12; // visual width (dp)
const SNAP_PX = 10;

export interface FilmstripProps {
  thumbs: { uris: string[] } | null;
  durationMs: number;
  startMs: number;
  endMs: number;
  /** Longest selection allowed; unlimited when omitted. */
  maxSelectionMs?: number;
  minSelectionMs?: number;
  height?: number;
  speed: number;
  fps: number;
  /** Selection committed (gesture end). */
  onChange: (startMs: number, endMs: number) => void;
  /** While dragging a handle: the time under it. */
  onScrub?: (ms: number) => void;
  onScrubEnd?: () => void;
  /** User tried to exceed maxSelectionMs. */
  onLimit?: () => void;
  /** Playback position to draw as a line (ms), or -1 to hide. */
  playheadMs?: SharedValue<number>;
  showReadout?: boolean;
}

/**
 * Filmstrip with two trim handles. All drag visuals (handles, dimming, border, readout) run on
 * the UI thread via shared values; the store is only written on gesture end.
 */
export const Filmstrip = memo(function FilmstripImpl(props: FilmstripProps) {
  const {
    thumbs,
    durationMs,
    startMs,
    endMs,
    maxSelectionMs = Infinity,
    minSelectionMs = 200,
    height = 56,
    speed,
    fps,
    onChange,
    onScrub,
    onScrubEnd,
    onLimit,
    playheadMs,
    showReadout = true,
  } = props;
  const [width, setWidth] = useState(0);
  const trackW = useSharedValue(1);
  const start = useSharedValue(startMs);
  const end = useSharedValue(endMs);
  const dragging = useSharedValue(0);
  const origin = useSharedValue(0);
  const lastSecond = useSharedValue(-1);
  const limitHit = useSharedValue(false);
  const lastStart = useSharedValue(startMs);
  const lastEnd = useSharedValue(endMs);
  // Readout text is React state in an isolated child, updated only when the 0.1 s-snapped value
  // changes. (UI-thread-driven TextInput text was lost when a frozen screen came back.)
  const [live, setLiveState] = useState({ startMs, endMs });
  const setLive = useCallback(
    (s: number, e: number) => setLiveState({ startMs: s, endMs: e }),
    [],
  );

  // Follow external changes (e.g. undo) when not dragging.
  useEffect(() => {
    if (dragging.value === 0) {
      start.value = startMs;
      end.value = endMs;
      setLiveState({ startMs, endMs });
    }
  }, [startMs, endMs, start, end, dragging]);

  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const w = e.nativeEvent.layout.width;
      setWidth(w);
      trackW.value = Math.max(1, w - HANDLE * 2);
    },
    [trackW],
  );

  const dur = Math.max(1, durationMs);

  const makeHandle = (which: 'start' | 'end') => ({
    minDistance: 0,
    hitSlop: { left: 16, right: 16, top: 12, bottom: 12 },
    onBegin: () => {
      'worklet';
      dragging.value = which === 'start' ? 1 : 2;
      origin.value = which === 'start' ? start.value : end.value;
      lastSecond.value = Math.floor(
        (which === 'start' ? start.value : end.value) / 1000,
      );
      limitHit.value = false;
      scheduleOnRN(hapticGrab);
    },
    onUpdate: (e: { translationX: number }) => {
      'worklet';
      const msPerPx = dur / trackW.value;
      // 0.1 s grid: matches the readout precision, so its time and frame count always agree.
      let t = Math.round((origin.value + e.translationX * msPerPx) / 100) * 100;
      if (which === 'start') {
        const lo = Math.max(0, end.value - maxSelectionMs);
        if (t < lo && lo > 0 && !limitHit.value) {
          limitHit.value = true;
          if (onLimit) scheduleOnRN(onLimit);
        }
        t = Math.min(Math.max(t, lo), end.value - minSelectionMs);
        if (t < SNAP_PX * msPerPx) t = Math.max(0, lo); // snap to video start
        start.value = t;
      } else {
        const hi = Math.min(dur, start.value + maxSelectionMs);
        if (t > hi && hi < dur && !limitHit.value) {
          limitHit.value = true;
          if (onLimit) scheduleOnRN(onLimit);
        }
        t = Math.max(Math.min(t, hi), start.value + minSelectionMs);
        if (dur - t < SNAP_PX * msPerPx) t = Math.min(dur, hi); // snap to video end
        end.value = t;
      }
      if (t !== (which === 'start' ? lastStart.value : lastEnd.value)) {
        if (which === 'start') lastStart.value = t;
        else lastEnd.value = t;
        scheduleOnRN(setLive, Math.round(start.value), Math.round(end.value));
      }
      const sec = Math.floor(t / 1000);
      if (sec !== lastSecond.value) {
        lastSecond.value = sec;
        scheduleOnRN(hapticTick);
      }
      if (onScrub) scheduleOnRN(onScrub, t);
    },
    onFinalize: () => {
      'worklet';
      if (dragging.value === 0) return;
      dragging.value = 0;
      scheduleOnRN(onChange, Math.round(start.value), Math.round(end.value));
      if (onScrubEnd) scheduleOnRN(onScrubEnd);
    },
  });

  const startPan = usePanGesture(makeHandle('start'));
  const endPan = usePanGesture(makeHandle('end'));

  const startX = useDerivedValue(
    () => HANDLE + (start.value / dur) * trackW.value,
  );
  const endX = useDerivedValue(() => HANDLE + (end.value / dur) * trackW.value);

  // Transforms only (no width/left animation): no layout pass per gesture frame.
  // Each dim layer is track-wide and slid so its inner edge sits on a handle; the strip clips it.
  const leftDim = useAnimatedStyle(() => ({
    transform: [{ translateX: startX.value - HANDLE - trackW.value }],
  }));
  const rightDim = useAnimatedStyle(() => ({
    transform: [{ translateX: endX.value - HANDLE }],
  }));
  const frame = useAnimatedStyle(() => ({
    transform: [
      { translateX: startX.value - HANDLE },
      { scaleX: Math.max(0.0001, (endX.value - startX.value) / trackW.value) },
    ],
  }));
  const startHandle = useAnimatedStyle(() => ({
    transform: [
      { translateX: startX.value - HANDLE },
      { scaleY: dragging.value === 1 ? 1.08 : 1 },
    ],
  }));
  const endHandle = useAnimatedStyle(() => ({
    transform: [
      { translateX: endX.value },
      { scaleY: dragging.value === 2 ? 1.08 : 1 },
    ],
  }));
  const playhead = useAnimatedStyle(() => {
    const p = playheadMs ? playheadMs.value : -1;
    const visible = p >= 0 && dragging.value === 0;
    return {
      opacity: visible ? 1 : 0,
      transform: [
        { translateX: HANDLE + (Math.max(0, p) / dur) * trackW.value - 1 },
      ],
    };
  });

  const uris = thumbs?.uris ?? [];
  const tileW =
    width > 0 && uris.length > 0 ? (width - HANDLE * 2) / uris.length : 0;

  return (
    <View>
      <View style={[styles.strip, { height }]} onLayout={onLayout}>
        <View style={[styles.thumbs, { left: HANDLE, right: HANDLE }]}>
          {uris.map(u => (
            <Image
              key={u}
              source={{ uri: u }}
              style={{ width: tileW, height }}
              resizeMode="cover"
              fadeDuration={0}
            />
          ))}
        </View>
        <View
          style={[styles.clip, { left: HANDLE, right: HANDLE }]}
          pointerEvents="none"
        >
          <Animated.View style={[styles.layer, leftDim]} />
          <Animated.View style={[styles.layer, rightDim]} />
          <Animated.View style={[styles.frameLine, styles.frameTop, frame]} />
          <Animated.View
            style={[styles.frameLine, styles.frameBottom, frame]}
          />
        </View>
        <Animated.View
          style={[styles.playhead, playhead]}
          pointerEvents="none"
        />
        <GestureDetector gesture={startPan}>
          <Animated.View
            style={[styles.handle, styles.handleStart, startHandle]}
            accessibilityRole="adjustable"
            accessibilityLabel="Trim start"
          >
            <View style={styles.grip} />
          </Animated.View>
        </GestureDetector>
        <GestureDetector gesture={endPan}>
          <Animated.View
            style={[styles.handle, styles.handleEnd, endHandle]}
            accessibilityRole="adjustable"
            accessibilityLabel="Trim end"
          >
            <View style={styles.grip} />
          </Animated.View>
        </GestureDetector>
      </View>
      {showReadout ? (
        <Readout
          startMs={live.startMs}
          endMs={live.endMs}
          speed={speed}
          fps={fps}
        />
      ) : null}
    </View>
  );
});

const Readout = memo(function ReadoutImpl(p: {
  startMs: number;
  endMs: number;
  speed: number;
  fps: number;
}) {
  return (
    <Text style={styles.readout} accessibilityLiveRegion="polite">
      {trimReadout(p.startMs, p.endMs, p.speed, p.fps)}
    </Text>
  );
});

const styles = StyleSheet.create({
  strip: { width: '100%', justifyContent: 'center' },
  thumbs: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    flexDirection: 'row',
    overflow: 'hidden',
    borderRadius: 6,
    backgroundColor: color.surfaceRaised,
  },
  clip: { position: 'absolute', top: 0, bottom: 0, overflow: 'hidden' },
  layer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: '100%',
    backgroundColor: color.dimOverlay,
  },
  frameLine: {
    position: 'absolute',
    left: 0,
    width: '100%',
    height: 2,
    backgroundColor: color.accent,
    transformOrigin: 'left',
  },
  frameTop: { top: 0 },
  frameBottom: { bottom: 0 },
  playhead: {
    position: 'absolute',
    top: -4,
    bottom: -4,
    left: 0,
    width: 2,
    borderRadius: 1,
    backgroundColor: color.text,
  },
  handle: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: HANDLE,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handleStart: {
    borderTopLeftRadius: radius.sm,
    borderBottomLeftRadius: radius.sm,
  },
  handleEnd: {
    borderTopRightRadius: radius.sm,
    borderBottomRightRadius: radius.sm,
  },
  grip: {
    width: 2,
    height: 16,
    borderRadius: 1,
    backgroundColor: color.accentInk,
    opacity: 0.6,
  },
  readout: {
    marginTop: 12,
    textAlign: 'center',
    color: color.textMuted,
    fontFamily: 'Inter-Medium',
    fontSize: 14,
    lineHeight: 20,
    fontVariant: ['tabular-nums'],
  },
});
