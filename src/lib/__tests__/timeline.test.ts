import fixtures from '../../../fixtures/timeline.json';
import {
  delaysCs,
  outputOrder,
  planTimeline,
  type Direction,
} from '../timeline';

/** Same fixtures as android/app/src/test/.../TimelineTest.kt. */
describe('timeline (shared fixtures)', () => {
  for (const c of fixtures) {
    it(c.name, () => {
      const plan = planTimeline(
        c.startMs,
        c.endMs,
        c.speed,
        c.fps,
        c.excludedFrames,
        c.direction as Direction,
      );
      expect(plan.forwardTimesMs.length).toBe(c.expected.forwardCount);
      plan.forwardTimesMs.forEach((t, i) =>
        expect(t).toBeCloseTo(c.expected.forwardTimesMs[i], 9),
      );
      expect(plan.outputOrder).toEqual(c.expected.outputOrder);
      expect(plan.delaysCs).toEqual(c.expected.delaysCs);
      expect(plan.totalCs).toBe(c.expected.totalCs);
    });
  }
});

describe('timeline helpers', () => {
  it('keeps total duration for every fps preset', () => {
    for (const fps of [5, 10, 12, 15, 20, 25, 30]) {
      const d = delaysCs(fps * 7, fps);
      expect(d.reduce((a, b) => a + b, 0)).toBe(700);
      expect(Math.min(...d)).toBeGreaterThanOrEqual(2);
    }
  });

  it('builds boomerang without repeating the ends', () => {
    expect(outputOrder(4, [], 'boomerang')).toEqual([0, 1, 2, 3, 2, 1]);
    expect(outputOrder(1, [], 'boomerang')).toEqual([0]);
  });
});
