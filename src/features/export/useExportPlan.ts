import { useMemo } from 'react';
import { planTimeline, type ProjectSpec } from '../../lib/timeline';
import {
  specFromState,
  useProjectStore,
  type ProjectState,
} from '../../store/projectStore';
import { mp4Bitrate, mp4OutputSize, outputSize, resolveGif } from './presets';

export type ExportPlan =
  | {
      format: 'gif';
      spec: ProjectSpec;
      width: number;
      height: number;
      frames: number;
      opts: {
        width: number;
        maxColors: number;
        dither: boolean;
        loopCount: number;
      };
    }
  | {
      format: 'mp4';
      spec: ProjectSpec;
      width: number;
      height: number;
      frames: number;
      opts: { width: number; bitrate: number };
    };

/** Everything the encoder will be asked to do, derived from the project + export settings. */
export function exportPlanOf(
  s: Pick<
    ProjectState,
    | 'source'
    | 'trim'
    | 'crop'
    | 'speed'
    | 'direction'
    | 'fps'
    | 'excludedFrames'
    | 'exportSettings'
  >,
): ExportPlan | null {
  const base = specFromState(s);
  if (!base || !s.source) return null;
  const es = s.exportSettings;
  if (es.format === 'mp4') {
    const { width, height } = mp4OutputSize(
      s.source.width,
      s.source.height,
      s.crop,
      es.mp4.width,
    );
    const frames = planTimeline(
      s.trim.startMs,
      s.trim.endMs,
      s.speed,
      s.fps,
      s.excludedFrames,
      s.direction,
    ).outputOrder.length;
    return {
      format: 'mp4',
      spec: base,
      width,
      height,
      frames,
      opts: {
        width: es.mp4.width,
        bitrate: mp4Bitrate(width, height, s.fps, es.mp4.quality),
      },
    };
  }
  const r = resolveGif(s.fps, es);
  // Exclusions index the project's frame list; a different output fps produces a different list.
  const excluded = r.fps === s.fps ? s.excludedFrames : [];
  const spec = { ...base, fps: r.fps, excludedFrames: excluded };
  const { width, height } = outputSize(
    s.source.width,
    s.source.height,
    s.crop,
    r.width,
  );
  const frames = planTimeline(
    s.trim.startMs,
    s.trim.endMs,
    s.speed,
    r.fps,
    excluded,
    s.direction,
  ).outputOrder.length;
  return {
    format: 'gif',
    spec,
    width,
    height,
    frames,
    opts: {
      width: r.width,
      maxColors: r.colors,
      dither: r.dither,
      loopCount: r.loopCount,
    },
  };
}

export function useExportPlan(): ExportPlan | null {
  const source = useProjectStore(s => s.source);
  const trim = useProjectStore(s => s.trim);
  const crop = useProjectStore(s => s.crop);
  const speed = useProjectStore(s => s.speed);
  const direction = useProjectStore(s => s.direction);
  const fps = useProjectStore(s => s.fps);
  const excludedFrames = useProjectStore(s => s.excludedFrames);
  const exportSettings = useProjectStore(s => s.exportSettings);
  return useMemo(
    () =>
      exportPlanOf({
        source,
        trim,
        crop,
        speed,
        direction,
        fps,
        excludedFrames,
        exportSettings,
      }),
    [source, trim, crop, speed, direction, fps, excludedFrames, exportSettings],
  );
}
