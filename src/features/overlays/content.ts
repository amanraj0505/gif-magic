import {
  PaintStyle,
  Skia,
  StrokeJoin,
  TextAlign,
  type SkParagraph,
  type SkPicture,
  type SkTypefaceFontProvider,
} from '@shopify/react-native-skia';
import type { OverlayFont, OverlayLayer } from '../../store/projectStore';
import { REF_FONT_PX } from './geometry';

/** Font family names registered with Skia's font provider (see FONT_SOURCES). */
export const FONT_FAMILY: Record<OverlayFont, string> = {
  Inter: 'Inter',
  Anton: 'Anton',
  Pacifico: 'Pacifico',
  SpaceMono: 'SpaceMono',
};

/** React Native fontFamily for showing a font's own name in the UI. */
export const FONT_RN: Record<OverlayFont, string> = {
  Inter: 'Inter-Bold',
  Anton: 'Anton-Regular',
  Pacifico: 'Pacifico-Regular',
  SpaceMono: 'SpaceMono-Bold',
};

export const FONT_SOURCES = {
  Inter: [require('../../../assets/fonts/Inter-Bold.ttf')],
  Anton: [require('../../../assets/fonts/Anton-Regular.ttf')],
  Pacifico: [require('../../../assets/fonts/Pacifico-Regular.ttf')],
  SpaceMono: [require('../../../assets/fonts/SpaceMono-Bold.ttf')],
};

export const EMOJI_SIZE = 1.8; // emoji are drawn larger than text at the same scale

export interface LayerContent {
  picture: SkPicture;
  /** Content box in local (REF_FONT_PX) units, centered on the origin. */
  w: number;
  h: number;
}

const DEFAULT_STYLE = { outline: false, shadow: false, background: false };

function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return 1;
  const [r, g, b] = [m[1], m[2], m[3]].map(v => parseInt(v, 16));
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/** Ink that reads on top of `bg`. */
export function contrastInk(bg: string): string {
  return luminance(bg) > 0.55 ? '#0B0B0F' : '#FFFFFF';
}

function paragraph(
  text: string,
  families: string[],
  fontSize: number,
  color: string,
  fonts: SkTypefaceFontProvider | null,
  opts: { stroke?: { width: number; color: string }; shadow?: boolean },
): SkParagraph {
  const builder = Skia.ParagraphBuilder.Make(
    { textAlign: TextAlign.Center },
    fonts ?? undefined,
  );
  let fg;
  if (opts.stroke) {
    fg = Skia.Paint();
    fg.setStyle(PaintStyle.Stroke);
    fg.setStrokeWidth(opts.stroke.width);
    fg.setStrokeJoin(StrokeJoin.Round);
    fg.setColor(Skia.Color(opts.stroke.color));
    fg.setAntiAlias(true);
  }
  builder.pushStyle(
    {
      fontFamilies: families,
      fontSize,
      color: Skia.Color(color),
      shadows: opts.shadow
        ? [
            {
              color: Skia.Color('rgba(0,0,0,0.6)'),
              offset: { x: 0, y: fontSize * 0.06 },
              blurRadius: fontSize * 0.1,
            },
          ]
        : undefined,
    },
    fg,
  );
  builder.addText(text);
  builder.pop();
  const p = builder.build();
  // Shrink-wrap: lay out unconstrained, then at the longest line so center alignment is exact.
  p.layout(1e6);
  p.layout(Math.ceil(p.getLongestLine()) + 1);
  return p;
}

/**
 * Records a layer's content (text with font/color/outline/shadow/background pill, or an emoji)
 * into a picture centered on (0, 0) at REF_FONT_PX. The same picture is drawn in the preview and
 * rasterized for export.
 */
export function buildLayerContent(
  layer: OverlayLayer,
  fonts: SkTypefaceFontProvider | null,
): LayerContent {
  const isEmoji = layer.kind === 'emoji';
  const text = layer.content.length > 0 ? layer.content : ' ';
  const fontSize = isEmoji ? REF_FONT_PX * EMOJI_SIZE : REF_FONT_PX;
  const style = isEmoji ? DEFAULT_STYLE : layer.style ?? DEFAULT_STYLE;
  const color = layer.color ?? '#FFFFFF';
  const ink = style.background ? contrastInk(color) : color;
  // Emoji use the system emoji font through Skia's fallback.
  const families = isEmoji ? [] : [FONT_FAMILY[layer.font ?? 'Inter']];

  const fill = paragraph(text, families, fontSize, ink, fonts, {
    shadow: style.shadow && !style.background,
  });
  const lw = fill.getMaxWidth();
  const tw = fill.getLongestLine();
  const th = fill.getHeight();
  const strokeW = fontSize * 0.09;
  const padX = style.background ? fontSize * 0.38 : style.outline ? strokeW : 0;
  const padY = style.background ? fontSize * 0.16 : style.outline ? strokeW : 0;
  const w = tw + padX * 2;
  const h = th + padY * 2;

  const recorder = Skia.PictureRecorder();
  const canvas = recorder.beginRecording(
    Skia.XYWHRect(-w / 2 - 4, -h / 2 - 4, w + 8, h + 8 + fontSize * 0.2),
  );
  if (style.background) {
    const bg = Skia.Paint();
    bg.setColor(Skia.Color(color));
    bg.setAntiAlias(true);
    const r = Math.min(h / 2, fontSize * 0.45);
    canvas.drawRRect(
      Skia.RRectXY(Skia.XYWHRect(-w / 2, -h / 2, w, h), r, r),
      bg,
    );
  }
  if (style.outline && !style.background) {
    const strokeColor = luminance(color) > 0.55 ? '#0B0B0F' : '#FFFFFF';
    const stroke = paragraph(text, families, fontSize, ink, fonts, {
      stroke: { width: strokeW * 2, color: strokeColor },
      shadow: style.shadow,
    });
    stroke.paint(canvas, -lw / 2, -th / 2);
  }
  fill.paint(canvas, -lw / 2, -th / 2);
  return { picture: recorder.finishRecordingAsPicture(), w, h };
}
