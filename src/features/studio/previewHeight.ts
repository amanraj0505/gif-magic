/** Most distinct preview frames per request. Matches the native grid cap (FramePreviewer.MAX_UNIQUE). */
export const MAX_UNIQUE_FRAMES = 450;
/**
 * Decoded preview pixels that stay resident in Skia's GPU cache (~190 MB of textures; Skia's
 * default budget is 256 MB). Within it every frame decodes once, then plays from the cache.
 */
const GPU_CACHE_PX = 48_000_000;
/**
 * Beyond the cache, frames decode on the UI thread as they're drawn (~20 ms per megapixel on an
 * S25 Ultra, incl. upload). 0.3 MP keeps that at ~6 ms, so playback stays smooth.
 */
const DECODE_PX = 300_000;
/** Native `getFramePreviews` limit. */
const MAX_HEIGHT_PX = 1080;
/** Fixed heights (stable native cache keys) for sizes below the source's own. */
const STEPS = [360, 432, 480, 540, 600, 720, 900, 1080];

/**
 * Preview frame height in px: the source's own resolution when the clip's frames fit in the GPU
 * cache (short clips), otherwise small enough to decode on the fly. Never more than the preview
 * box shows (device px), never above the source.
 *
 * Preview SkImages are deferred (Skia keeps the JPEG bytes and decodes on draw), so CPU memory is
 * JPEG bytes; the costs that scale with size are GPU cache and decode time.
 */
export function previewHeightFor(
  frameCount: number,
  srcW: number,
  srcH: number,
  boxWpx: number,
  boxHpx: number,
): number {
  const aspect = srcW / Math.max(1, srcH);
  const shown = Math.min(boxHpx, boxWpx / aspect);
  const unique = Math.max(1, Math.min(frameCount, MAX_UNIQUE_FRAMES));
  const perFrame = Math.max(GPU_CACHE_PX / unique, DECODE_PX);
  const budget = Math.sqrt(perFrame / aspect);
  const want = Math.min(srcH, shown, budget, MAX_HEIGHT_PX);
  if (want >= srcH * 0.97) return 2 * Math.round(srcH / 2); // original resolution
  let h = Math.min(STEPS[0], srcH);
  for (const step of STEPS) if (step <= want * 1.02 && step <= srcH) h = step;
  return h;
}
