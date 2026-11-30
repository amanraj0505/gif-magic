/**
 * Crop geometry. Crops are normalized (0..1) to the display-oriented source; aspect ratios are in
 * pixels (w / h). Functions marked 'worklet' run inside gesture handlers on the UI thread.
 */
import type { CropRectN } from './timeline';
import type { AspectId } from '../store/projectStore';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const ASPECTS: readonly {
  id: AspectId;
  label: string;
  ratio: number | null;
}[] = [
  { id: 'free', label: 'Free', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '3:4', label: '3:4', ratio: 3 / 4 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '3:2', label: '3:2', ratio: 3 / 2 },
];

export function aspectRatioOf(id: AspectId): number | null {
  return ASPECTS.find(a => a.id === id)?.ratio ?? null;
}

/** Smallest crop side, in source pixels. */
export const MIN_CROP_PX = 64;

const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 };

/** Largest centered crop with pixel aspect `ratio` (null = full frame). */
export function centeredCrop(
  ratio: number | null,
  srcW: number,
  srcH: number,
): Rect {
  if (ratio == null) return FULL;
  const src = srcW / srcH;
  if (ratio > src) {
    const h = src / ratio;
    return { x: 0, y: (1 - h) / 2, w: 1, h };
  }
  const w = ratio / src;
  return { x: (1 - w) / 2, y: 0, w, h: 1 };
}

/** Normalized crop → null when it is (practically) the whole frame. */
export function normalizeCrop(r: Rect): CropRectN | null {
  'worklet';
  const eps = 1e-4;
  if (r.x < eps && r.y < eps && r.w > 1 - eps && r.h > 1 - eps) return null;
  return { x: r.x, y: r.y, w: r.w, h: r.h };
}

export function cropPixelSize(
  crop: CropRectN | null,
  srcW: number,
  srcH: number,
): { width: number; height: number } {
  const c = crop ?? FULL;
  return { width: Math.round(c.w * srcW), height: Math.round(c.h * srcH) };
}

/** Rect of content with `aspect` fitted ("contain") and centered in a box. */
export function containRect(boxW: number, boxH: number, aspect: number): Rect {
  'worklet';
  if (boxW <= 0 || boxH <= 0) return { x: 0, y: 0, w: 0, h: 0 };
  if (boxW / boxH > aspect) {
    const w = boxH * aspect;
    return { x: (boxW - w) / 2, y: 0, w, h: boxH };
  }
  const h = boxW / aspect;
  return { x: 0, y: (boxH - h) / 2, w: boxW, h };
}

/**
 * Where to draw the full frame so that the crop fills a "contain" rect in the box.
 * Returns the clip (crop area on screen) and the full-image rect.
 */
export function croppedDrawRects(
  boxW: number,
  boxH: number,
  srcW: number,
  srcH: number,
  crop: CropRectN | null,
) {
  const c = crop ?? FULL;
  const clip = containRect(boxW, boxH, (c.w * srcW) / (c.h * srcH));
  const fw = clip.w / c.w;
  const fh = clip.h / c.h;
  return {
    clip,
    image: { x: clip.x - c.x * fw, y: clip.y - c.y * fh, w: fw, h: fh },
  };
}

function clamp(v: number, lo: number, hi: number): number {
  'worklet';
  return v < lo ? lo : v > hi ? hi : v;
}

/** Moves a crop by a normalized delta, keeping it inside the frame. */
export function moveCrop(r: Rect, dx: number, dy: number): Rect {
  'worklet';
  return {
    x: clamp(r.x + dx, 0, 1 - r.w),
    y: clamp(r.y + dy, 0, 1 - r.h),
    w: r.w,
    h: r.h,
  };
}

/**
 * Drags one corner (0 = top-left, 1 = top-right, 2 = bottom-left, 3 = bottom-right) by a
 * normalized delta; the opposite corner stays put. With `ratio` the pixel aspect is preserved.
 */
export function resizeCorner(
  r: Rect,
  corner: number,
  dx: number,
  dy: number,
  ratio: number | null,
  srcW: number,
  srcH: number,
): Rect {
  'worklet';
  const right = corner === 1 || corner === 3;
  const bottom = corner === 2 || corner === 3;
  // Anchor (fixed corner) and room available from it, all in pixels.
  const ax = (right ? r.x : r.x + r.w) * srcW;
  const ay = (bottom ? r.y : r.y + r.h) * srcH;
  const roomW = right ? srcW - ax : ax;
  const roomH = bottom ? srcH - ay : ay;
  let w = r.w * srcW + (right ? dx : -dx) * srcW;
  let h = r.h * srcH + (bottom ? dy : -dy) * srcH;
  const min = Math.min(MIN_CROP_PX, srcW, srcH);
  if (ratio == null) {
    w = clamp(w, min, roomW);
    h = clamp(h, min, roomH);
  } else {
    // Follow whichever axis the finger moved further along, then fit the room.
    const fromW = w;
    const fromH = h * ratio;
    w =
      Math.abs(fromW - r.w * srcW) >= Math.abs(fromH - r.w * srcW)
        ? fromW
        : fromH;
    const minW = ratio >= 1 ? min * ratio : min;
    w = clamp(w, minW, Math.min(roomW, roomH * ratio));
    h = w / ratio;
  }
  const x = right ? ax : ax - w;
  const y = bottom ? ay : ay - h;
  return { x: x / srcW, y: y / srcH, w: w / srcW, h: h / srcH };
}

/** Pinch: scale > 1 zooms in (smaller crop) around the crop's center; aspect is preserved. */
export function pinchCrop(
  r: Rect,
  scale: number,
  srcW: number,
  srcH: number,
): Rect {
  'worklet';
  const s = scale > 0.01 ? scale : 0.01;
  let w = r.w / s;
  let h = r.h / s;
  // Keep inside the frame (shrink both to preserve aspect) and above the minimum size.
  const over = Math.max(w, h, 1);
  if (over > 1) {
    w /= over;
    h /= over;
  }
  const minScale = Math.max(
    Math.min(MIN_CROP_PX, srcW) / (w * srcW),
    Math.min(MIN_CROP_PX, srcH) / (h * srcH),
    1,
  );
  w *= minScale;
  h *= minScale;
  if (w > 1 || h > 1) {
    const k = Math.max(w, h);
    w /= k;
    h /= k;
  }
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  return {
    x: clamp(cx - w / 2, 0, 1 - w),
    y: clamp(cy - h / 2, 0, 1 - h),
    w,
    h,
  };
}
