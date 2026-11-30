import {
  formatBytes,
  formatClock,
  formatSeconds,
  frameCount,
  trimReadout,
} from '../format';
import { forwardFrameCount } from '../timeline';

describe('format', () => {
  it('formats clock with tenths', () => {
    expect(formatClock(0)).toBe('00:00.0');
    expect(formatClock(3200)).toBe('00:03.2');
    expect(formatClock(7649)).toBe('00:07.6');
    expect(formatClock(61_050)).toBe('01:01.1');
  });

  it('formats seconds and bytes', () => {
    expect(formatSeconds(4400)).toBe('4.4s');
    expect(formatBytes(2_516_582)).toBe('2.4 MB');
    expect(formatBytes(2048)).toBe('2 KB');
  });

  it('builds the spec trim readout', () => {
    expect(trimReadout(3200, 7600, 1, 15)).toBe(
      '00:03.2 – 00:07.6 · 4.4s · 66 frames @ 15fps',
    );
  });

  it('frameCount matches the timeline implementation', () => {
    for (const [s, e, sp, f] of [
      [0, 5000, 1, 15],
      [250, 4250, 1.5, 25],
      [0, 40, 1, 15],
      [500, 1500, 0.25, 30],
    ]) {
      expect(frameCount(s, e, sp, f)).toBe(forwardFrameCount(s, e, sp, f));
    }
  });
});
