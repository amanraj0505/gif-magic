import { getJSON, setJSON } from '../../lib/storage';
import { GifMaker, type EncodeResult } from '../../native/gifMaker';

export type ExportKind = 'gif' | 'mp4';

export interface ExportEntry extends EncodeResult {
  id: string;
  kind: ExportKind;
  createdAt: number;
}

const KEY = 'exports';
const MAX_ENTRIES = 200;

function basename(p: string): string {
  return p.slice(p.lastIndexOf('/') + 1);
}

export function listExports(): ExportEntry[] {
  return getJSON<ExportEntry[]>(KEY, []);
}

/**
 * Moves a finished export (and its poster) out of the cache — which is cleared after 24 h — into
 * documents/exports, and records it for the Recent grid. Returns the durable entry.
 */
export async function recordExport(
  result: EncodeResult,
  kind: ExportKind,
): Promise<ExportEntry> {
  const dir = `${GifMaker.getDocumentsDir()}/exports`;
  const path = `${dir}/${basename(result.path)}`;
  const posterPath = `${dir}/${basename(result.posterPath)}`;
  await GifMaker.copyFile(result.path, path);
  await GifMaker.copyFile(result.posterPath, posterPath).catch(() => {});
  GifMaker.deleteFile(result.path).catch(() => {});
  GifMaker.deleteFile(result.posterPath).catch(() => {});
  const entry: ExportEntry = {
    ...result,
    path,
    posterPath,
    kind,
    id: basename(result.path),
    createdAt: Date.now(),
  };
  const list = [entry, ...listExports().filter(e => e.id !== entry.id)].slice(
    0,
    MAX_ENTRIES,
  );
  setJSON(KEY, list);
  return entry;
}

/** Drops entries whose file is gone (deleted by the user or the system). Returns the kept list. */
export async function pruneExports(): Promise<ExportEntry[]> {
  const list = listExports();
  const exists = await Promise.all(
    list.map(e => GifMaker.fileExists(e.path).catch(() => false)),
  );
  const kept = list.filter((_, i) => exists[i]);
  if (kept.length !== list.length) setJSON(KEY, kept);
  return kept;
}

/**
 * Perf tooling (debug/benchmark builds only): fills Recents with copies of the newest entry so the
 * grid's scrolling can be measured with 50+ items.
 */
export function seedRecentsForPerfTest(count: number): number {
  const list = listExports();
  if (list.length === 0) return 0;
  const base = list[0];
  const seeded = Array.from({ length: count }, (_, i) => ({
    ...base,
    id: `${base.id}#seed${i}`,
    createdAt: base.createdAt - i - 1,
  }));
  setJSON(KEY, [...list, ...seeded].slice(0, MAX_ENTRIES));
  return seeded.length;
}

export async function deleteExport(id: string): Promise<void> {
  await deleteExports([id]);
}

/**
 * Removes several entries at once (Recent multi-select / clear all). The list is rewritten first,
 * so the grid updates immediately; then files no remaining entry points at are deleted (entries
 * can share a file, e.g. perf-test seeds). Gallery copies are separate files and stay.
 * Returns the remaining list.
 */
export async function deleteExports(ids: string[]): Promise<ExportEntry[]> {
  const drop = new Set(ids);
  const list = listExports();
  const removed = list.filter(e => drop.has(e.id));
  const kept = list.filter(e => !drop.has(e.id));
  setJSON(KEY, kept);
  const inUse = new Set(kept.flatMap(e => [e.path, e.posterPath]));
  const files = new Set(
    removed
      .flatMap(e => [e.path, e.posterPath])
      .filter(p => p && !inUse.has(p)),
  );
  await Promise.all(
    Array.from(files, p => GifMaker.deleteFile(p).catch(() => {})),
  );
  return kept;
}
