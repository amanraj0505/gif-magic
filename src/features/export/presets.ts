import type { CropRectN } from '../../lib/timeline';

export type PresetId = 'sticker' | 'chat' | 'hd' | 'original' | 'custom';
export type ExportFormat = 'gif' | 'mp4';
export type ColorCount = 32 | 64 | 128 | 256;
export type Mp4Quality = 'low' | 'medium' | 'high';

/** Loop as the UI models it: forever, once, or N plays. */
export type LoopSetting =
  | { kind: 'forever' }
  | { kind: 'once' }
  | { kind: 'times'; n: number };

export interface GifPreset {
  id: Exclude<PresetId, 'custom'>;
  title: string;
  subtitle: string;
  width: number;
  /** Cap on output fps; null keeps the project fps. */
  fpsCap: number | null;
  colors: ColorCount;
}

/**
 * Requested width meaning "the source's own size": the output never upscales past the crop
 * (outputSize), so this resolves to the cropped source width. Native accepts widths up to 4096.
 */
export const ORIGINAL_WIDTH = 4096;

export const GIF_PRESETS: readonly GifPreset[] = [
  {
    id: 'sticker',
    title: 'Sticker',
    subtitle: '240px · ≤12 fps · 64 colors',
    width: 240,
    fpsCap: 12,
    colors: 64,
  },
  {
    id: 'chat',
    title: 'Chat',
    subtitle: '480px · 128 colors',
    width: 480,
    fpsCap: null,
    colors: 128,
  },
  {
    id: 'hd',
    title: 'HD',
    subtitle: '720px · 256 colors',
    width: 720,
    fpsCap: null,
    colors: 256,
  },
  {
    id: 'original',
    title: 'Original',
    subtitle: 'Source size · 256 colors',
    width: ORIGINAL_WIDTH,
    fpsCap: null,
    colors: 256,
  },
];

export const DEFAULT_PRESET: PresetId = 'chat';
export const CUSTOM_WIDTH = { min: 160, max: 1080, step: 16 } as const;
export const COLOR_OPTIONS: readonly ColorCount[] = [32, 64, 128, 256];
export const MP4_WIDTHS = [480, 720, 1080, ORIGINAL_WIDTH] as const;

export interface CustomGif {
  width: number;
  /** null = keep the project fps. */
  fps: number | null;
  colors: ColorCount;
  dither: boolean;
  loop: LoopSetting;
}

export interface Mp4Settings {
  width: number;
  quality: Mp4Quality;
}

export const DEFAULT_CUSTOM: CustomGif = {
  width: 480,
  fps: null,
  colors: 128,
  dither: true,
  loop: { kind: 'forever' },
};
export const DEFAULT_MP4: Mp4Settings = { width: 720, quality: 'medium' };

export function presetById(id: PresetId): GifPreset {
  return GIF_PRESETS.find(p => p.id === id) ?? GIF_PRESETS[1];
}

export function effectiveFps(projectFps: number, preset: GifPreset): number {
  return preset.fpsCap != null
    ? Math.min(projectFps, preset.fpsCap)
    : projectFps;
}

/** Native loopCount: 0 = forever, 1 = play once, N = play N times. */
export function loopCountFor(loop: LoopSetting): number {
  switch (loop.kind) {
    case 'forever':
      return 0;
    case 'once':
      return 1;
    case 'times':
      return Math.max(2, Math.round(loop.n));
  }
}

export interface ResolvedGif {
  width: number;
  fps: number;
  colors: ColorCount;
  dither: boolean;
  loopCount: number;
}

/** Final GIF settings from the chosen preset (or Custom) and the project fps. */
export function resolveGif(
  projectFps: number,
  s: {
    preset: PresetId;
    dither: boolean;
    loopCount: number;
    custom: CustomGif;
  },
): ResolvedGif {
  if (s.preset === 'custom') {
    const c = s.custom;
    return {
      width: c.width,
      fps: c.fps ?? projectFps,
      colors: c.colors,
      dither: c.dither,
      loopCount: loopCountFor(c.loop),
    };
  }
  const p = presetById(s.preset);
  return {
    width: p.width,
    fps: effectiveFps(projectFps, p),
    colors: p.colors,
    dither: s.dither,
    loopCount: s.loopCount,
  };
}

/** Mirrors OutputSize.compute in Kotlin: never upscales past the crop, height keeps the aspect. */
export function outputSize(
  sourceW: number,
  sourceH: number,
  crop: CropRectN | null,
  requestedWidth: number,
): { width: number; height: number } {
  const c = crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const cropW = Math.max(1, c.w * sourceW);
  const cropH = Math.max(1, c.h * sourceH);
  const width = Math.max(2, Math.trunc(Math.min(requestedWidth, cropW)));
  const height = Math.max(2, Math.round((width * cropH) / cropW));
  return { width, height };
}

/** MP4 frames have even dimensions (mirrors Mp4Job.encoderSize on devices without 16-alignment needs). */
export function mp4OutputSize(
  sourceW: number,
  sourceH: number,
  crop: CropRectN | null,
  width: number,
) {
  const s = outputSize(sourceW, sourceH, crop, width);
  return {
    width: Math.max(2, s.width - (s.width % 2)),
    height: Math.max(2, s.height - (s.height % 2)),
  };
}

const QUALITY_BPP: Record<Mp4Quality, number> = {
  low: 0.07,
  medium: 0.12,
  high: 0.2,
};

/** H.264 bitrate (bits/s) from size, fps and a bits-per-pixel quality factor. */
export function mp4Bitrate(
  width: number,
  height: number,
  fps: number,
  quality: Mp4Quality,
): number {
  const b = Math.round(width * height * fps * QUALITY_BPP[quality]);
  return Math.min(20_000_000, Math.max(500_000, b));
}
