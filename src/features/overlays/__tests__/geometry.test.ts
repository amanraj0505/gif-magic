import {
  BASE_FRACTION,
  REF_FONT_PX,
  clampScale,
  hitsLayer,
  placeLayer,
  toScreen,
} from '../geometry';

describe('overlay geometry', () => {
  const frame = { x: 10, y: 20, w: 400, h: 300 };

  it('places layers relative to the frame with height-relative scale', () => {
    const p = placeLayer({ x: 0.5, y: 0.25, scale: 2, rotation: 0.3 }, frame);
    expect(p.tx).toBe(210);
    expect(p.ty).toBe(95);
    expect(p.k).toBeCloseTo((2 * 300 * BASE_FRACTION) / REF_FONT_PX, 12);
    expect(p.rotation).toBe(0.3);
  });

  it('is resolution independent: same pose, scaled frame → scaled placement', () => {
    const pose = { x: 0.3, y: 0.7, scale: 1.4, rotation: -0.5 };
    const a = placeLayer(pose, { x: 0, y: 0, w: 480, h: 270 });
    const b = placeLayer(pose, { x: 0, y: 0, w: 240, h: 135 });
    expect(a.tx).toBeCloseTo(b.tx * 2, 9);
    expect(a.ty).toBeCloseTo(b.ty * 2, 9);
    expect(a.k).toBeCloseTo(b.k * 2, 12);
  });

  it('hit-tests rotated boxes', () => {
    const p = placeLayer(
      { x: 0.5, y: 0.5, scale: 1, rotation: Math.PI / 2 },
      { x: 0, y: 0, w: 1000, h: 1000 },
    );
    // k = 1; a 200x40 box rotated 90° is 40 wide and 200 tall on screen.
    expect(hitsLayer(500, 590, p, 200, 40, 0)).toBe(true);
    expect(hitsLayer(590, 500, p, 200, 40, 0)).toBe(false);
    expect(hitsLayer(525, 500, p, 200, 40, 6)).toBe(true); // within padding
  });

  it('maps local corners to the screen', () => {
    const p = placeLayer(
      { x: 0.5, y: 0.5, scale: 1, rotation: Math.PI },
      { x: 0, y: 0, w: 1000, h: 1000 },
    );
    const c = toScreen(p, 100, 20);
    expect(c.x).toBeCloseTo(400, 9);
    expect(c.y).toBeCloseTo(480, 9);
  });

  it('clamps scale', () => {
    expect(clampScale(0.01)).toBe(0.25);
    expect(clampScale(100)).toBe(6);
  });
});
