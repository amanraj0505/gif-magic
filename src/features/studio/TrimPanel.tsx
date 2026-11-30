import React, { memo, useCallback } from 'react';
import { Filmstrip } from '../../components/Filmstrip';
import { useToast } from '../../components/Toast';
import { MAX_SELECTION_MS, useProjectStore } from '../../store/projectStore';
import { STRIP_DP, useThumbnails } from './useThumbnails';

export const TrimPanel = memo(function TrimPanelImpl() {
  const toast = useToast();
  const source = useProjectStore(s => s.source);
  const trim = useProjectStore(s => s.trim);
  const fps = useProjectStore(s => s.fps);
  const speed = useProjectStore(s => s.speed);
  const setTrim = useProjectStore(s => s.setTrim);
  const thumbs = useThumbnails(source?.uri, source?.durationMs ?? 0, m =>
    toast.show(m, 'error'),
  );
  const onLimit = useCallback(
    () => toast.show('GIFs can be up to 30 seconds'),
    [toast],
  );
  if (!source) return null;
  return (
    <Filmstrip
      thumbs={thumbs}
      durationMs={source.durationMs}
      startMs={trim.startMs}
      endMs={trim.endMs}
      maxSelectionMs={MAX_SELECTION_MS}
      height={STRIP_DP}
      speed={speed}
      fps={fps}
      onChange={setTrim}
      onLimit={onLimit}
    />
  );
});
