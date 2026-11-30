import { ImageFormat, Skia } from '@shopify/react-native-skia';
import type { OverlayLayer } from '../../store/projectStore';
import type { LayerContent } from './content';
import { placeLayer } from './geometry';

/**
 * Rasterizes all layers into one transparent PNG at the exact output size (§3.5). Uses the same
 * pictures and placement formula as the preview. Returns base64 PNG, or null if there is nothing
 * to draw.
 */
export function renderOverlayPng(
  layers: OverlayLayer[],
  contents: Map<string, LayerContent>,
  width: number,
  height: number,
): string | null {
  const drawable = layers.filter(
    l => contents.has(l.id) && l.content.trim().length > 0,
  );
  if (drawable.length === 0) return null;
  const surface = Skia.Surface.Make(width, height);
  if (!surface) throw new Error('Could not create overlay surface');
  const canvas = surface.getCanvas();
  canvas.clear(Skia.Color('transparent'));
  const frame = { x: 0, y: 0, w: width, h: height };
  for (const l of drawable) {
    const c = contents.get(l.id)!;
    const p = placeLayer(l, frame);
    canvas.save();
    canvas.translate(p.tx, p.ty);
    canvas.rotate((p.rotation * 180) / Math.PI, 0, 0);
    canvas.scale(p.k, p.k);
    canvas.drawPicture(c.picture);
    canvas.restore();
  }
  surface.flush();
  const image = surface.makeImageSnapshot();
  const b64 = image.encodeToBase64(ImageFormat.PNG, 100);
  image.dispose();
  surface.dispose();
  return b64;
}
