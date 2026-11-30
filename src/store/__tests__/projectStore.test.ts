import { specFromState, useProjectStore } from '../projectStore';

const video = {
  uri: 'content://v/1',
  durationMs: 12_000,
  width: 1920,
  height: 1080,
  rotation: 0,
  frameRate: 30,
};

describe('projectStore', () => {
  beforeEach(() => useProjectStore.getState().reset());

  it('defaults the selection to the first 5 s', () => {
    useProjectStore.getState().startProject(video);
    expect(useProjectStore.getState().trim).toEqual({
      startMs: 0,
      endMs: 5000,
    });
  });

  it('uses the whole video when shorter than 5 s', () => {
    useProjectStore.getState().startProject({ ...video, durationMs: 2300 });
    expect(useProjectStore.getState().trim).toEqual({
      startMs: 0,
      endMs: 2300,
    });
  });

  it('derives the engine spec', () => {
    useProjectStore.getState().startProject(video);
    useProjectStore.getState().setTrim(1000, 4000);
    useProjectStore.getState().setFps(20);
    const spec = specFromState(useProjectStore.getState());
    expect(spec).toMatchObject({
      sourceUri: video.uri,
      trim: { startMs: 1000, endMs: 4000 },
      fps: 20,
      direction: 'forward',
    });
  });
});
