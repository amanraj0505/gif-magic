import React, { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import {
  GestureDetector,
  usePanGesture,
  usePinchGesture,
  useRotationGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { ICON_STROKE, IconTrash } from '../../components/icons';
import { hapticGrab } from '../../lib/haptics';
import { color } from '../../theme';
import {
  clampCenter,
  clampScale,
  hitsLayer,
  placeLayer,
  toScreen,
  type FrameRect,
} from './geometry';
import type { PoseEntry } from './OverlayCanvas';

const HIT_PAD = 14;

interface Props {
  poses: SharedValue<PoseEntry[]>;
  selected: SharedValue<number>;
  frame: FrameRect;
  onSelect: (index: number) => void;
  onTapEmpty: () => void;
  onCommit: (
    index: number,
    pose: { x: number; y: number; scale: number; rotation: number },
  ) => void;
  onDelete: () => void;
}

/**
 * Tap to select, drag to move, pinch to scale, two-finger rotate — all on the UI thread against
 * the shared poses. One store commit per finished gesture (one undo step).
 */
export const OverlayGestures = memo(function OverlayGesturesImpl({
  poses,
  selected,
  frame,
  onSelect,
  onTapEmpty,
  onCommit,
  onDelete,
}: Props) {
  const active = useSharedValue(-1);
  const running = useSharedValue(0);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const startScale = useSharedValue(1);
  const startRot = useSharedValue(0);

  const hitTest = (x: number, y: number): number => {
    'worklet';
    const list = poses.value;
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      if (hitsLayer(x, y, placeLayer(e, frame), e.w, e.h, HIT_PAD)) return i;
    }
    return -1;
  };

  const update = (i: number, patch: Partial<PoseEntry>) => {
    'worklet';
    const list = poses.value.slice();
    list[i] = { ...list[i], ...patch };
    poses.value = list;
  };

  const begin = (x: number, y: number): boolean => {
    'worklet';
    if (running.value === 0) {
      let i = hitTest(x, y);
      if (i < 0) i = selected.value; // two-finger gestures may start off the layer
      if (i < 0 || i >= poses.value.length) return false;
      active.value = i;
      const e = poses.value[i];
      startX.value = e.x;
      startY.value = e.y;
      startScale.value = e.scale;
      startRot.value = e.rotation;
      if (selected.value !== i) {
        selected.value = i;
        scheduleOnRN(onSelect, i);
      }
      scheduleOnRN(hapticGrab);
    }
    running.value += 1;
    return true;
  };

  const end = () => {
    'worklet';
    if (running.value <= 0) return;
    running.value -= 1;
    if (running.value === 0 && active.value >= 0) {
      const i = active.value;
      const e = poses.value[i];
      active.value = -1;
      if (e)
        scheduleOnRN(onCommit, i, {
          x: e.x,
          y: e.y,
          scale: e.scale,
          rotation: e.rotation,
        });
    }
  };

  const began = useSharedValue({ pan: false, pinch: false, rot: false });

  const pan = usePanGesture({
    maxPointers: 1,
    minDistance: 4,
    onBegin: e => {
      'worklet';
      began.value = {
        ...began.value,
        pan: begin(e.x, e.y) && hitTest(e.x, e.y) >= 0,
      };
      if (!began.value.pan) end();
    },
    onUpdate: e => {
      'worklet';
      if (!began.value.pan || active.value < 0) return;
      update(active.value, {
        x: clampCenter(startX.value + e.translationX / frame.w),
        y: clampCenter(startY.value + e.translationY / frame.h),
      });
    },
    onFinalize: () => {
      'worklet';
      if (began.value.pan) {
        began.value = { ...began.value, pan: false };
        end();
      }
    },
  });

  // Focal/anchor points only exist once the gesture activates (RNGH v3).
  const pinch = usePinchGesture({
    onActivate: e => {
      'worklet';
      began.value = { ...began.value, pinch: begin(e.focalX, e.focalY) };
    },
    onUpdate: e => {
      'worklet';
      if (!began.value.pinch || active.value < 0) return;
      update(active.value, { scale: clampScale(startScale.value * e.scale) });
    },
    onFinalize: () => {
      'worklet';
      if (began.value.pinch) {
        began.value = { ...began.value, pinch: false };
        end();
      }
    },
  });

  const rotate = useRotationGesture({
    onActivate: e => {
      'worklet';
      began.value = { ...began.value, rot: begin(e.anchorX, e.anchorY) };
    },
    onUpdate: e => {
      'worklet';
      if (!began.value.rot || active.value < 0) return;
      update(active.value, { rotation: startRot.value + e.rotation });
    },
    onFinalize: () => {
      'worklet';
      if (began.value.rot) {
        began.value = { ...began.value, rot: false };
        end();
      }
    },
  });

  const tap = useTapGesture({
    onActivate: e => {
      'worklet';
      const i = hitTest(e.x, e.y);
      if (i >= 0) {
        selected.value = i;
        scheduleOnRN(onSelect, i);
      } else {
        scheduleOnRN(onTapEmpty);
      }
    },
  });

  const gesture = useSimultaneousGestures(pan, pinch, rotate, tap);

  // Trash button pinned to the selected layer's top-right corner.
  const trashStyle = useAnimatedStyle(() => {
    // Hidden while a layer is being manipulated. Only a primitive is returned so the style stays
    // shallow-equal across drag frames and Reanimated skips the view update (each one was a
    // shadow-tree commit inside touch handling: ~15% janky frames at 120 Hz on a drag).
    if (active.value >= 0) return { opacity: 0 };
    const i = selected.value;
    const e = i >= 0 ? poses.value[i] : undefined;
    if (!e)
      return {
        opacity: 0,
        transform: [{ translateX: -1000 }, { translateY: -1000 }],
      };
    const p = placeLayer(e, frame);
    const c = toScreen(p, e.w / 2 + 6 / p.k, -e.h / 2 - 6 / p.k);
    return {
      opacity: 1,
      transform: [{ translateX: c.x - 18 }, { translateY: c.y - 18 }],
    };
  });

  return (
    <View style={StyleSheet.absoluteFill}>
      <GestureDetector gesture={gesture}>
        <View
          style={StyleSheet.absoluteFill}
          accessibilityLabel="Overlay layers. Tap to select, drag to move, pinch to resize, twist to rotate."
        />
      </GestureDetector>
      <Animated.View style={[styles.trash, trashStyle]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Delete layer"
          onPress={onDelete}
          hitSlop={6}
          style={styles.trashBtn}
        >
          <IconTrash size={16} color={color.text} strokeWidth={ICON_STROKE} />
        </Pressable>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  trash: { position: 'absolute', left: 0, top: 0 },
  trashBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: color.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
