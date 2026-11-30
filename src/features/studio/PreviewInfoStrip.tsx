import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useEstimate } from '../export/useEstimate';
import { useExportPlan } from '../export/useExportPlan';
import { formatBytes } from '../../lib/format';
import { useProjectStore } from '../../store/projectStore';
import { color, font, radius } from '../../theme';

/** Height of the strip under the Studio preview (the preview gives this up). */
export const INFO_STRIP_HEIGHT = 32;

/**
 * Thin strip under the preview: fps · speed · frames on the left, the live output size estimate
 * (current export settings) on the right. Isolated so its updates never re-render the Studio tree.
 */
export const PreviewInfoStrip = memo(function PreviewInfoStripImpl({
  frames,
  estimate,
}: {
  frames: number;
  /**
   * Run the estimate. Off while the export sheet is open (it shows its own, and a newer native
   * estimate cancels an older one) and while exporting.
   */
  estimate: boolean;
}) {
  const fps = useProjectStore(s => s.fps);
  const speed = useProjectStore(s => s.speed);
  const plan = useExportPlan();
  const { bytes, pending } = useEstimate(plan, estimate);
  const kind = plan?.format === 'mp4' ? 'MP4' : 'GIF';
  const size = bytes == null ? '≈ …' : `≈ ${formatBytes(bytes)}`;
  return (
    <View style={styles.strip} pointerEvents="none">
      <Text style={styles.info} numberOfLines={1}>
        {`${fps} fps · ${speed.toFixed(
          speed % 1 === 0 ? 1 : 2,
        )}× · ${frames} frames`}
      </Text>
      {plan ? (
        <Text
          style={[styles.size, pending && styles.pending]}
          numberOfLines={1}
          accessibilityLabel={`Estimated ${kind} size ${size}`}
          accessibilityLiveRegion="polite"
        >
          {size}
          <Text style={styles.kind}>{` ${kind}`}</Text>
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  strip: {
    height: INFO_STRIP_HEIGHT,
    marginTop: 8,
    marginHorizontal: 16,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  info: {
    flexShrink: 1,
    fontFamily: font.medium,
    fontSize: 12,
    lineHeight: 16,
    color: color.textMuted,
    fontVariant: ['tabular-nums'],
  },
  size: {
    fontFamily: font.semibold,
    fontSize: 13,
    lineHeight: 18,
    color: color.accent,
    fontVariant: ['tabular-nums'],
  },
  kind: { fontFamily: font.medium, fontSize: 11, color: color.textMuted },
  pending: { opacity: 0.55 },
});
