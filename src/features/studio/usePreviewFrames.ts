import { useEffect, useRef, useState } from 'react';
import { Skia, type SkImage } from '@shopify/react-native-skia';
import {
  GifMaker,
  friendlyMessage,
  isCancelled,
  newJobId,
} from '../../native/gifMaker';
import type { ProjectSpec } from '../../lib/timeline';
import { MAX_UNIQUE_FRAMES } from './previewHeight';

const DEBOUNCE_MS = 150;
/** JPEG files read concurrently. */
const LOAD_BATCH = 12;
/** Publish partial results this often so the preview starts playing before all frames decode. */
const PUBLISH_EVERY = 96;
export interface PreviewFrames {
  /** One entry per forward frame (entries may share an image when the clip exceeds the cap). */
  images: SkImage[];
  /** JPEG path per forward frame (for the Frames panel thumbnails). */
  paths: string[];
  /** Cache key the images belong to. */
  key: string;
  complete: boolean;
}

const yieldToEventLoop = () => new Promise<void>(r => setTimeout(r, 0));

/** Full-length frame list where frames not decoded yet show the nearest earlier decoded one. */
function fill(paths: string[], decoded: Map<string, SkImage>): SkImage[] {
  const out: SkImage[] = new Array(paths.length);
  let last: SkImage | undefined = decoded.values().next().value;
  for (let i = 0; i < paths.length; i++) {
    const img = decoded.get(paths[i]);
    if (img) last = img;
    out[i] = (img ?? last) as SkImage;
  }
  return out;
}

/**
 * Native preview frames for the current (source, trim, speed, fps). Debounced; every request has
 * an id and only the latest result is applied. JPEGs are decoded to SkImages in small batches so
 * the JS thread never blocks for long, and partial results are published so playback starts
 * early. Direction/excluded frames don't affect this (reorder only, done by the caller).
 */
export function usePreviewFrames(
  spec: ProjectSpec | null,
  /** Called once per failed request with a user-facing message (e.g. the source was deleted). */
  onError: ((message: string) => void) | undefined,
  /** Frame height in px (see previewHeightFor); 0 = not laid out yet (no request). */
  heightPx: number,
): {
  frames: PreviewFrames | null;
  loading: boolean;
} {
  const [frames, setFrames] = useState<PreviewFrames | null>(null);
  const [loading, setLoading] = useState(false);
  const latest = useRef<string | null>(null);
  const current = useRef<PreviewFrames | null>(null);
  // Decoded images by file path. Native maps every fps/speed onto the same grid files, so
  // switching fps reuses these instead of decoding again.
  const cache = useRef(new Map<string, SkImage>());

  const key =
    spec && heightPx > 0
      ? `${spec.sourceUri}|${spec.trim.startMs}|${spec.trim.endMs}|${spec.speed}|${spec.fps}|${heightPx}`
      : '';

  useEffect(() => {
    if (!spec || !key) return;
    if (current.current?.key === key && current.current.complete) return;
    setLoading(true);
    const requestedAt = Date.now();
    const timer = setTimeout(async () => {
      const requestId = newJobId('preview');
      latest.current = requestId;
      let paths: string[] = [];
      const publish = (complete: boolean) => {
        const next: PreviewFrames = {
          images: fill(paths, cache.current),
          paths,
          key,
          complete,
        };
        current.current = next;
        setFrames(next);
      };
      try {
        const nativeStart = Date.now();
        paths = await GifMaker.getFramePreviews(requestId, spec, heightPx);
        const nativeMs = Date.now() - nativeStart;
        if (latest.current !== requestId) return;
        const unique = Array.from(new Set(paths));
        const missing = unique.filter(p => !cache.current.has(p));
        if (missing.length < unique.length) publish(false); // cached frames show immediately
        // Read the JPEGs in parallel batches (each read is async native I/O); images are deferred,
        // so creating them is cheap and decoding happens on draw.
        let published = 0;
        for (let i = 0; i < missing.length; i += LOAD_BATCH) {
          const batch = missing.slice(i, i + LOAD_BATCH);
          const datas = await Promise.all(batch.map(p => Skia.Data.fromURI(p)));
          if (latest.current !== requestId) {
            datas.forEach(d => d.dispose());
            return;
          }
          datas.forEach((data, j) => {
            const img = Skia.Image.MakeImageFromEncoded(data);
            // Drop our ref to the bytes now (the deferred image keeps its own): Hermes doesn't
            // see native memory, so waiting for GC leaked ~3 MB of JPEG data per Studio visit.
            data.dispose();
            if (img) cache.current.set(batch[j], img);
          });
          const loaded = Math.min(i + LOAD_BATCH, missing.length);
          if (published === 0 || loaded - published >= PUBLISH_EVERY) {
            publish(false);
            if (published === 0) setLoading(false);
            published = loaded;
          }
          await yieldToEventLoop();
        }
        if (cache.current.size === 0) return;
        publish(true);
        setLoading(false);
        // LRU: mark this request's images as most recent, then evict beyond the memory cap
        // (after the UI thread has switched to the new list).
        for (const p of unique) {
          const img = cache.current.get(p);
          if (img) {
            cache.current.delete(p);
            cache.current.set(p, img);
          }
        }
        const keep = new Set(unique);
        setTimeout(() => {
          if (latest.current !== requestId) return;
          for (const [path, img] of cache.current) {
            if (cache.current.size <= MAX_UNIQUE_FRAMES) break;
            if (!keep.has(path)) {
              img.dispose();
              cache.current.delete(path);
            }
          }
        }, 250);
        console.info(
          `[perf] preview ${paths.length} frames @${heightPx}px (${
            missing.length
          } decoded) ready ${
            Date.now() - requestedAt
          } ms (debounce ${DEBOUNCE_MS}, native ${nativeMs})`,
        );
      } catch (e) {
        if (latest.current === requestId) {
          if (!isCancelled(e)) {
            console.warn('preview failed', e);
            onError?.(friendlyMessage(e));
          }
          setLoading(false);
        }
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // spec fields beyond the key don't affect previews
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    const images = cache.current;
    return () => {
      latest.current = null;
      current.current = null;
      setTimeout(() => {
        console.info(`[perf] preview cache disposed ${images.size} images`);
        for (const img of images.values()) img.dispose();
        images.clear();
      }, 250);
    };
  }, []);

  return { frames, loading };
}
