import { createContext, useContext } from 'react';
import type { SharedValue } from 'react-native-reanimated';
import type { PoseEntry } from './OverlayCanvas';

/** Shared layer poses for panels that drive live previews on the UI thread (e.g. text size). */
export interface OverlayShared {
  poses: SharedValue<PoseEntry[]>;
  selected: SharedValue<number>;
}

export const OverlayContext = createContext<OverlayShared | null>(null);

export function useOverlayShared(): OverlayShared {
  const v = useContext(OverlayContext);
  if (!v) throw new Error('OverlayContext missing');
  return v;
}
