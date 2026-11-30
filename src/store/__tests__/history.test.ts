import { HISTORY_LIMIT } from '../history';
import { useProjectStore } from '../projectStore';

const video = {
  uri: 'content://v/1',
  durationMs: 12_000,
  width: 1920,
  height: 1080,
  rotation: 0,
  frameRate: 30,
};
const s = () => useProjectStore.getState();

describe('undo / redo', () => {
  beforeEach(() => {
    s().reset();
    s().startProject(video);
  });

  it('starts with nothing to undo', () => {
    expect(s().canUndo).toBe(false);
    expect(s().canRedo).toBe(false);
  });

  it('undoes and redoes committed edits in order', () => {
    s().setFps(20);
    s().setDirection('boomerang');
    s().setCrop({ x: 0.1, y: 0, w: 0.5, h: 1 }, '1:1');
    expect(s().canUndo).toBe(true);

    s().undo();
    expect(s().crop).toBeNull();
    expect(s().cropAspect).toBe('free');
    expect(s().direction).toBe('boomerang');
    s().undo();
    expect(s().direction).toBe('forward');
    expect(s().canRedo).toBe(true);

    s().redo();
    expect(s().direction).toBe('boomerang');
    s().redo();
    expect(s().crop).toEqual({ x: 0.1, y: 0, w: 0.5, h: 1 });
    expect(s().canRedo).toBe(false);
  });

  it('a new edit clears redo', () => {
    s().setFps(20);
    s().undo();
    expect(s().canRedo).toBe(true);
    s().setSpeed(2);
    expect(s().canRedo).toBe(false);
  });

  it('ignores no-op edits and non-project state', () => {
    s().setFps(15); // unchanged
    s().setExportSettings({ preset: 'hd' });
    s().setLastResult(null);
    expect(s().canUndo).toBe(false);
  });

  it('caps history', () => {
    for (let i = 0; i < HISTORY_LIMIT + 20; i++) s().setTrim(0, 1000 + i * 10);
    let n = 0;
    while (s().canUndo) {
      s().undo();
      n++;
    }
    expect(n).toBe(HISTORY_LIMIT);
  });

  it('frame exclusions toggle and reset; trim changes drop them (one undo step restores both)', () => {
    s().toggleFrame(3);
    s().toggleFrame(1);
    expect(s().excludedFrames).toEqual([1, 3]);
    s().toggleFrame(3);
    expect(s().excludedFrames).toEqual([1]);
    s().setTrim(0, 4000);
    expect(s().excludedFrames).toEqual([]);
    s().undo();
    expect(s().excludedFrames).toEqual([1]);
    expect(s().trim).toEqual({ startMs: 0, endMs: 5000 });
  });

  it('a new project clears history', () => {
    s().setFps(30);
    s().startProject(video);
    expect(s().canUndo).toBe(false);
    expect(s().fps).toBe(15);
  });
});

describe('overlay layers', () => {
  beforeEach(() => {
    s().reset();
    s().startProject(video);
  });

  it('adds, selects, updates and removes layers with undo', () => {
    const id = s().addLayer({
      kind: 'text',
      content: 'Hi',
      font: 'Anton',
      color: '#FFFFFF',
    });
    expect(s().selectedLayerId).toBe(id);
    expect(s().layers[0]).toMatchObject({
      id,
      x: 0.5,
      y: 0.5,
      scale: 1,
      rotation: 0,
    });
    s().updateLayer(id, { x: 0.2, rotation: 0.4 });
    expect(s().layers[0]).toMatchObject({ x: 0.2, rotation: 0.4 });
    s().updateLayer(id, { x: 0.2 }); // no-op: no history entry
    s().removeLayer(id);
    expect(s().layers).toHaveLength(0);
    expect(s().selectedLayerId).toBeNull();
    s().undo();
    expect(s().layers[0]).toMatchObject({ x: 0.2, rotation: 0.4 });
    s().undo();
    expect(s().layers[0]).toMatchObject({ x: 0.5, rotation: 0 });
    s().undo();
    expect(s().layers).toHaveLength(0);
    expect(s().canUndo).toBe(false);
  });

  it('selection is not an undo step', () => {
    const id = s().addLayer({ kind: 'emoji', content: '🔥' });
    s().selectLayer(null);
    s().selectLayer(id);
    s().undo();
    expect(s().layers).toHaveLength(0);
  });
});
