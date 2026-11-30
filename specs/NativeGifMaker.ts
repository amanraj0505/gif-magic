import type { TurboModule, CodegenTypes } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export type VideoInfo = {
  uri: string;
  durationMs: number;
  width: number; // after rotation metadata applied
  height: number;
  rotation: number;
  frameRate: number;
};

export type ThumbnailResult = { uris: string[]; width: number; height: number };

export type CropRect = { x: number; y: number; w: number; h: number };

export type ProjectSpecNative = {
  sourceUri: string;
  sourceDurationMs: number;
  sourceWidth: number;
  sourceHeight: number;
  trimStartMs: number;
  trimEndMs: number;
  crop: CropRect | null;
  speed: number;
  direction: string; // 'forward' | 'reverse' | 'boomerang' (validated natively)
  fps: number;
  excludedFrames: number[];
  overlayPngPath: string | null;
};

export type GifOptions = {
  width: number;
  maxColors: number;
  dither: boolean;
  loopCount: number; // 0 = forever
};

export type Mp4Options = { width: number; bitrate: number };

export type EncodeResult = {
  path: string;
  bytes: number;
  width: number;
  height: number;
  frames: number;
  durationMs: number;
  posterPath: string;
};

export type ProgressEvent = { jobId: string; progress: number; stage: string };

export interface Spec extends TurboModule {
  // media
  pickVideo(): Promise<VideoInfo | null>;
  getVideoInfo(uri: string): Promise<VideoInfo>;
  getThumbnails(
    uri: string,
    count: number,
    heightPx: number,
    startMs: number,
    endMs: number,
  ): Promise<ThumbnailResult>;
  getFramePreviews(
    requestId: string,
    spec: ProjectSpecNative,
    heightPx: number,
  ): Promise<string[]>;

  // estimate & encode
  estimateGifSize(spec: ProjectSpecNative, opts: GifOptions): Promise<number>;
  estimateMp4Size(spec: ProjectSpecNative, opts: Mp4Options): Promise<number>;
  encodeGif(
    jobId: string,
    spec: ProjectSpecNative,
    opts: GifOptions,
  ): Promise<EncodeResult>;
  encodeMp4(
    jobId: string,
    spec: ProjectSpecNative,
    opts: Mp4Options,
  ): Promise<EncodeResult>;
  cancel(jobId: string): void;

  // output
  saveToGallery(path: string, mimeType: string): Promise<string>;
  share(path: string, mimeType: string): Promise<void>;

  // files & system
  getDocumentsDir(): string;
  copyFile(fromUri: string, toPath: string): Promise<void>;
  deleteFile(path: string): Promise<void>;
  fileExists(path: string): Promise<boolean>;
  writeBase64File(path: string, base64: string): Promise<void>;
  clearTempCache(): Promise<void>;
  setKeepScreenOn(on: boolean): void;

  // debug only: runs a standard encode and returns a JSON timing breakdown
  benchmark(uri: string): Promise<string>;
  /** True in debug or -PgifmagicBenchmark=true builds (enables perf-test tooling in JS). */
  isBenchmarkBuild(): boolean;

  // events
  readonly onProgress: CodegenTypes.EventEmitter<ProgressEvent>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('NativeGifMaker');
