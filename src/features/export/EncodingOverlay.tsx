import React, { memo, useEffect, useState } from 'react';
import { Alert, BackHandler, StyleSheet, Text, View } from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  ReduceMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Button } from '../../components/Button';
import { ProgressRing } from '../../components/ProgressRing';
import { GifMaker, STAGE_LABELS } from '../../native/gifMaker';
import { color, font } from '../../theme';

/** Full-screen encode overlay: progress ring (animated on the UI thread), stage, Cancel. */
export const EncodingOverlay = memo(function EncodingOverlayImpl({
  jobId,
  onCancel,
}: {
  jobId: string;
  onCancel: () => void;
}) {
  const progress = useSharedValue(0);
  const [percent, setPercent] = useState(0);
  const [stage, setStage] = useState('reading');

  useEffect(() => {
    GifMaker.setKeepScreenOn(true);
    const unsubscribe = GifMaker.onProgress(e => {
      if (e.jobId !== jobId) return;
      progress.value = withTiming(e.progress, { duration: 120 });
      setPercent(Math.round(e.progress * 100));
      setStage(e.stage);
    });
    return () => {
      unsubscribe();
      GifMaker.setKeepScreenOn(false);
    };
  }, [jobId, progress]);

  // Android back = cancel confirmation.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      Alert.alert('Cancel export?', 'Your edits are kept.', [
        { text: 'Keep going', style: 'cancel' },
        { text: 'Cancel export', style: 'destructive', onPress: onCancel },
      ]);
      return true;
    });
    return () => sub.remove();
  }, [onCancel]);

  return (
    <Animated.View
      entering={FadeIn.duration(180).reduceMotion(ReduceMotion.System)}
      exiting={FadeOut.duration(160).reduceMotion(ReduceMotion.System)}
      style={styles.overlay}
      accessibilityViewIsModal
    >
      <View style={styles.ringWrap}>
        <ProgressRing progress={progress} />
        <View style={styles.center}>
          <Text
            style={styles.percent}
            accessibilityLiveRegion="polite"
          >{`${percent}%`}</Text>
        </View>
      </View>
      <Text style={styles.stage}>{STAGE_LABELS[stage] ?? 'Working…'}</Text>
      <Button
        title="Cancel"
        variant="secondary"
        onPress={onCancel}
        style={styles.cancel}
      />
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(11,11,15,0.94)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 20,
    zIndex: 100,
  },
  ringWrap: {
    width: 168,
    height: 168,
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  percent: {
    fontFamily: font.bold,
    fontSize: 34,
    lineHeight: 40,
    color: color.text,
    fontVariant: ['tabular-nums'],
  },
  stage: {
    fontFamily: font.medium,
    fontSize: 16,
    lineHeight: 22,
    color: color.textMuted,
  },
  cancel: { minWidth: 160, marginTop: 12 },
});
