import { useEffect, useState } from 'react';
import {
  Skia,
  loadData,
  type SkTypefaceFontProvider,
} from '@shopify/react-native-skia';
import { FONT_SOURCES } from './content';

let provider: SkTypefaceFontProvider | null = null;
let loading: Promise<SkTypefaceFontProvider> | null = null;

/**
 * Loads the four overlay fonts into one Skia font provider, once per app process. (Skia's
 * `useFonts` re-loads them on every mount and never frees them, which leaked ~2 MB per Studio
 * visit.) Not called at startup: the first Studio mount triggers it.
 */
export function loadOverlayFonts(): Promise<SkTypefaceFontProvider> {
  if (!loading) {
    loading = (async () => {
      const p = Skia.TypefaceFontProvider.Make();
      for (const [family, modules] of Object.entries(FONT_SOURCES)) {
        for (const m of modules) {
          const tf = await loadData(m, d =>
            Skia.Typeface.MakeFreeTypeFaceFromData(d),
          );
          if (tf) p.registerFont(tf, family);
        }
      }
      provider = p;
      return p;
    })();
  }
  return loading;
}

export function useOverlayFonts(): SkTypefaceFontProvider | null {
  const [fonts, setFonts] = useState(provider);
  useEffect(() => {
    if (fonts) return;
    let alive = true;
    loadOverlayFonts().then(p => alive && setFonts(p));
    return () => {
      alive = false;
    };
  }, [fonts]);
  return fonts;
}
