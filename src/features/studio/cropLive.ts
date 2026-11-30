import { create } from 'zustand';

/** Transient crop size (source pixels) while the crop box is being dragged; read by the panel only. */
export const useCropLive = create<{
  width: number;
  height: number;
  set: (w: number, h: number) => void;
}>(set => ({
  width: 0,
  height: 0,
  set: (width, height) => set({ width, height }),
}));
