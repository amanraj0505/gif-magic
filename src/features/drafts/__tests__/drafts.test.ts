import {
  deleteDraft,
  listDrafts,
  loadDraft,
  saveDraft,
  type DraftData,
} from '../drafts';
import {
  DEFAULT_EXPORT_SETTINGS,
  snapshotOf,
  useProjectStore,
} from '../../../store/projectStore';
import {
  deleteExports,
  listExports,
  recordExport,
  seedRecentsForPerfTest,
} from '../../recents/recents';
import { GifMaker } from '../../../native/gifMaker';

const video = {
  uri: 'content://v/1',
  durationMs: 12_000,
  width: 1920,
  height: 1080,
  rotation: 0,
  frameRate: 30,
};

describe('drafts', () => {
  it('saves, lists, restores exactly and deletes', async () => {
    const s = useProjectStore.getState();
    s.startProject(video);
    s.setTrim(1000, 4000);
    s.setCrop({ x: 0.2, y: 0, w: 0.5, h: 1 }, '1:1');
    s.setDirection('boomerang');
    s.addLayer({
      kind: 'text',
      content: 'Hi',
      font: 'Anton',
      color: '#FF5A5F',
    });
    s.setExportSettings({ preset: 'custom' });
    const st = useProjectStore.getState();
    const snap = snapshotOf(st)!;
    const data: DraftData = {
      version: 1,
      id: st.draftId!,
      ...snap,
      updatedAt: 1,
    };
    saveDraft(data, '/docs/drafts/x/thumb.jpg');

    expect(listDrafts()).toEqual([
      {
        id: st.draftId,
        updatedAt: 1,
        durationMs: 3000,
        thumbPath: '/docs/drafts/x/thumb.jpg',
      },
    ]);

    // "Kill the app": wipe the store, then resume from the draft.
    useProjectStore.getState().reset();
    const loaded = loadDraft(data.id)!;
    useProjectStore.getState().restoreProject(data.id, loaded);
    const r = useProjectStore.getState();
    expect(snapshotOf(r)).toEqual(snap);
    expect(r.draftId).toBe(data.id);
    expect(r.canUndo).toBe(false);

    await deleteDraft(data.id);
    expect(listDrafts()).toEqual([]);
    expect(loadDraft(data.id)).toBeNull();
  });

  it('fills in export options missing from older drafts', () => {
    useProjectStore.getState().restoreProject('old', {
      source: video,
      trim: { startMs: 0, endMs: 5000 },
      crop: null,
      cropAspect: 'free',
      speed: 1,
      direction: 'forward',
      fps: 15,
      excludedFrames: [],
      layers: [],
      exportSettings: {
        format: 'gif',
        preset: 'hd',
        dither: true,
        loopCount: 0,
      } as never,
    });
    const es = useProjectStore.getState().exportSettings;
    expect(es.preset).toBe('hd');
    expect(es.custom).toEqual(DEFAULT_EXPORT_SETTINGS.custom);
    expect(es.mp4).toEqual(DEFAULT_EXPORT_SETTINGS.mp4);
  });
});

describe('recents', () => {
  it('records exports newest first and seeds perf-test copies', async () => {
    const r = {
      path: '/cache/out/A.gif',
      bytes: 10,
      width: 4,
      height: 2,
      frames: 3,
      durationMs: 200,
      posterPath: '/cache/out/A.jpg',
    };
    const e = await recordExport(r, 'gif');
    expect(e.path).toBe('/tmp/exports/A.gif');
    expect(e.posterPath).toBe('/tmp/exports/A.jpg');
    expect(listExports()[0].id).toBe('A.gif');
    expect(seedRecentsForPerfTest(5)).toBe(5);
    expect(listExports()).toHaveLength(6);
  });

  it('bulk-deletes, keeping files other entries still use', async () => {
    const del = jest.spyOn(GifMaker, 'deleteFile');
    const ids = listExports().map(e => e.id); // A.gif + 5 seeds sharing its files
    del.mockClear();
    let kept = await deleteExports(ids.slice(1, 4));
    expect(kept.map(e => e.id)).toEqual([ids[0], ids[4], ids[5]]);
    expect(del).not.toHaveBeenCalled(); // A.gif and two seeds still point at the files
    kept = await deleteExports(ids);
    expect(kept).toEqual([]);
    expect(listExports()).toEqual([]);
    expect(del.mock.calls.map(c => c[0]).sort()).toEqual([
      '/tmp/exports/A.gif',
      '/tmp/exports/A.jpg',
    ]);
    del.mockRestore();
  });
});
