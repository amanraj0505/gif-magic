import {
  centeredCrop,
  containRect,
  cropPixelSize,
  croppedDrawRects,
  moveCrop,
  normalizeCrop,
  pinchCrop,
  resizeCorner,
} from '../crop';

const W = 1920;
const H = 1080;
const px = (r: { w: number; h: number }) => (r.w * W) / (r.h * H);

describe('crop geometry', () => {
  it('centers the largest crop of an aspect', () => {
    const sq = centeredCrop(1, W, H);
    expect(px(sq)).toBeCloseTo(1, 6);
    expect(sq.h).toBe(1);
    expect(sq.x).toBeCloseTo((1 - 1080 / 1920) / 2, 9);
    expect(cropPixelSize(sq, W, H)).toEqual({ width: 1080, height: 1080 });
    const wide = centeredCrop(16 / 9, 1080, 1920); // portrait source, landscape crop
    expect(wide.w).toBe(1);
    expect((wide.w * 1080) / (wide.h * 1920)).toBeCloseTo(16 / 9, 6);
    expect(centeredCrop(null, W, H)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it('treats the full frame as no crop', () => {
    expect(normalizeCrop({ x: 0, y: 0, w: 1, h: 1 })).toBeNull();
    expect(normalizeCrop({ x: 0.1, y: 0, w: 0.5, h: 1 })).not.toBeNull();
  });

  it('moves inside the frame only', () => {
    expect(moveCrop({ x: 0.5, y: 0.5, w: 0.4, h: 0.4 }, 0.5, -1)).toEqual({
      x: 0.6,
      y: 0,
      w: 0.4,
      h: 0.4,
    });
  });

  it('resizes a free corner with the opposite corner fixed', () => {
    const r = resizeCorner(
      { x: 0.2, y: 0.2, w: 0.4, h: 0.4 },
      3,
      0.1,
      0.05,
      null,
      W,
      H,
    );
    expect(r.x).toBeCloseTo(0.2, 9);
    expect(r.y).toBeCloseTo(0.2, 9);
    expect(r.w).toBeCloseTo(0.5, 9);
    expect(r.h).toBeCloseTo(0.45, 9);
    const tl = resizeCorner(
      { x: 0.2, y: 0.2, w: 0.4, h: 0.4 },
      0,
      -0.5,
      -0.5,
      null,
      W,
      H,
    );
    expect(tl.x).toBeCloseTo(0, 9); // clamped at the frame edge
    expect(tl.x + tl.w).toBeCloseTo(0.6, 9);
  });

  it('keeps the aspect when locked, and stays inside the frame', () => {
    const start = centeredCrop(1, W, H);
    for (const corner of [0, 1, 2, 3]) {
      const r = resizeCorner(start, corner, 0.3, 0.2, 1, W, H);
      expect(px(r)).toBeCloseTo(1, 6);
      expect(r.x).toBeGreaterThanOrEqual(-1e-9);
      expect(r.y).toBeGreaterThanOrEqual(-1e-9);
      expect(r.x + r.w).toBeLessThanOrEqual(1 + 1e-9);
      expect(r.y + r.h).toBeLessThanOrEqual(1 + 1e-9);
    }
    const tiny = resizeCorner(start, 3, -5, -5, 1, W, H);
    expect(tiny.w * W).toBeCloseTo(64, 6);
  });

  it('pinches around the center, preserving aspect and bounds', () => {
    const start = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
    const zoomIn = pinchCrop(start, 2, W, H);
    expect(zoomIn.w).toBeCloseTo(0.25, 9);
    expect(zoomIn.x + zoomIn.w / 2).toBeCloseTo(0.5, 9);
    const zoomOut = pinchCrop(start, 0.1, W, H);
    expect(Math.max(zoomOut.w, zoomOut.h)).toBeCloseTo(1, 9);
    expect(zoomOut.w / zoomOut.h).toBeCloseTo(1, 9);
  });

  it('fits content and maps the crop onto the preview', () => {
    expect(containRect(400, 300, 16 / 9)).toEqual({
      x: 0,
      y: 37.5,
      w: 400,
      h: 225,
    });
    const { clip, image } = croppedDrawRects(400, 400, W, H, {
      x: 0.25,
      y: 0,
      w: 0.5,
      h: 1,
    });
    // The crop (960x1080) fills a contain rect; the full image is drawn so the crop lands on it.
    expect(clip.h).toBe(400);
    expect(clip.w).toBeCloseTo(400 * (960 / 1080), 6);
    expect(image.w).toBeCloseTo(clip.w / 0.5, 6);
    expect(image.x + 0.25 * image.w).toBeCloseTo(clip.x, 6);
  });
});
