/** "00:03.2" — minutes:seconds.tenths (tabular-friendly). */
export function formatClock(ms: number): string {
  'worklet';
  const t = Math.max(0, Math.round(ms / 100)); // tenths
  const tenths = t % 10;
  const totalSec = Math.floor(t / 10);
  const sec = totalSec % 60;
  const min = Math.floor(totalSec / 60);
  return `${min < 10 ? '0' : ''}${min}:${sec < 10 ? '0' : ''}${sec}.${tenths}`;
}

/** "4.4s" */
export function formatSeconds(ms: number): string {
  'worklet';
  return `${(Math.round(ms / 100) / 10).toFixed(1)}s`;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/** Worklet-safe forward frame count (mirrors timeline.forwardFrameCount). */
export function frameCount(
  startMs: number,
  endMs: number,
  speed: number,
  fps: number,
): number {
  'worklet';
  const span = endMs - startMs;
  if (span <= 0) return 1;
  const n = Math.floor(((span / speed) * fps) / 1000 + 1e-9);
  return n < 1 ? 1 : n;
}

/** "00:03.2 – 00:07.6 · 4.4s · 66 frames @ 15fps" */
export function trimReadout(
  startMs: number,
  endMs: number,
  speed: number,
  fps: number,
): string {
  'worklet';
  const n = frameCount(startMs, endMs, speed, fps);
  return `${formatClock(startMs)} – ${formatClock(endMs)} · ${formatSeconds(
    endMs - startMs,
  )} · ${n} frames @ ${fps}fps`;
}
