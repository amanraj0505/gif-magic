import { useEffect, useState } from 'react';
import { PixelRatio } from 'react-native';
import {
  GifMaker,
  friendlyMessage,
  type ThumbnailResult,
} from '../../native/gifMaker';

export const STRIP_DP = 56;
export const THUMB_COUNT = 10;

const cache = new Map<string, ThumbnailResult>();

/** Whole-video filmstrip thumbnails at the strip's exact pixel height; shared by Trim screen and panel. */
export function useThumbnails(
  uri: string | undefined,
  durationMs: number,
  onError?: (message: string) => void,
) {
  const key = uri ? `${uri}|${durationMs}` : '';
  const [thumbs, setThumbs] = useState<ThumbnailResult | null>(
    () => cache.get(key) ?? null,
  );
  useEffect(() => {
    if (!uri) return;
    const hit = cache.get(key);
    if (hit) {
      setThumbs(hit);
      return;
    }
    let alive = true;
    const heightPx = Math.round(PixelRatio.getPixelSizeForLayoutSize(STRIP_DP));
    const t0 = Date.now();
    GifMaker.getThumbnails(uri, THUMB_COUNT, heightPx, 0, durationMs)
      .then(t => {
        console.info(
          `[perf] filmstrip ${t.uris.length} thumbnails ${Date.now() - t0} ms`,
        );
        cache.set(key, t);
        if (alive) setThumbs(t);
      })
      .catch(e => alive && onError?.(friendlyMessage(e)));
    return () => {
      alive = false;
    };
    // onError identity doesn't matter
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return thumbs;
}
