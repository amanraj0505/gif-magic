import { previewHeightFor } from '../previewHeight';

describe('previewHeightFor', () => {
  // S25 Ultra Studio preview box in device px.
  const box = [1048, 1290] as const;

  it('keeps short clips at the original resolution (all frames fit the GPU cache)', () => {
    expect(previewHeightFor(66, 720, 796, ...box)).toBe(796);
    expect(previewHeightFor(66, 1920, 1080, ...box)).toBe(600); // ≈ what the box shows (590)
  });

  it('long clips trade size for on-the-fly decode cost, never below 360', () => {
    expect(previewHeightFor(627, 1080, 1596, ...box)).toBe(600); // 20.9 s @ 30 fps portrait
    expect(previewHeightFor(291, 720, 796, ...box)).toBe(540);
    expect(previewHeightFor(900, 1920, 1080, ...box)).toBe(360);
  });

  it('never upscales a small source', () => {
    expect(previewHeightFor(30, 320, 240, ...box)).toBe(240);
  });
});
