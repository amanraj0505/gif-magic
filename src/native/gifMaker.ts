/**
 * Typed wrapper around the NativeGifMaker Turbo Module. Screens import only this file.
 * - converts the app's ProjectSpec <-> ProjectSpecNative
 * - maps native rejection codes to a typed GifMakerError
 * - exposes events as plain subscribe functions returning an unsubscribe callback
 */
import NativeGifMaker, {
  type EncodeResult,
  type GifOptions,
  type Mp4Options,
  type ProgressEvent,
  type ProjectSpecNative,
  type ThumbnailResult,
  type VideoInfo,
} from '../../specs/NativeGifMaker';
import type { ProjectSpec } from '../lib/timeline';

export type {
  EncodeResult,
  GifOptions,
  Mp4Options,
  ProgressEvent,
  ThumbnailResult,
  VideoInfo,
};

export type GifMakerErrorCode =
  | 'CANCELLED'
  | 'UNSUPPORTED_VIDEO'
  | 'DECODE_FAILED'
  | 'OUT_OF_MEMORY'
  | 'IO_ERROR'
  | 'PERMISSION_DENIED'
  | 'INVALID_ARGUMENT'
  | 'NOT_IMPLEMENTED'
  | 'UNKNOWN';

const KNOWN_CODES: ReadonlySet<string> = new Set<GifMakerErrorCode>([
  'CANCELLED',
  'UNSUPPORTED_VIDEO',
  'DECODE_FAILED',
  'OUT_OF_MEMORY',
  'IO_ERROR',
  'PERMISSION_DENIED',
  'INVALID_ARGUMENT',
  'NOT_IMPLEMENTED',
]);

export class GifMakerError extends Error {
  readonly code: GifMakerErrorCode;
  constructor(code: GifMakerErrorCode, message: string) {
    super(message);
    this.name = 'GifMakerError';
    this.code = code;
  }
}

/** Short, user-facing text for an error from the engine. */
export function friendlyMessage(e: unknown): string {
  const code = e instanceof GifMakerError ? e.code : 'UNKNOWN';
  switch (code) {
    case 'UNSUPPORTED_VIDEO':
      return "This video format isn't supported.";
    case 'DECODE_FAILED':
      return "Couldn't read frames from this video.";
    case 'OUT_OF_MEMORY':
      return 'Not enough memory. Try the Chat or Sticker preset.';
    case 'IO_ERROR':
      return "Couldn't read or write a file. The video may have been moved or deleted, or storage is full.";
    case 'PERMISSION_DENIED':
      return "GIFMagic can't access this video anymore. Pick it again.";
    case 'CANCELLED':
      return 'Cancelled.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

export function isCancelled(e: unknown): boolean {
  return e instanceof GifMakerError && e.code === 'CANCELLED';
}

function toGifMakerError(e: unknown): GifMakerError {
  if (e instanceof GifMakerError) return e;
  const raw = e as { code?: unknown; message?: unknown } | null;
  const code =
    typeof raw?.code === 'string' && KNOWN_CODES.has(raw.code)
      ? (raw.code as GifMakerErrorCode)
      : 'UNKNOWN';
  const message = typeof raw?.message === 'string' ? raw.message : String(e);
  return new GifMakerError(code, message);
}

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toGifMakerError(e);
  }
}

export function toNativeSpec(spec: ProjectSpec): ProjectSpecNative {
  return {
    sourceUri: spec.sourceUri,
    sourceDurationMs: spec.sourceDurationMs,
    sourceWidth: spec.sourceWidth,
    sourceHeight: spec.sourceHeight,
    trimStartMs: spec.trim.startMs,
    trimEndMs: spec.trim.endMs,
    crop: spec.crop,
    speed: spec.speed,
    direction: spec.direction,
    fps: spec.fps,
    excludedFrames: spec.excludedFrames,
    overlayPngPath: spec.overlayPngPath,
  };
}

let jobCounter = 0;
export function newJobId(prefix = 'job'): string {
  jobCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${jobCounter}`;
}

export const GifMaker = {
  pickVideo: () => call(() => NativeGifMaker.pickVideo()),
  getVideoInfo: (uri: string) => call(() => NativeGifMaker.getVideoInfo(uri)),
  getThumbnails: (
    uri: string,
    count: number,
    heightPx: number,
    startMs: number,
    endMs: number,
  ) =>
    call(() =>
      NativeGifMaker.getThumbnails(uri, count, heightPx, startMs, endMs),
    ),
  getFramePreviews: (requestId: string, spec: ProjectSpec, heightPx: number) =>
    call(() =>
      NativeGifMaker.getFramePreviews(requestId, toNativeSpec(spec), heightPx),
    ),

  estimateGifSize: (spec: ProjectSpec, opts: GifOptions) =>
    call(() => NativeGifMaker.estimateGifSize(toNativeSpec(spec), opts)),
  estimateMp4Size: (spec: ProjectSpec, opts: Mp4Options) =>
    call(() => NativeGifMaker.estimateMp4Size(toNativeSpec(spec), opts)),
  encodeGif: (jobId: string, spec: ProjectSpec, opts: GifOptions) =>
    call(() => NativeGifMaker.encodeGif(jobId, toNativeSpec(spec), opts)),
  encodeMp4: (jobId: string, spec: ProjectSpec, opts: Mp4Options) =>
    call(() => NativeGifMaker.encodeMp4(jobId, toNativeSpec(spec), opts)),
  cancel: (jobId: string) => NativeGifMaker.cancel(jobId),

  saveToGallery: (path: string, mimeType: string) =>
    call(() => NativeGifMaker.saveToGallery(path, mimeType)),
  share: (path: string, mimeType: string) =>
    call(() => NativeGifMaker.share(path, mimeType)),

  getDocumentsDir: () => NativeGifMaker.getDocumentsDir(),
  copyFile: (fromUri: string, toPath: string) =>
    call(() => NativeGifMaker.copyFile(fromUri, toPath)),
  deleteFile: (path: string) => call(() => NativeGifMaker.deleteFile(path)),
  fileExists: (path: string) => call(() => NativeGifMaker.fileExists(path)),
  writeBase64File: (path: string, base64: string) =>
    call(() => NativeGifMaker.writeBase64File(path, base64)),
  clearTempCache: () => call(() => NativeGifMaker.clearTempCache()),
  setKeepScreenOn: (on: boolean) => NativeGifMaker.setKeepScreenOn(on),

  isBenchmarkBuild: () => NativeGifMaker.isBenchmarkBuild(),

  /** Debug/benchmark builds only. Resolves to the parsed timing breakdown. */
  benchmark: async (uri: string): Promise<Record<string, unknown>> =>
    JSON.parse(await call(() => NativeGifMaker.benchmark(uri))) as Record<
      string,
      unknown
    >,

  onProgress(cb: (e: ProgressEvent) => void): () => void {
    const sub = NativeGifMaker.onProgress(cb);
    return () => sub.remove();
  },
};

export const STAGE_LABELS: Record<string, string> = {
  reading: 'Reading frames…',
  palette: 'Building colors…',
  writing: 'Writing GIF…',
};
