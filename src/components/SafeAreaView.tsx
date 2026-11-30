import React from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';
import { useSafeAreaInsets, type Edge } from 'react-native-safe-area-context';

const ALL: readonly Edge[] = ['top', 'right', 'bottom', 'left'];

/**
 * Drop-in for safe-area-context's SafeAreaView. That one is a native view on Android that applies
 * its padding after its first layout, so a screen's first frame rendered without the status-bar
 * inset and then jumped down ("slides in from the top" at app launch). This pads from
 * useSafeAreaInsets(), which App seeds with initialWindowMetrics, so the first frame is right.
 * Insets add to any padding already in `style`.
 */
export function SafeAreaView({
  edges = ALL,
  style,
  ...rest
}: ViewProps & { edges?: readonly Edge[] }) {
  const insets = useSafeAreaInsets();
  const flat = StyleSheet.flatten(style) ?? {};
  const base = (k: 'Top' | 'Right' | 'Bottom' | 'Left'): number => {
    const v =
      flat[`padding${k}`] ??
      (k === 'Top' || k === 'Bottom'
        ? flat.paddingVertical
        : flat.paddingHorizontal) ??
      flat.padding;
    return typeof v === 'number' ? v : 0;
  };
  return (
    <View
      {...rest}
      style={[
        style,
        {
          paddingTop: base('Top') + (edges.includes('top') ? insets.top : 0),
          paddingRight:
            base('Right') + (edges.includes('right') ? insets.right : 0),
          paddingBottom:
            base('Bottom') + (edges.includes('bottom') ? insets.bottom : 0),
          paddingLeft:
            base('Left') + (edges.includes('left') ? insets.left : 0),
        },
      ]}
    />
  );
}
