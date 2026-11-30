import { getJSON, setJSON, storage } from '../../lib/storage';
import { GifMaker, type VideoInfo } from '../../native/gifMaker';
import type {
  AspectId,
  ExportSettings,
  OverlayLayer,
} from '../../store/projectStore';
import type { CropRectN, Direction } from '../../lib/timeline';

/** Everything needed to resume a project exactly (§5.3). */
export interface DraftData {
  version: 1;
  id: string;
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
  updatedAt: number;
}

export interface DraftEntry {
  id: string;
  updatedAt: number;
  durationMs: number;
  thumbPath: string | null;
}

const INDEX_KEY = 'drafts:index';
const draftKey = (id: string) => `draft:${id}`;

export function draftsDir(id: string): string {
  return `${GifMaker.getDocumentsDir()}/drafts/${id}`;
}

export function listDrafts(): DraftEntry[] {
  return getJSON<DraftEntry[]>(INDEX_KEY, []).sort(
    (a, b) => b.updatedAt - a.updatedAt,
  );
}

export function loadDraft(id: string): DraftData | null {
  return getJSON<DraftData | null>(draftKey(id), null);
}

export function saveDraft(data: DraftData, thumbPath?: string | null): void {
  setJSON(draftKey(data.id), data);
  const index = getJSON<DraftEntry[]>(INDEX_KEY, []);
  const i = index.findIndex(e => e.id === data.id);
  const entry: DraftEntry = {
    id: data.id,
    updatedAt: data.updatedAt,
    durationMs: data.trim.endMs - data.trim.startMs,
    thumbPath:
      thumbPath !== undefined ? thumbPath : i >= 0 ? index[i].thumbPath : null,
  };
  if (i >= 0) index[i] = entry;
  else index.push(entry);
  setJSON(INDEX_KEY, index);
}

export function setDraftThumb(id: string, thumbPath: string): void {
  const index = getJSON<DraftEntry[]>(INDEX_KEY, []);
  const i = index.findIndex(e => e.id === id);
  if (i < 0) return;
  index[i] = { ...index[i], thumbPath };
  setJSON(INDEX_KEY, index);
}

export async function deleteDraft(id: string): Promise<void> {
  storage.remove(draftKey(id));
  setJSON(
    INDEX_KEY,
    getJSON<DraftEntry[]>(INDEX_KEY, []).filter(e => e.id !== id),
  );
  await GifMaker.deleteFile(draftsDir(id)).catch(() => {});
}

/** Small poster for the drafts row: one key frame at the trim start, copied out of the cache. */
export async function makeDraftThumb(
  id: string,
  source: VideoInfo,
  atMs: number,
): Promise<string | null> {
  try {
    const t = await GifMaker.getThumbnails(
      source.uri,
      1,
      240,
      atMs,
      Math.min(source.durationMs, atMs + 1000),
    );
    const dest = `${draftsDir(id)}/thumb.jpg`;
    await GifMaker.copyFile(t.uris[0], dest);
    return dest;
  } catch {
    return null;
  }
}
