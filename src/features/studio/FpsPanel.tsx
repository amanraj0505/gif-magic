import React, { memo, useCallback } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SegmentedControl } from '../../components/SegmentedControl';
import { FPS_OPTIONS, useProjectStore } from '../../store/projectStore';
import { color, font } from '../../theme';
import { frameCount } from '../../lib/format';

const OPTIONS = FPS_OPTIONS.map(v => ({
  value: v,
  label: String(v),
  accessibilityLabel: `${v} frames per second`,
}));

export const FpsPanel = memo(function FpsPanelImpl() {
  const fps = useProjectStore(s => s.fps);
  const speed = useProjectStore(s => s.speed);
  const startMs = useProjectStore(s => s.trim.startMs);
  const endMs = useProjectStore(s => s.trim.endMs);
  const setFps = useProjectStore(s => s.setFps);
  const onChange = useCallback((v: number) => setFps(v), [setFps]);
  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Text style={styles.title}>Frame rate</Text>
        <Text style={styles.value}>{`${frameCount(
          startMs,
          endMs,
          speed,
          fps,
        )} frames`}</Text>
      </View>
      <SegmentedControl
        options={OPTIONS}
        value={fps}
        onChange={onChange}
        accessibilityLabel="Frame rate"
      />
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  head: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
  title: {
    fontFamily: font.semibold,
    fontSize: 16,
    lineHeight: 22,
    color: color.text,
  },
  value: {
    fontFamily: font.medium,
    fontSize: 14,
    color: color.textMuted,
    fontVariant: ['tabular-nums'],
  },
});
