import React, { memo, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { Canvas, Circle, Path, Rect, Skia } from '@shopify/react-native-skia';
import {
  GestureDetector,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
} from 'react-native-gesture-handler';
import { useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import {
  moveCrop,
  normalizeCrop,
  pinchCrop,
  resizeCorner,
  type Rect as R,
} from '../../lib/crop';
import { hapticGrab } from '../../lib/haptics';
import type { CropRectN } from '../../lib/timeline';
import { color } from '../../theme';

const CORNER_HIT = 28; // dp radius around a corner that grabs it

interface Props {
  width: number;
  height: number;
  /** Where the full frame is drawn inside the overlay. */
  image: R;
  srcW: number;
  srcH: number;
  crop: CropRectN | null;
  /** Pixel aspect lock, or null for free. */
  ratio: number | null;
  onChange: (crop: CropRectN | null) => void;
  onLive: (widthPx: number, heightPx: number) => void;
}

/**
 * Crop box over the full-frame preview: drag a corner to resize (aspect-locked unless Free), drag
 * inside to move, pinch to zoom. Everything is drawn by Skia from shared values on the UI thread;
 * the store is written once per gesture.
 */
export const CropOverlay = memo(function CropOverlayImpl({
  width,
  height,
  image,
  srcW,
  srcH,
  crop,
  ratio,
  onChange,
  onLive,
}: Props) {
  const x = useSharedValue(crop?.x ?? 0);
  const y = useSharedValue(crop?.y ?? 0);
  const w = useSharedValue(crop?.w ?? 1);
  const h = useSharedValue(crop?.h ?? 1);
  const mode = useSharedValue(-1); // -1 none, 0..3 corner, 4 move
  const start = useSharedValue<R>({ x: 0, y: 0, w: 1, h: 1 });
  const active = useSharedValue(false);
  const lastW = useSharedValue(0);
  const lastH = useSharedValue(0);

  // Follow store changes (aspect chips, reset, undo) when not dragging.
  useEffect(() => {
    if (!active.value) {
      x.value = crop?.x ?? 0;
      y.value = crop?.y ?? 0;
      w.value = crop?.w ?? 1;
      h.value = crop?.h ?? 1;
    }
  }, [crop, x, y, w, h, active]);

  const ix = image.x;
  const iy = image.y;
  const iw = image.w;
  const ih = image.h;

  const setRect = (r: R) => {
    'worklet';
    x.value = r.x;
    y.value = r.y;
    w.value = r.w;
    h.value = r.h;
    const pw = Math.round(r.w * srcW);
    const ph = Math.round(r.h * srcH);
    if (pw !== lastW.value || ph !== lastH.value) {
      lastW.value = pw;
      lastH.value = ph;
      scheduleOnRN(onLive, pw, ph);
    }
  };
  const commit = () => {
    'worklet';
    if (!active.value) return;
    active.value = false;
    scheduleOnRN(
      onChange,
      normalizeCrop({ x: x.value, y: y.value, w: w.value, h: h.value }),
    );
  };

  const pan = usePanGesture({
    minDistance: 2,
    maxPointers: 1,
    onBegin: e => {
      'worklet';
      const bx = ix + x.value * iw;
      const by = iy + y.value * ih;
      const bw = w.value * iw;
      const bh = h.value * ih;
      const corners = [
        [bx, by],
        [bx + bw, by],
        [bx, by + bh],
        [bx + bw, by + bh],
      ];
      let m = -1;
      for (let i = 0; i < 4; i++) {
        const dx = e.x - corners[i][0];
        const dy = e.y - corners[i][1];
        if (dx * dx + dy * dy <= CORNER_HIT * CORNER_HIT) {
          m = i;
          break;
        }
      }
      if (m < 0 && e.x >= bx && e.x <= bx + bw && e.y >= by && e.y <= by + bh)
        m = 4;
      mode.value = m;
      start.value = { x: x.value, y: y.value, w: w.value, h: h.value };
      if (m >= 0) {
        active.value = true;
        lastW.value = 0;
        lastH.value = 0;
        scheduleOnRN(hapticGrab);
      }
    },
    onUpdate: e => {
      'worklet';
      const m = mode.value;
      if (m < 0 || iw <= 0 || ih <= 0) return;
      const dx = e.translationX / iw;
      const dy = e.translationY / ih;
      setRect(
        m === 4
          ? moveCrop(start.value, dx, dy)
          : resizeCorner(start.value, m, dx, dy, ratio, srcW, srcH),
      );
    },
    onFinalize: () => {
      'worklet';
      commit();
    },
  });

  const pinch = usePinchGesture({
    onBegin: () => {
      'worklet';
      start.value = { x: x.value, y: y.value, w: w.value, h: h.value };
      active.value = true;
    },
    onUpdate: e => {
      'worklet';
      setRect(pinchCrop(start.value, e.scale, srcW, srcH));
    },
    onFinalize: () => {
      'worklet';
      commit();
    },
  });

  const gesture = useSimultaneousGestures(pan, pinch);

  // Screen-space box.
  const box = useDerivedValue(() => ({
    x: ix + x.value * iw,
    y: iy + y.value * ih,
    width: w.value * iw,
    height: h.value * ih,
  }));
  const dimTop = useDerivedValue(() => ({
    x: ix,
    y: iy,
    width: iw,
    height: Math.max(0, box.value.y - iy),
  }));
  const dimBottom = useDerivedValue(() => {
    const b = box.value;
    return {
      x: ix,
      y: b.y + b.height,
      width: iw,
      height: Math.max(0, iy + ih - b.y - b.height),
    };
  });
  const dimLeft = useDerivedValue(() => {
    const b = box.value;
    return { x: ix, y: b.y, width: Math.max(0, b.x - ix), height: b.height };
  });
  const dimRight = useDerivedValue(() => {
    const b = box.value;
    return {
      x: b.x + b.width,
      y: b.y,
      width: Math.max(0, ix + iw - b.x - b.width),
      height: b.height,
    };
  });
  // Rule-of-thirds guides as one path, rebuilt on the UI thread as the box moves.
  const thirds = useDerivedValue(() => {
    const bx = box.value;
    const p = Skia.PathBuilder.Make();
    for (let k = 1; k <= 2; k++) {
      p.moveTo(bx.x + (bx.width * k) / 3, bx.y).lineTo(
        bx.x + (bx.width * k) / 3,
        bx.y + bx.height,
      );
      p.moveTo(bx.x, bx.y + (bx.height * k) / 3).lineTo(
        bx.x + bx.width,
        bx.y + (bx.height * k) / 3,
      );
    }
    return p.detach();
  });
  const cx0 = useDerivedValue(() => box.value.x);
  const cy0 = useDerivedValue(() => box.value.y);
  const cx1 = useDerivedValue(() => box.value.x + box.value.width);
  const cy1 = useDerivedValue(() => box.value.y + box.value.height);

  return (
    <GestureDetector gesture={gesture}>
      <View
        style={[StyleSheet.absoluteFill, { width, height }]}
        accessibilityLabel="Crop box. Drag corners to resize, drag inside to move, pinch to zoom."
      >
        <Canvas style={StyleSheet.absoluteFill}>
          <Rect rect={dimTop} color={color.dimOverlay} />
          <Rect rect={dimBottom} color={color.dimOverlay} />
          <Rect rect={dimLeft} color={color.dimOverlay} />
          <Rect rect={dimRight} color={color.dimOverlay} />
          <Path
            path={thirds}
            color="rgba(255,255,255,0.35)"
            style="stroke"
            strokeWidth={1}
          />
          <Rect
            rect={box}
            color={color.accent}
            style="stroke"
            strokeWidth={2}
          />
          <Circle cx={cx0} cy={cy0} r={7} color={color.accent} />
          <Circle cx={cx1} cy={cy0} r={7} color={color.accent} />
          <Circle cx={cx0} cy={cy1} r={7} color={color.accent} />
          <Circle cx={cx1} cy={cy1} r={7} color={color.accent} />
        </Canvas>
      </View>
    </GestureDetector>
  );
});
