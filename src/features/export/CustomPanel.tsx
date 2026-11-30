import React, { memo, useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Chip } from '../../components/Chip';
import { SegmentedControl } from '../../components/SegmentedControl';
import { Slider } from '../../components/Slider';
import { FPS_OPTIONS, useProjectStore } from '../../store/projectStore';
import { color, font, radius } from '../../theme';
import {
  COLOR_OPTIONS,
  CUSTOM_WIDTH,
  type ColorCount,
  type CustomGif,
} from './presets';

const FPS_SEG = [
  { value: 0, label: 'Project' },
  ...FPS_OPTIONS.filter(v => v >= 10).map(v => ({
    value: v,
    label: String(v),
  })),
];
const COLOR_SEG = COLOR_OPTIONS.map(c => ({ value: c, label: String(c) }));
const LOOP_SEG = [
  { value: 'forever', label: 'Forever' },
  { value: 'once', label: 'Once' },
  { value: 'times', label: 'Times' },
] as const;

/** Custom GIF settings: width (160–1080, step 16), fps, colors, dithering, loop. */
export const CustomPanel = memo(function CustomPanelImpl() {
  const custom = useProjectStore(s => s.exportSettings.custom);
  const setExportSettings = useProjectStore(s => s.setExportSettings);
  const [liveWidth, setLiveWidth] = useState(custom.width);
  useEffect(() => setLiveWidth(custom.width), [custom.width]);

  const patch = useCallback(
    (p: Partial<CustomGif>) =>
      setExportSettings({
        custom: { ...useProjectStore.getState().exportSettings.custom, ...p },
      }),
    [setExportSettings],
  );
  const times = custom.loop.kind === 'times' ? custom.loop.n : 3;

  return (
    <View style={styles.wrap}>
      <Row label="Width" value={`${liveWidth} px`}>
        <Slider
          min={CUSTOM_WIDTH.min}
          max={CUSTOM_WIDTH.max}
          step={CUSTOM_WIDTH.step}
          value={custom.width}
          onPreview={setLiveWidth}
          onCommit={v => patch({ width: Math.round(v) })}
          accessibilityLabel="Width"
        />
      </Row>
      <Row label="Frame rate">
        <SegmentedControl
          options={FPS_SEG}
          value={custom.fps ?? 0}
          onChange={v => patch({ fps: v === 0 ? null : v })}
          accessibilityLabel="Frame rate"
        />
      </Row>
      <Row label="Colors">
        <SegmentedControl
          options={COLOR_SEG}
          value={custom.colors}
          onChange={v => patch({ colors: v as ColorCount })}
          accessibilityLabel="Colors"
        />
      </Row>
      <Row label="Loop">
        <View style={styles.loopRow}>
          <View style={styles.flex}>
            <SegmentedControl
              options={LOOP_SEG}
              value={custom.loop.kind}
              onChange={k =>
                patch({
                  loop:
                    k === 'times' ? { kind: 'times', n: times } : { kind: k },
                })
              }
              accessibilityLabel="Loop"
            />
          </View>
          {custom.loop.kind === 'times' ? (
            <View style={styles.stepper}>
              <StepBtn
                label="−"
                onPress={() =>
                  patch({ loop: { kind: 'times', n: Math.max(2, times - 1) } })
                }
              />
              <Text style={styles.stepValue}>{times}×</Text>
              <StepBtn
                label="+"
                onPress={() =>
                  patch({ loop: { kind: 'times', n: Math.min(20, times + 1) } })
                }
              />
            </View>
          ) : null}
        </View>
      </Row>
      <View style={styles.inline}>
        <Chip
          label={custom.dither ? 'Dithering on' : 'Dithering off'}
          selected={custom.dither}
          onPress={() => patch({ dither: !custom.dither })}
        />
      </View>
    </View>
  );
});

function Row(props: {
  label: string;
  value?: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.rowHead}>
        <Text style={styles.label}>{props.label}</Text>
        {props.value ? <Text style={styles.value}>{props.value}</Text> : null}
      </View>
      {props.children}
    </View>
  );
}

function StepBtn(props: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label === '+' ? 'More loops' : 'Fewer loops'}
      onPress={props.onPress}
      hitSlop={8}
      style={styles.stepBtn}
    >
      <Text style={styles.stepText}>{props.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 12,
    padding: 12,
    borderRadius: radius.md,
    backgroundColor: color.surfaceRaised,
  },
  row: { gap: 6 },
  rowHead: { flexDirection: 'row', justifyContent: 'space-between' },
  label: { fontFamily: font.medium, fontSize: 13, color: color.textMuted },
  value: {
    fontFamily: font.semibold,
    fontSize: 13,
    color: color.text,
    fontVariant: ['tabular-nums'],
  },
  loopRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flex: { flex: 1 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: color.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: { fontFamily: font.semibold, fontSize: 18, color: color.text },
  stepValue: {
    fontFamily: font.semibold,
    fontSize: 14,
    color: color.text,
    minWidth: 28,
    textAlign: 'center',
  },
  inline: { flexDirection: 'row' },
});
