import fixtures from '../../../../fixtures/output_size.json';
import { effectiveFps, outputSize, presetById } from '../presets';

/** Same fixtures as android/.../OutputSizeTest.kt — overlay PNGs must be exactly the encoder's size. */
describe('outputSize (shared fixtures)', () => {
  for (const f of fixtures) {
    it(`${f.sourceW}x${f.sourceH} ${JSON.stringify(f.crop)} @${
      f.requestedWidth
    }`, () => {
      const crop = f.crop
        ? { x: f.crop[0], y: f.crop[1], w: f.crop[2], h: f.crop[3] }
        : null;
      const r = outputSize(f.sourceW, f.sourceH, crop, f.requestedWidth);
      expect([r.width, r.height]).toEqual(f.expected);
    });
  }
});

describe('presets', () => {
  it('caps fps only for the sticker preset', () => {
    expect(effectiveFps(15, presetById('sticker'))).toBe(12);
    expect(effectiveFps(10, presetById('sticker'))).toBe(10);
    expect(effectiveFps(30, presetById('hd'))).toBe(30);
  });
  it('original keeps the source size, or the crop when cropped', () => {
    const w = presetById('original').width;
    expect(outputSize(1920, 1080, null, w)).toEqual({
      width: 1920,
      height: 1080,
    });
    expect(
      outputSize(1920, 1080, { x: 0, y: 0, w: 0.5, h: 1 }, w),
    ).toEqual({ width: 960, height: 1080 });
    expect(mp4OutputSize(3840, 2160, null, w)).toEqual({
      width: 3840,
      height: 2160,
    });
  });
});

import {
  loopCountFor,
  mp4Bitrate,
  mp4OutputSize,
  resolveGif,
  DEFAULT_CUSTOM,
} from '../presets';

describe('export settings resolution', () => {
  const base = {
    preset: 'chat' as const,
    dither: true,
    loopCount: 0,
    custom: DEFAULT_CUSTOM,
  };

  it('resolves presets with the project fps (sticker caps at 12)', () => {
    expect(resolveGif(15, base)).toEqual({
      width: 480,
      fps: 15,
      colors: 128,
      dither: true,
      loopCount: 0,
    });
    expect(resolveGif(15, { ...base, preset: 'sticker' })).toMatchObject({
      width: 240,
      fps: 12,
      colors: 64,
    });
  });

  it('resolves Custom, keeping project fps when fps is null', () => {
    const custom = {
      width: 640,
      fps: null,
      colors: 32 as const,
      dither: false,
      loop: { kind: 'times' as const, n: 3 },
    };
    expect(resolveGif(20, { ...base, preset: 'custom', custom })).toEqual({
      width: 640,
      fps: 20,
      colors: 32,
      dither: false,
      loopCount: 3,
    });
    expect(
      resolveGif(20, {
        ...base,
        preset: 'custom',
        custom: { ...custom, fps: 10 },
      }).fps,
    ).toBe(10);
  });

  it('maps loop settings to the native loop count', () => {
    expect(loopCountFor({ kind: 'forever' })).toBe(0);
    expect(loopCountFor({ kind: 'once' })).toBe(1);
    expect(loopCountFor({ kind: 'times', n: 4 })).toBe(4);
  });

  it('keeps MP4 frames even and bitrate in range', () => {
    expect(
      mp4OutputSize(
        1920,
        1080,
        { x: 0.1, y: 0.1, w: 0.4270833333, h: 0.5 },
        720,
      ),
    ).toEqual({ width: 720, height: 474 });
    const s = mp4OutputSize(1080, 1920, null, 481);
    expect(s.width % 2).toBe(0);
    expect(s.height % 2).toBe(0);
    expect(mp4Bitrate(720, 404, 30, 'medium')).toBe(
      Math.round(720 * 404 * 30 * 0.12),
    );
    expect(mp4Bitrate(160, 90, 5, 'low')).toBe(500_000);
    expect(mp4Bitrate(1920, 1080, 60, 'high')).toBe(20_000_000);
  });
});
