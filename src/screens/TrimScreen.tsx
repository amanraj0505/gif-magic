import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { SafeAreaView } from '../components/SafeAreaView';
import Video, {
  type OnLoadData,
  type OnProgressData,
  type VideoRef,
} from 'react-native-video';
import { useSharedValue } from 'react-native-reanimated';
import { Button, IconButton } from '../components/Button';
import { Filmstrip } from '../components/Filmstrip';
import { ICON_STROKE, IconPlay, IconX } from '../components/icons';
import { TopBar } from '../components/TopBar';
import { useToast } from '../components/Toast';
import { MAX_SELECTION_MS, useProjectStore } from '../store/projectStore';
import { STRIP_DP, useThumbnails } from '../features/studio/useThumbnails';
import { deleteDraft, loadDraft } from '../features/drafts/drafts';
import type { ScreenProps } from '../navigation/types';
import { color, radius } from '../theme';

const SCRUB_INTERVAL_MS = 120;

export default function TrimScreen({ navigation }: ScreenProps<'Trim'>) {
  const toast = useToast();
  const source = useProjectStore(s => s.source);
  const trim = useProjectStore(s => s.trim);
  const fps = useProjectStore(s => s.fps);
  const speed = useProjectStore(s => s.speed);
  const setTrim = useProjectStore(s => s.setTrim);

  const video = useRef<VideoRef>(null);
  // The player only exists while Trim is focused: it doesn't decode behind Studio, and it gets a
  // fresh surface on return (a frozen screen's video surface comes back black).
  const focused = useIsFocused();
  const [paused, setPaused] = useState(false);
  // react-native-video keeps reporting progress while paused; ignore it so nothing re-renders.
  const pausedRef = useRef(false);
  pausedRef.current = paused;
  const playhead = useSharedValue(-1);
  const range = useRef(trim);
  range.current = trim;
  const scrubbing = useRef(false);
  const lastScrub = useRef(0);

  const thumbs = useThumbnails(source?.uri, source?.durationMs ?? 0, m =>
    toast.show(m, 'error'),
  );

  const onLoad = useCallback((_: OnLoadData) => {
    video.current?.seek(range.current.startMs / 1000);
  }, []);

  // Loop only within the selected range.
  const onProgress = useCallback(
    (p: OnProgressData) => {
      if (scrubbing.current || pausedRef.current) return;
      const ms = p.currentTime * 1000;
      if (ms >= range.current.endMs || ms < range.current.startMs - 250) {
        video.current?.seek(range.current.startMs / 1000);
        playhead.value = range.current.startMs;
      } else {
        playhead.value = ms;
      }
    },
    [playhead],
  );
  const onEnd = useCallback(
    () => video.current?.seek(range.current.startMs / 1000),
    [],
  );

  const onScrub = useCallback((ms: number) => {
    scrubbing.current = true;
    const now = Date.now();
    if (now - lastScrub.current < SCRUB_INTERVAL_MS) return;
    lastScrub.current = now;
    setPaused(true);
    video.current?.seek(ms / 1000, 100);
  }, []);
  const onScrubEnd = useCallback(() => {
    scrubbing.current = false;
    video.current?.seek(range.current.startMs / 1000);
    setPaused(false);
  }, []);

  const onChange = useCallback(
    (startMs: number, endMs: number) => {
      range.current = { startMs, endMs };
      setTrim(startMs, endMs);
    },
    [setTrim],
  );
  const onLimit = useCallback(
    () => toast.show('GIFs can be up to 30 seconds'),
    [toast],
  );

  const close = useCallback(() => navigation.goBack(), [navigation]);

  // Leaving Trim for Home (✕ or system back): confirm discarding the draft (§2.2).
  useEffect(
    () =>
      navigation.addListener('beforeRemove', e => {
        // Only when the user leaves from Trim itself (not e.g. Done → New popping the stack).
        if (!navigation.isFocused()) return;
        const { draftId } = useProjectStore.getState();
        if (!draftId || !loadDraft(draftId)) return;
        e.preventDefault();
        Alert.alert(
          'Discard this project?',
          'Keep it as a draft to finish later, or discard it.',
          [
            { text: 'Keep editing', style: 'cancel' },
            {
              text: 'Keep draft',
              onPress: () => navigation.dispatch(e.data.action),
            },
            {
              text: 'Discard',
              style: 'destructive',
              onPress: () => {
                useProjectStore.getState().reset();
                deleteDraft(draftId).catch(() => {});
                navigation.dispatch(e.data.action);
              },
            },
          ],
        );
      }),
    [navigation],
  );
  const next = useCallback(() => navigation.navigate('Studio'), [navigation]);

  if (!source) {
    return (
      <SafeAreaView style={styles.root}>
        <TopBar
          left={<IconButton icon={IconX} label="Close" onPress={close} />}
          title="Trim"
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <TopBar
        left={<IconButton icon={IconX} label="Close" onPress={close} />}
        title="Trim"
        right={<Button title="Next" compact onPress={next} />}
      />
      <View style={styles.preview}>
        {focused ? (
          <Video
            ref={video}
            source={{ uri: source.uri }}
            style={StyleSheet.absoluteFill}
            resizeMode="contain"
            paused={paused}
            muted
            repeat={false}
            progressUpdateInterval={50}
            onLoad={onLoad}
            onProgress={onProgress}
            onEnd={onEnd}
            onError={() => {
              Alert.alert('Video unavailable', "This video can't be played.");
            }}
          />
        ) : null}
        {/* media3's PlayerView swallows touches, so taps go to a transparent layer above it. */}
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => setPaused(p => !p)}
          accessibilityRole="button"
          accessibilityLabel={paused ? 'Play' : 'Pause'}
        >
          {paused ? (
            <View style={styles.play} pointerEvents="none">
              <IconPlay
                size={28}
                color={color.text}
                strokeWidth={ICON_STROKE}
              />
            </View>
          ) : null}
        </Pressable>
      </View>
      <View style={styles.bottom}>
        <Filmstrip
          thumbs={thumbs}
          durationMs={source.durationMs}
          startMs={trim.startMs}
          endMs={trim.endMs}
          maxSelectionMs={MAX_SELECTION_MS}
          height={STRIP_DP}
          speed={speed}
          fps={fps}
          onChange={onChange}
          onScrub={onScrub}
          onScrubEnd={onScrubEnd}
          onLimit={onLimit}
          playheadMs={playhead}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.bg },
  preview: {
    flex: 1,
    marginHorizontal: 16,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: color.surface,
  },
  play: {
    position: 'absolute',
    alignSelf: 'center',
    top: '50%',
    marginTop: -32,
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottom: { paddingHorizontal: 16, paddingTop: 24, paddingBottom: 24 },
});
