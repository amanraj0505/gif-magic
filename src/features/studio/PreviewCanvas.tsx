import React, { memo, useEffect, useMemo } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import {
  Canvas,
  Group,
  Image as SkiaImage,
  RoundedRect,
  rect,
  rrect,
  type SkImage,
} from '@shopify/react-native-skia';
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { color, radius } from '../../theme';
import { croppedDrawRects } from '../../lib/crop';
import type { CropRectN } from '../../lib/timeline';
import { ICON_STROKE, IconPlay } from '../../components/icons';

/** Corner radius of the video frame in the preview. */
export const PREVIEW_FRAME_RADIUS = radius.md;
const BORDER_W = 1.5;
const BORDER_COLOR = 'rgba(255,255,255,0.16)';

interface Props {
  images: SkImage[] | null;
  /** Forward indices in output order (direction + exclusions applied). */
  order: number[];
  delaysCs: number[];
  loading: boolean;
  width: number;
  height: number;
  srcW: number;
  srcH: number;
  /** Crop applied live (null = full frame). */
  crop: CropRectN | null;
  /** Controlled: taps are handled by the overlay gesture layer above. */
  playing: boolean;
  /** Skia nodes drawn over the frame in the same canvas (text/sticker layers). */
  children?: React.ReactNode;
}

/**
 * Plays the actual GIF frame sequence. The frame index is a shared value advanced on the UI
 * thread by a frame callback using the real per-frame delays; no React renders per frame.
 */
export const PreviewCanvas = memo(function PreviewCanvasImpl({
  images,
  order,
  delaysCs,
  loading,
  width,
  height,
  srcW,
  srcH,
  crop,
  playing,
  children,
}: Props) {
  const imagesSV = useSharedValue<SkImage[]>([]);
  const orderSV = useSharedValue<number[]>([]);
  const delaysSV = useSharedValue<number[]>([]);
  const index = useSharedValue(0);
  const elapsed = useSharedValue(0);
  const playingSV = useSharedValue(true);
  const iconOpacity = useSharedValue(0);

  useEffect(() => {
    imagesSV.value = images ?? [];
  }, [images, imagesSV]);
  useEffect(() => {
    orderSV.value = order;
    delaysSV.value = delaysCs;
    if (index.value >= order.length) index.value = 0;
  }, [order, delaysCs, orderSV, delaysSV, index]);

  useFrameCallback(info => {
    'worklet';
    const n = orderSV.value.length;
    if (!playingSV.value || n === 0) return;
    elapsed.value += info.timeSincePreviousFrame ?? 0;
    let d = (delaysSV.value[index.value] ?? 10) * 10;
    let guard = 0;
    while (elapsed.value >= d && guard < n) {
      elapsed.value -= d;
      index.value = (index.value + 1) % n;
      d = (delaysSV.value[index.value] ?? 10) * 10;
      guard++;
    }
  });

  const frame = useDerivedValue(() => {
    const o = orderSV.value;
    const imgs = imagesSV.value;
    if (o.length === 0 || imgs.length === 0) return null;
    return imgs[o[index.value % o.length]] ?? imgs[0] ?? null;
  });

  useEffect(() => {
    playingSV.value = playing;
    iconOpacity.value = withTiming(playing ? 0 : 1, { duration: 150 });
  }, [playing, playingSV, iconOpacity]);

  // The full frame is drawn scaled/offset inside a clip so the crop region fills the preview,
  // exactly the region the export encodes.
  const draw = useMemo(
    () => croppedDrawRects(width, height, srcW, srcH, crop),
    [width, height, srcW, srcH, crop],
  );
  // Only the video frame is drawn (no container behind it): rounded, with a thin border.
  const clip = useMemo(
    () =>
      rrect(
        rect(draw.clip.x, draw.clip.y, draw.clip.w, draw.clip.h),
        PREVIEW_FRAME_RADIUS,
        PREVIEW_FRAME_RADIUS,
      ),
    [draw],
  );
  const hasFrames = !!images && images.length > 0;
  const c = draw.clip;

  const iconStyle = useAnimatedStyle(() => ({ opacity: iconOpacity.value }));

  return (
    <View
      style={styles.box}
      accessibilityLabel={
        loading && !hasFrames
          ? 'Preview loading'
          : playing
          ? 'Preview playing'
          : 'Preview paused'
      }
    >
      {width > 0 ? (
        <Canvas style={StyleSheet.absoluteFill}>
          {/* Placeholder frame until the first preview frames arrive. */}
          {!hasFrames ? (
            <RoundedRect
              x={c.x}
              y={c.y}
              width={c.w}
              height={c.h}
              r={PREVIEW_FRAME_RADIUS}
              color={color.surface}
            />
          ) : null}
          <Group clip={clip}>
            <SkiaImage
              image={frame}
              x={draw.image.x}
              y={draw.image.y}
              width={draw.image.w}
              height={draw.image.h}
              fit="fill"
            />
            {children}
          </Group>
          <RoundedRect
            x={c.x + BORDER_W / 2}
            y={c.y + BORDER_W / 2}
            width={Math.max(0, c.w - BORDER_W)}
            height={Math.max(0, c.h - BORDER_W)}
            r={PREVIEW_FRAME_RADIUS - BORDER_W / 2}
            color={BORDER_COLOR}
            style="stroke"
            strokeWidth={BORDER_W}
          />
        </Canvas>
      ) : null}
      {loading ? (
        // Centered on the video frame; replaces the play icon while it shows.
        <View
          pointerEvents="none"
          style={[
            styles.spinner,
            { left: c.x + c.w / 2 - 28, top: c.y + c.h / 2 - 28 },
          ]}
        >
          <ActivityIndicator color={color.accent} size="large" />
        </View>
      ) : (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.icon,
            { left: c.x + c.w / 2 - 32, top: c.y + c.h / 2 - 32 },
            iconStyle,
          ]}
        >
          <IconPlay size={28} color={color.text} strokeWidth={ICON_STROKE} />
        </Animated.View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  box: { flex: 1 },
  spinner: {
    position: 'absolute',
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(11,11,15,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: {
    position: 'absolute',
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
