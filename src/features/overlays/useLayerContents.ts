import { useEffect, useMemo, useRef } from 'react';
import type { SkTypefaceFontProvider } from '@shopify/react-native-skia';
import type { OverlayLayer } from '../../store/projectStore';
import { buildLayerContent, type LayerContent } from './content';

/** Key of everything that changes a layer's look (not its pose). */
function contentKey(l: OverlayLayer): string {
  const s = l.style;
  return `${l.kind}|${l.content}|${l.font ?? ''}|${l.color ?? ''}|${
    s ? `${+s.outline}${+s.shadow}${+s.background}` : ''
  }`;
}

/**
 * Pictures for each layer, re-recorded only when the layer's content/style changes (moving,
 * scaling or rotating never re-records). Replaced pictures are disposed.
 */
export function useLayerContents(
  layers: OverlayLayer[],
  fonts: SkTypefaceFontProvider | null,
): Map<string, LayerContent> {
  const cache = useRef(
    new Map<string, { key: string; content: LayerContent }>(),
  );
  const contents = useMemo(() => {
    const out = new Map<string, LayerContent>();
    if (!fonts) return out;
    for (const l of layers) {
      const key = contentKey(l);
      const hit = cache.current.get(l.id);
      if (hit && hit.key === key) {
        out.set(l.id, hit.content);
      } else {
        const content = buildLayerContent(l, fonts);
        if (hit) setTimeout(() => hit.content.picture.dispose(), 250);
        cache.current.set(l.id, { key, content });
        out.set(l.id, content);
      }
    }
    // Drop removed layers.
    for (const [id, entry] of cache.current) {
      if (!out.has(id)) {
        cache.current.delete(id);
        setTimeout(() => entry.content.picture.dispose(), 250);
      }
    }
    return out;
  }, [layers, fonts]);

  useEffect(() => {
    const c = cache.current;
    return () => {
      for (const e of c.values()) e.content.picture.dispose();
      c.clear();
    };
  }, []);
  return contents;
}
