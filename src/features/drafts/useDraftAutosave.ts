import { useEffect } from 'react';
import { AppState } from 'react-native';
import {
  snapshotOf,
  useProjectStore,
  type ProjectState,
} from '../../store/projectStore';
import { loadDraft, makeDraftThumb, saveDraft, setDraftThumb } from './drafts';

const DEBOUNCE_MS = 1000;

function persist(s: ProjectState) {
  const snap = snapshotOf(s);
  if (!snap || !s.draftId) return;
  const isNew = loadDraft(s.draftId) == null;
  saveDraft({ version: 1, id: s.draftId, ...snap, updatedAt: Date.now() });
  if (isNew) {
    const id = s.draftId;
    makeDraftThumb(id, snap.source, snap.trim.startMs).then(
      p => p && setDraftThumb(id, p),
    );
  }
}

/**
 * Autosaves the current project into its draft 1 s after any change, and immediately when the
 * app goes to the background (§5.3). Mount once at the app root.
 */
export function useDraftAutosave() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pending = false;
    const flush = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (!pending) return;
      pending = false;
      persist(useProjectStore.getState());
    };
    const unsub = useProjectStore.subscribe((s, prev) => {
      if (!s.source || !s.draftId) return;
      const changed =
        s.draftId !== prev.draftId ||
        s.trim !== prev.trim ||
        s.crop !== prev.crop ||
        s.cropAspect !== prev.cropAspect ||
        s.speed !== prev.speed ||
        s.direction !== prev.direction ||
        s.fps !== prev.fps ||
        s.excludedFrames !== prev.excludedFrames ||
        s.layers !== prev.layers ||
        s.exportSettings !== prev.exportSettings;
      if (!changed) return;
      pending = true;
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, DEBOUNCE_MS);
    });
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') flush();
    });
    return () => {
      unsub();
      sub.remove();
      flush();
    };
  }, []);
}
