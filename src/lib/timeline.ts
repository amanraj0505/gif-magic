/**
 * Pure timeline derivation. Mirrors android/.../gifmaker/Timeline.kt exactly; both are tested
 * against fixtures/timeline.json. Keep them in sync.
 */
export type Direction = 'forward' | 'reverse' | 'boomerang';

export interface CropRectN {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ProjectSpec {
  sourceUri: string;
  sourceDurationMs: number;
  sourceWidth: number; // after rotation metadata applied
  sourceHeight: number;
  trim: { startMs: number; endMs: number };
  crop: CropRectN | null; // normalized 0..1 of source
  speed: number; // 0.25..4
  direction: Direction;
  fps: number; // output fps
  excludedFrames: number[]; // indices into the forward frame list
  overlayPngPath: string | null;
}

export interface TimelinePlan {
  forwardTimesMs: number[];
  outputOrder: number[];
  delaysCs: number[];
  totalCs: number;
}

const EPS = 1e-9;

export function forwardFrameCount(
  startMs: number,
  endMs: number,
  speed: number,
  fps: number,
): number {
  const span = endMs - startMs;
  if (span <= 0) return 1;
  const n = Math.floor(((span / speed) * fps) / 1000 + EPS);
  return n < 1 ? 1 : n;
}

export function forwardTimeMs(
  startMs: number,
  index: number,
  speed: number,
  fps: number,
): number {
  return startMs + index * (1000 / fps) * speed;
}

export function outputOrder(
  forwardCount: number,
  excluded: readonly number[],
  direction: Direction,
): number[] {
  const isExcluded = new Uint8Array(forwardCount);
  for (const e of excluded) if (e >= 0 && e < forwardCount) isExcluded[e] = 1;
  let list: number[] = [];
  for (let i = 0; i < forwardCount; i++) if (!isExcluded[i]) list.push(i);
  // Never produce an empty GIF: if everything is excluded, keep the first frame.
  if (list.length === 0) list = [0];
  switch (direction) {
    case 'forward':
      return list;
    case 'reverse':
      return list.slice().reverse();
    case 'boomerang': {
      const inner = list.length > 2 ? list.slice(1, -1).reverse() : [];
      return list.concat(inner);
    }
  }
}

/** Centisecond delays with accumulated rounding (e.g. 15 fps -> 7,6,7,7,6,7...). Never below 2 cs. */
export function delaysCs(count: number, fps: number): number[] {
  const out = new Array<number>(count);
  const per = 100 / fps;
  let prev = 0;
  for (let k = 0; k < count; k++) {
    const next = Math.floor((k + 1) * per + 0.5);
    const d = next - prev;
    out[k] = d < 2 ? 2 : d;
    prev = next;
  }
  return out;
}

export function planTimeline(
  startMs: number,
  endMs: number,
  speed: number,
  fps: number,
  excluded: readonly number[],
  direction: Direction,
): TimelinePlan {
  const n = forwardFrameCount(startMs, endMs, speed, fps);
  const forwardTimesMs = new Array<number>(n);
  for (let i = 0; i < n; i++)
    forwardTimesMs[i] = forwardTimeMs(startMs, i, speed, fps);
  const order = outputOrder(n, excluded, direction);
  const delays = delaysCs(order.length, fps);
  let total = 0;
  for (const d of delays) total += d;
  return {
    forwardTimesMs,
    outputOrder: order,
    delaysCs: delays,
    totalCs: total,
  };
}

export function planForSpec(spec: ProjectSpec): TimelinePlan {
  return planTimeline(
    spec.trim.startMs,
    spec.trim.endMs,
    spec.speed,
    spec.fps,
    spec.excludedFrames,
    spec.direction,
  );
}
