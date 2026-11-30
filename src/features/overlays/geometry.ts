/**
 * Overlay geometry shared by the preview, the gestures and the export rasterizer — one formula,
 * so what you see is what gets encoded.
 *
 * Layer content is recorded once at REF_FONT_PX, centered on (0, 0). On a frame rect
 * (x, y, w, h) a layer is drawn with: translate(x + l.x·w, y + l.y·h) · rotate(l.rotation) · scale(k),
 * where k = l.scale · h · BASE_FRACTION / REF_FONT_PX (text height ≈ 10 % of the frame at scale 1).
 */
export const REF_FONT_PX = 100;
export const BASE_FRACTION = 0.1;
export const MIN_SCALE = 0.25;
export const MAX_SCALE = 6;

export interface FrameRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayerPose {
  x: number;
  y: number;
  scale: number;
  rotation: number;
}

export interface Placement {
  tx: number;
  ty: number;
  k: number;
  rotation: number;
}

export function placeLayer(l: LayerPose, frame: FrameRect): Placement {
  'worklet';
  return {
    tx: frame.x + l.x * frame.w,
    ty: frame.y + l.y * frame.h,
    k: (l.scale * frame.h * BASE_FRACTION) / REF_FONT_PX,
    rotation: l.rotation,
  };
}

/** Is screen point (px, py) on a layer whose content box is w×h (local units)? `pad` is screen px. */
export function hitsLayer(
  px: number,
  py: number,
  p: Placement,
  w: number,
  h: number,
  pad: number,
): boolean {
  'worklet';
  const dx = px - p.tx;
  const dy = py - p.ty;
  const c = Math.cos(-p.rotation);
  const s = Math.sin(-p.rotation);
  const lx = (dx * c - dy * s) / p.k;
  const ly = (dx * s + dy * c) / p.k;
  const padL = pad / p.k;
  return Math.abs(lx) <= w / 2 + padL && Math.abs(ly) <= h / 2 + padL;
}

/** Screen position of a local point (lx, ly) of a placed layer. */
export function toScreen(
  p: Placement,
  lx: number,
  ly: number,
): { x: number; y: number } {
  'worklet';
  const c = Math.cos(p.rotation);
  const s = Math.sin(p.rotation);
  return {
    x: p.tx + (lx * c - ly * s) * p.k,
    y: p.ty + (lx * s + ly * c) * p.k,
  };
}

export function clampScale(s: number): number {
  'worklet';
  return s < MIN_SCALE ? MIN_SCALE : s > MAX_SCALE ? MAX_SCALE : s;
}

/** Keeps the layer center on the frame (it may hang over the edges). */
export function clampCenter(v: number): number {
  'worklet';
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
