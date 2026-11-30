import { create } from 'zustand';
import type { EncodeResult, VideoInfo } from '../native/gifMaker';
import type { CropRectN, Direction, ProjectSpec } from '../lib/timeline';
import {
  DEFAULT_CUSTOM,
  DEFAULT_MP4,
  DEFAULT_PRESET,
  type CustomGif,
  type ExportFormat,
  type Mp4Settings,
  type PresetId,
} from '../features/export/presets';
import { history, type HistoryState } from './history';

export const MAX_SELECTION_MS = 30_000;
export const DEFAULT_SELECTION_MS = 5_000;
export const DEFAULT_FPS = 15;
export const FPS_OPTIONS = [5, 10, 12, 15, 20, 25, 30] as const;
export const SPEED_DETENTS = [0.25, 0.5, 1, 1.5, 2, 3, 4] as const;

export type AspectId = 'free' | '1:1' | '4:5' | '3:4' | '9:16' | '16:9' | '3:2';

export type OverlayFont = 'Inter' | 'Anton' | 'Pacifico' | 'SpaceMono';

/** Text or emoji layer. Position/scale are normalized to the cropped output frame (§5.1). */
export interface OverlayLayer {
  id: string;
  kind: 'text' | 'emoji';
  content: string;
  font?: OverlayFont;
  color?: string;
  style?: { outline: boolean; shadow: boolean; background: boolean };
  /** Center, 0..1 of the cropped frame. */
  x: number;
  y: number;
  /** 1 = base size (text height ≈ 10% of the frame height). */
  scale: number;
  /** Radians, clockwise. */
  rotation: number;
}

export interface ExportSettings {
  format: ExportFormat;
  preset: PresetId;
  dither: boolean;
  loopCount: number; // 0 = forever (presets)
  custom: CustomGif;
  mp4: Mp4Settings;
}

export type DoneResult = EncodeResult & { kind: 'gif' | 'mp4' };

/** Project fields saved in drafts and restored on resume. */
export interface ProjectSnapshot {
  source: VideoInfo;
  trim: { startMs: number; endMs: number };
  crop: CropRectN | null;
  cropAspect: AspectId;
  speed: number;
  direction: Direction;
  fps: number;
  excludedFrames: number[];
  layers: OverlayLayer[];
  exportSettings: ExportSettings;
}

export interface ProjectState extends HistoryState {
  /** Draft this project autosaves into (§5.3). */
  draftId: string | null;
  source: VideoInfo | null;
  trim: { startMs: number; endMs: number };
  crop: CropRectN | null;
  cropAspect: AspectId;
  speed: number;
  direction: Direction;
  fps: number;
  excludedFrames: number[];
  layers: OverlayLayer[];
  /** UI selection; not part of undo history. */
  selectedLayerId: string | null;
  exportSettings: ExportSettings;
  lastResult: DoneResult | null;
  /** Done screen opened from the Recent grid (no project to edit). */
  doneFromRecents: boolean;

  startProject: (source: VideoInfo) => void;
  restoreProject: (draftId: string, snapshot: ProjectSnapshot) => void;
  setTrim: (startMs: number, endMs: number) => void;
  setFps: (fps: number) => void;
  setSpeed: (speed: number) => void;
  setDirection: (direction: Direction) => void;
  setCrop: (crop: CropRectN | null, aspect?: AspectId) => void;
  toggleFrame: (index: number) => void;
  resetFrames: () => void;
  addLayer: (
    layer: Omit<OverlayLayer, 'id' | 'x' | 'y' | 'scale' | 'rotation'> &
      Partial<OverlayLayer>,
  ) => string;
  updateLayer: (
    id: string,
    patch: Partial<Omit<OverlayLayer, 'id' | 'kind'>>,
  ) => void;
  removeLayer: (id: string) => void;
  selectLayer: (id: string | null) => void;
  setExportSettings: (patch: Partial<ExportSettings>) => void;
  setLastResult: (r: DoneResult | null, fromRecents?: boolean) => void;
  reset: () => void;
}

/** Edits that undo/redo covers (§5.2). */
export const HISTORY_KEYS = [
  'trim',
  'crop',
  'cropAspect',
  'speed',
  'direction',
  'fps',
  'excludedFrames',
  'layers',
] as const;

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  format: 'gif',
  preset: DEFAULT_PRESET,
  dither: true,
  loopCount: 0,
  custom: DEFAULT_CUSTOM,
  mp4: DEFAULT_MP4,
};

const initial = {
  draftId: null as string | null,
  source: null,
  trim: { startMs: 0, endMs: DEFAULT_SELECTION_MS },
  crop: null,
  cropAspect: 'free' as AspectId,
  speed: 1,
  direction: 'forward' as Direction,
  fps: DEFAULT_FPS,
  excludedFrames: [] as number[],
  layers: [] as OverlayLayer[],
  selectedLayerId: null as string | null,
  exportSettings: DEFAULT_EXPORT_SETTINGS,
  lastResult: null as DoneResult | null,
  doneFromRecents: false,
};

const NO_FRAMES: number[] = [];

function newId(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export const useProjectStore = create<ProjectState>()(
  history<ProjectState>(HISTORY_KEYS, (set, get) => ({
    ...initial,
    canUndo: false,
    canRedo: false,
    undo: () => {},
    redo: () => {},
    clearHistory: () => {},
    startProject: source => {
      set({
        ...initial,
        draftId: newId('d'),
        source,
        trim: {
          startMs: 0,
          endMs: Math.min(source.durationMs, DEFAULT_SELECTION_MS),
        },
      });
      get().clearHistory();
    },
    restoreProject: (draftId, snap) => {
      set({
        ...initial,
        ...snap,
        // Older drafts may predate newer export options.
        exportSettings: { ...DEFAULT_EXPORT_SETTINGS, ...snap.exportSettings },
        draftId,
      });
      get().clearHistory();
    },
    // Trim, fps and speed change the forward frame list, so frame exclusions no longer apply.
    setTrim: (startMs, endMs) =>
      set(s =>
        s.trim.startMs === startMs && s.trim.endMs === endMs
          ? s
          : { trim: { startMs, endMs }, excludedFrames: NO_FRAMES },
      ),
    setFps: fps =>
      set(s => (s.fps === fps ? s : { fps, excludedFrames: NO_FRAMES })),
    setSpeed: speed =>
      set(s => (s.speed === speed ? s : { speed, excludedFrames: NO_FRAMES })),
    setDirection: direction =>
      set(s => (s.direction === direction ? s : { direction })),
    setCrop: (crop, aspect) =>
      set(s => {
        const sameCrop =
          s.crop === crop ||
          (s.crop != null &&
            crop != null &&
            s.crop.x === crop.x &&
            s.crop.y === crop.y &&
            s.crop.w === crop.w &&
            s.crop.h === crop.h);
        const nextAspect = aspect ?? s.cropAspect;
        return sameCrop && nextAspect === s.cropAspect
          ? s
          : { crop, cropAspect: nextAspect };
      }),
    toggleFrame: index =>
      set(s => ({
        excludedFrames: s.excludedFrames.includes(index)
          ? s.excludedFrames.filter(i => i !== index)
          : [...s.excludedFrames, index].sort((a, b) => a - b),
      })),
    resetFrames: () =>
      set(s =>
        s.excludedFrames.length === 0 ? s : { excludedFrames: NO_FRAMES },
      ),
    addLayer: layer => {
      const id = newId('l');
      set(s => ({
        layers: [
          ...s.layers,
          { x: 0.5, y: 0.5, scale: 1, rotation: 0, ...layer, id },
        ],
        selectedLayerId: id,
      }));
      return id;
    },
    updateLayer: (id, patch) =>
      set(s => {
        const i = s.layers.findIndex(l => l.id === id);
        if (i < 0) return s;
        const cur = s.layers[i];
        const changed = (Object.keys(patch) as (keyof typeof patch)[]).some(
          k => patch[k] !== cur[k],
        );
        if (!changed) return s;
        const layers = s.layers.slice();
        layers[i] = { ...cur, ...patch };
        return { layers };
      }),
    removeLayer: id =>
      set(s => ({
        layers: s.layers.filter(l => l.id !== id),
        selectedLayerId: s.selectedLayerId === id ? null : s.selectedLayerId,
      })),
    selectLayer: id =>
      set(s => (s.selectedLayerId === id ? s : { selectedLayerId: id })),
    setExportSettings: patch =>
      set(s => ({ exportSettings: { ...s.exportSettings, ...patch } })),
    setLastResult: (lastResult, fromRecents = false) =>
      set({ lastResult, doneFromRecents: fromRecents }),
    reset: () => {
      set(initial);
      get().clearHistory();
    },
  })),
);

/** The saved/restored part of a project. */
export function snapshotOf(s: ProjectState): ProjectSnapshot | null {
  if (!s.source) return null;
  return {
    source: s.source,
    trim: s.trim,
    crop: s.crop,
    cropAspect: s.cropAspect,
    speed: s.speed,
    direction: s.direction,
    fps: s.fps,
    excludedFrames: s.excludedFrames,
    layers: s.layers,
    exportSettings: s.exportSettings,
  };
}

/** Derives the ProjectSpec the engine consumes (overlay PNG is attached at export time). */
export function specFromState(
  s: Pick<
    ProjectState,
    | 'source'
    | 'trim'
    | 'crop'
    | 'speed'
    | 'direction'
    | 'fps'
    | 'excludedFrames'
  >,
): ProjectSpec | null {
  if (!s.source) return null;
  return {
    sourceUri: s.source.uri,
    sourceDurationMs: s.source.durationMs,
    sourceWidth: s.source.width,
    sourceHeight: s.source.height,
    trim: s.trim,
    crop: s.crop,
    speed: s.speed,
    direction: s.direction,
    fps: s.fps,
    excludedFrames: s.excludedFrames,
    overlayPngPath: null,
  };
}
