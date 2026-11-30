import React, { memo, useCallback, useEffect, useRef } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../../components/Button';
import { PresetCard } from '../../components/PresetCard';
import { SegmentedControl } from '../../components/SegmentedControl';
import { formatBytes } from '../../lib/format';
import { useProjectStore } from '../../store/projectStore';
import { color, font, radius } from '../../theme';
import { CustomPanel } from './CustomPanel';
import {
  GIF_PRESETS,
  MP4_WIDTHS,
  ORIGINAL_WIDTH,
  type ExportFormat,
  type Mp4Quality,
  type PresetId,
} from './presets';
import { useEstimate } from './useEstimate';
import { useExportPlan } from './useExportPlan';

const LARGE_BYTES = 15 * 1024 * 1024;

const FORMAT_OPTIONS = [
  { value: 'gif' as ExportFormat, label: 'GIF' },
  { value: 'mp4' as ExportFormat, label: 'MP4' },
];
const MP4_WIDTH_SEG = MP4_WIDTHS.map(w => ({
  value: w,
  label: w === ORIGINAL_WIDTH ? 'Original' : `${w}p`,
}));
// Three compact presets on one row; Original shares the second row with Custom.
const COMPACT_PRESETS = GIF_PRESETS.filter(p => p.id !== 'original');
const ORIGINAL_PRESET = GIF_PRESETS.find(p => p.id === 'original')!;
const QUALITY_SEG: { value: Mp4Quality; label: string }[] = [
  { value: 'low', label: 'Small' },
  { value: 'medium', label: 'Balanced' },
  { value: 'high', label: 'Best' },
];

/** "≈ 2.4 MB · 480×480 · 66 frames" + soft warning for very large files. Isolated re-renders. */
const Readout = memo(function ReadoutImpl({ active }: { active: boolean }) {
  const plan = useExportPlan();
  const { bytes, pending } = useEstimate(plan, active);
  if (!plan) return null;
  const size = bytes == null ? '≈ …' : `≈ ${formatBytes(bytes)}`;
  return (
    <View style={styles.readoutWrap}>
      <Text
        style={[styles.readout, pending && styles.readoutPending]}
        accessibilityLiveRegion="polite"
      >
        {`${size} · ${plan.width}×${plan.height} · ${plan.frames} frames`}
      </Text>
      {bytes != null && bytes > LARGE_BYTES ? (
        <Text style={styles.warning}>
          Large for chat apps — try a smaller width or fewer colors.
        </Text>
      ) : null}
    </View>
  );
});

export default function ExportSheet({
  openRequest,
  onCreate,
  onOpenChange,
}: {
  /** Increment to present the sheet. A counter (not a boolean) so every request re-presents it. */
  openRequest: number;
  onCreate: () => void;
  /** Presented / dismissed (Studio pauses its own size estimate while the sheet shows one). */
  onOpenChange?: (open: boolean) => void;
}) {
  const ref = useRef<BottomSheetModal>(null);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [open, setOpenState] = React.useState(false);
  const setOpen = useCallback(
    (v: boolean) => {
      setOpenState(v);
      onOpenChange?.(v);
    },
    [onOpenChange],
  );
  const preset = useProjectStore(s => s.exportSettings.preset);
  const format = useProjectStore(s => s.exportSettings.format);
  const mp4 = useProjectStore(s => s.exportSettings.mp4);
  const setExportSettings = useProjectStore(s => s.setExportSettings);

  useEffect(() => {
    if (openRequest > 0) {
      ref.current?.present();
      setOpen(true);
    }
    // only a new request presents the sheet
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRequest]);

  const renderBackdrop = useCallback(
    (p: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop
        {...p}
        appearsOnIndex={0}
        disappearsOnIndex={-1}
        opacity={0.6}
      />
    ),
    [],
  );
  const choose = useCallback(
    (id: PresetId) => setExportSettings({ preset: id }),
    [setExportSettings],
  );
  const create = useCallback(() => {
    ref.current?.dismiss();
    onCreate();
  }, [onCreate]);

  return (
    <BottomSheetModal
      ref={ref}
      onDismiss={() => setOpen(false)}
      backdropComponent={renderBackdrop}
      backgroundStyle={styles.sheet}
      handleIndicatorStyle={styles.grab}
      maxDynamicContentSize={Math.round(height * 0.88)}
      enablePanDownToClose
    >
      <BottomSheetScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + 16 },
        ]}
      >
        <Text style={styles.title} accessibilityRole="header">
          Export
        </Text>
        <SegmentedControl
          options={FORMAT_OPTIONS}
          value={format}
          onChange={v => setExportSettings({ format: v })}
          accessibilityLabel="Format"
        />
        {format === 'gif' ? (
          <>
            <View style={styles.cards}>
              {COMPACT_PRESETS.map(p => (
                <PresetCard
                  key={p.id}
                  title={p.title}
                  subtitle={p.subtitle}
                  selected={preset === p.id}
                  onPress={() => choose(p.id)}
                />
              ))}
            </View>
            <View style={styles.cards}>
              <PresetCard
                title={ORIGINAL_PRESET.title}
                subtitle={ORIGINAL_PRESET.subtitle}
                selected={preset === 'original'}
                onPress={() => choose('original')}
              />
              <PresetCard
                title="Custom"
                subtitle="Width, fps, colors, dithering, loop"
                selected={preset === 'custom'}
                onPress={() => choose('custom')}
              />
            </View>
            {preset === 'custom' ? <CustomPanel /> : null}
          </>
        ) : (
          <View style={styles.mp4}>
            <Text style={styles.label}>Size</Text>
            <SegmentedControl
              options={MP4_WIDTH_SEG}
              value={mp4.width as (typeof MP4_WIDTHS)[number]}
              onChange={w => setExportSettings({ mp4: { ...mp4, width: w } })}
              accessibilityLabel="Video width"
            />
            <Text style={styles.label}>Quality</Text>
            <SegmentedControl
              options={QUALITY_SEG}
              value={mp4.quality}
              onChange={q => setExportSettings({ mp4: { ...mp4, quality: q } })}
              accessibilityLabel="Video quality"
            />
          </View>
        )}
        <Readout active={open} />
        <Button
          title={format === 'gif' ? 'Create GIF' : 'Create MP4'}
          onPress={create}
        />
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: color.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
  },
  grab: { backgroundColor: color.textFaint, width: 36 },
  content: { paddingHorizontal: 16, paddingTop: 4, gap: 14 },
  title: {
    fontFamily: font.semibold,
    fontSize: 20,
    lineHeight: 26,
    color: color.text,
  },
  cards: { flexDirection: 'row', gap: 8 },
  mp4: { gap: 8 },
  label: { fontFamily: font.medium, fontSize: 13, color: color.textMuted },
  readoutWrap: { alignItems: 'center', gap: 4 },
  readout: {
    fontFamily: font.semibold,
    fontSize: 16,
    lineHeight: 22,
    color: color.text,
    fontVariant: ['tabular-nums'],
  },
  readoutPending: { color: color.textMuted },
  warning: {
    fontFamily: font.medium,
    fontSize: 13,
    color: color.danger,
    textAlign: 'center',
  },
});
