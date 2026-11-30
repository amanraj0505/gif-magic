import React, { memo } from 'react';
import {
  DashPathEffect,
  Group,
  Picture,
  Rect,
  rect,
  type SkPicture,
} from '@shopify/react-native-skia';
import { useDerivedValue, type SharedValue } from 'react-native-reanimated';
import { color } from '../../theme';
import { placeLayer, type FrameRect, type LayerPose } from './geometry';

export interface PoseEntry extends LayerPose {
  id: string;
  /** Content box (local units). */
  w: number;
  h: number;
}

const LayerNode = memo(function LayerNodeImpl(props: {
  index: number;
  picture: SkPicture;
  poses: SharedValue<PoseEntry[]>;
  selected: SharedValue<number>;
  frame: FrameRect;
}) {
  const { index, poses, frame, selected } = props;
  const outer = useDerivedValue(() => {
    const e = poses.value[index];
    if (!e) return [{ translateX: -10000 }];
    const p = placeLayer(e, frame);
    return [{ translateX: p.tx }, { translateY: p.ty }, { rotate: p.rotation }];
  });
  const inner = useDerivedValue(() => {
    const e = poses.value[index];
    const k = e ? placeLayer(e, frame).k : 1;
    return [{ scale: k }];
  });
  // Selection box in screen units (so its stroke doesn't scale with the layer).
  const box = useDerivedValue(() => {
    const e = poses.value[index];
    if (!e || selected.value !== index) return rect(0, 0, 0, 0);
    const k = placeLayer(e, frame).k;
    const pad = 6;
    return rect(
      (-e.w / 2) * k - pad,
      (-e.h / 2) * k - pad,
      e.w * k + pad * 2,
      e.h * k + pad * 2,
    );
  });
  return (
    <Group transform={outer}>
      <Group transform={inner}>
        <Picture picture={props.picture} />
      </Group>
      <Rect rect={box} color={color.accent} style="stroke" strokeWidth={1.5}>
        <DashPathEffect intervals={[6, 4]} />
      </Rect>
    </Group>
  );
});

/**
 * Text/sticker layers, clipped to the output frame. Drawn inside the preview's own canvas (not
 * a second canvas on top): every drag frame re-renders the canvas from inside touch handling,
 * and a second transparent canvas (an extra TextureView render + swap + composite) made layer
 * drags miss frames at 120 Hz. Poses live in one shared value so gestures move layers on the UI
 * thread without React renders.
 */
export const OverlayLayers = memo(function OverlayLayersImpl(props: {
  ids: string[];
  pictures: Map<string, SkPicture>;
  poses: SharedValue<PoseEntry[]>;
  selected: SharedValue<number>;
  frame: FrameRect;
}) {
  const { frame } = props;
  return (
    <Group clip={rect(frame.x, frame.y, frame.w, frame.h)}>
      {props.ids.map((id, i) => {
        const pic = props.pictures.get(id);
        return pic ? (
          <LayerNode
            key={id}
            index={i}
            picture={pic}
            poses={props.poses}
            selected={props.selected}
            frame={frame}
          />
        ) : null;
      })}
    </Group>
  );
});
