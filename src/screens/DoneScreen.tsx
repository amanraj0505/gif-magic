import React, { useCallback, useState } from 'react';
import {
  Image,
  PermissionsAndroid,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from '../components/SafeAreaView';
import Video from 'react-native-video';
import GifPreview from '../../specs/GifPreviewNativeComponent';
import { Button, IconButton } from '../components/Button';
import {
  IconBack,
  IconDownload,
  IconEdit,
  IconPlus,
  IconShare,
} from '../components/icons';
import { TopBar } from '../components/TopBar';
import { useToast } from '../components/Toast';
import { formatBytes, formatSeconds } from '../lib/format';
import { GifMaker, friendlyMessage } from '../native/gifMaker';
import { useProjectStore } from '../store/projectStore';
import type { ScreenProps } from '../navigation/types';
import { color, font, radius } from '../theme';

/**
 * <Image> (Fresco) refuses GIFs above a fixed width × height × frames total and shows nothing, so
 * long or full-size exports play in the platform's streaming decoder instead (Android 9+).
 */
const NATIVE_GIF_PLAYER =
  Platform.OS === 'android' && Number(Platform.Version) >= 28;

async function ensureLegacyWritePermission(): Promise<boolean> {
  if (Platform.OS !== 'android' || Number(Platform.Version) > 28) return true;
  const r = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE,
  );
  return r === PermissionsAndroid.RESULTS.GRANTED;
}

export default function DoneScreen({ navigation }: ScreenProps<'Done'>) {
  const toast = useToast();
  const result = useProjectStore(s => s.lastResult);
  const fromRecents = useProjectStore(s => s.doneFromRecents);
  const reset = useProjectStore(s => s.reset);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const mime = result?.kind === 'mp4' ? 'video/mp4' : 'image/gif';

  const save = useCallback(async () => {
    if (!result || saving) return;
    setSaving(true);
    try {
      if (!(await ensureLegacyWritePermission())) {
        toast.show('Storage permission is needed to save', 'error');
        return;
      }
      await GifMaker.saveToGallery(result.path, mime);
      setSaved(true);
      toast.show('Saved to Pictures/GIFMagic');
    } catch (e) {
      toast.show(friendlyMessage(e), 'error');
    } finally {
      setSaving(false);
    }
  }, [result, saving, toast, mime]);

  const share = useCallback(() => {
    if (result)
      GifMaker.share(result.path, mime).catch(e =>
        toast.show(friendlyMessage(e), 'error'),
      );
  }, [result, toast, mime]);

  const back = useCallback(() => navigation.goBack(), [navigation]);
  const startNew = useCallback(() => {
    navigation.popToTop();
    if (!fromRecents) reset();
  }, [navigation, reset, fromRecents]);

  if (!result) {
    return <SafeAreaView style={styles.root} />;
  }

  const uri = 'file://' + result.path;
  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <TopBar
        left={
          <IconButton
            icon={IconBack}
            label={fromRecents ? 'Back' : 'Edit again'}
            tone="plain"
            onPress={back}
          />
        }
        title={result.kind === 'mp4' ? 'Your video' : 'Your GIF'}
      />
      <View style={styles.stage}>
        {result.kind === 'mp4' ? (
          <Video
            source={{ uri }}
            style={[
              styles.media,
              { aspectRatio: result.width / result.height },
            ]}
            resizeMode="contain"
            repeat
            muted
            accessibilityLabel="Exported video"
          />
        ) : NATIVE_GIF_PLAYER ? (
          <View
            style={[
              styles.media,
              styles.clip,
              { aspectRatio: result.width / result.height },
            ]}
            accessible
            accessibilityRole="image"
            accessibilityLabel="Exported GIF"
          >
            <GifPreview path={result.path} style={StyleSheet.absoluteFill} />
          </View>
        ) : (
          <Image
            source={{ uri }}
            style={[
              styles.media,
              { aspectRatio: result.width / result.height },
            ]}
            resizeMode="contain"
            accessibilityLabel="Exported GIF"
          />
        )}
      </View>
      <Text style={styles.info}>
        {`${formatBytes(result.bytes)} · ${result.width}×${result.height} · ${
          result.frames
        } frames · ${formatSeconds(result.durationMs)}`}
      </Text>
      <View style={styles.actions}>
        <Button
          title={saved ? 'Saved' : 'Save to gallery'}
          icon={IconDownload}
          onPress={save}
          loading={saving}
          disabled={saved}
        />
        <View style={styles.row}>
          <Button
            title="Share"
            variant="secondary"
            icon={IconShare}
            onPress={share}
            style={styles.flex}
          />
          {fromRecents ? null : (
            <Button
              title="Edit again"
              variant="secondary"
              icon={IconEdit}
              onPress={back}
              style={styles.flex}
            />
          )}
          <Button
            title="New"
            variant="secondary"
            icon={IconPlus}
            onPress={startNew}
            style={styles.flex}
          />
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.bg },
  stage: {
    flex: 1,
    marginHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  media: {
    width: '100%',
    maxHeight: '100%',
    borderRadius: radius.lg,
    backgroundColor: color.surface,
  },
  clip: { overflow: 'hidden' },
  info: {
    fontFamily: font.medium,
    fontSize: 14,
    lineHeight: 20,
    color: color.textMuted,
    textAlign: 'center',
    marginTop: 16,
    fontVariant: ['tabular-nums'],
  },
  actions: { padding: 16, gap: 10 },
  row: { flexDirection: 'row', gap: 8 },
  flex: { flex: 1, paddingHorizontal: 8 },
});
