import React, { memo, useMemo } from 'react';
import { Canvas, Circle, Path, Skia } from '@shopify/react-native-skia';
import type { SharedValue } from 'react-native-reanimated';
import { color } from '../theme';

/** Progress ring drawn by Skia; `progress` (0..1) is a shared value so it animates on the UI thread. */
export const ProgressRing = memo(function ProgressRingImpl({
  progress,
  size = 168,
  stroke = 10,
}: {
  progress: SharedValue<number>;
  size?: number;
  stroke?: number;
}) {
  const r = (size - stroke) / 2;
  const path = useMemo(() => {
    // Skia 2.x paths are immutable; build one with PathBuilder.
    return Skia.PathBuilder.Make()
      .addCircle(size / 2, size / 2, r)
      .detach();
  }, [size, r]);
  return (
    <Canvas
      style={{ width: size, height: size, transform: [{ rotate: '-90deg' }] }}
    >
      <Circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        color={color.surfaceRaised}
        style="stroke"
        strokeWidth={stroke}
      />
      <Path
        path={path}
        color={color.accent}
        style="stroke"
        strokeWidth={stroke}
        strokeCap="round"
        start={0}
        end={progress}
      />
    </Canvas>
  );
});
