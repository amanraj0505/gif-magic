import React, { memo, useCallback, useMemo } from 'react';
import {
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ListRenderItem,
} from 'react-native';
import { hapticTick } from '../../lib/haptics';
import { forwardFrameCount } from '../../lib/timeline';
import { useProjectStore } from '../../store/projectStore';
import { color, font, radius } from '../../theme';
import { PanelHeader } from './PanelHeader';

const TILE_H = 64;
const GAP = 4;

interface Props {
  /** Preview JPEG per forward frame (may be shorter while previews load). */
  paths: readonly string[];
}

/** Full-frame JPEG placement inside a tile so only the crop region shows. */
interface TileImage {
  width: number;
  height: number;
  left: number;
  top: number;
}

const Frame = memo(function FrameImpl(props: {
  index: number;
  uri?: string;
  width: number;
  image: TileImage;
  excluded: boolean;
  onToggle: (i: number) => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={`Frame ${props.index + 1}`}
      accessibilityState={{ checked: !props.excluded }}
      onPress={() => props.onToggle(props.index)}
      style={[styles.tile, { width: props.width }]}
    >
      {props.uri ? (
        <Image
          source={{ uri: props.uri }}
          style={[styles.img, props.image]}
          resizeMode="stretch"
          resizeMethod="resize"
          fadeDuration={0}
        />
      ) : null}
      {props.excluded ? (
        <View style={styles.excluded} pointerEvents="none">
          <View style={styles.slash} />
        </View>
      ) : null}
      <Text style={styles.num}>{props.index + 1}</Text>
    </Pressable>
  );
});

/** The sampled forward frames; tap to exclude/include. Exclusions reorder the preview instantly. */
export const FramesPanel = memo(function FramesPanelImpl({ paths }: Props) {
  const source = useProjectStore(s => s.source);
  const trim = useProjectStore(s => s.trim);
  const speed = useProjectStore(s => s.speed);
  const fps = useProjectStore(s => s.fps);
  const excludedFrames = useProjectStore(s => s.excludedFrames);
  const crop = useProjectStore(s => s.crop);
  const toggleFrame = useProjectStore(s => s.toggleFrame);
  const resetFrames = useProjectStore(s => s.resetFrames);

  const n = forwardFrameCount(trim.startMs, trim.endMs, speed, fps);
  const data = useMemo(() => Array.from({ length: n }, (_, i) => i), [n]);
  const excluded = useMemo(() => new Set(excludedFrames), [excludedFrames]);
  const c = crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const aspect = source ? (c.w * source.width) / (c.h * source.height) : 1;
  const tileW = Math.round(Math.min(110, Math.max(36, TILE_H * aspect)));
  const image = useMemo<TileImage>(() => {
    const fw = tileW / c.w;
    const fh = TILE_H / c.h;
    return { width: fw, height: fh, left: -c.x * fw, top: -c.y * fh };
  }, [tileW, c.x, c.y, c.w, c.h]);

  const onToggle = useCallback(
    (i: number) => {
      const s = useProjectStore.getState();
      // Keep at least one frame.
      if (!s.excludedFrames.includes(i) && s.excludedFrames.length >= n - 1)
        return;
      hapticTick();
      toggleFrame(i);
    },
    [toggleFrame, n],
  );

  const renderItem: ListRenderItem<number> = useCallback(
    ({ item }) => (
      <Frame
        index={item}
        uri={paths[item]}
        width={tileW}
        image={image}
        excluded={excluded.has(item)}
        onToggle={onToggle}
      />
    ),
    [paths, tileW, image, excluded, onToggle],
  );
  const getItemLayout = useCallback(
    (_: ArrayLike<number> | null | undefined, index: number) => ({
      length: tileW + GAP,
      offset: (tileW + GAP) * index,
      index,
    }),
    [tileW],
  );

  return (
    <>
      <PanelHeader
        title="Frames"
        value={`${n - excludedFrames.length} of ${n}`}
        onReset={resetFrames}
        resetDisabled={excludedFrames.length === 0}
      />
      <FlatList
        horizontal
        data={data}
        keyExtractor={String}
        renderItem={renderItem}
        getItemLayout={getItemLayout}
        extraData={excludedFrames}
        showsHorizontalScrollIndicator={false}
        removeClippedSubviews
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={5}
        ItemSeparatorComponent={Separator}
        style={{ height: TILE_H }}
      />
    </>
  );
});

const Separator = () => <View style={{ width: GAP }} />;

const styles = StyleSheet.create({
  tile: {
    height: TILE_H,
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: color.surfaceRaised,
  },
  img: { position: 'absolute' },
  excluded: {
    ...StyleSheet.absoluteFill,
    backgroundColor: color.dimOverlay,
    alignItems: 'center',
    justifyContent: 'center',
  },
  slash: {
    width: 2,
    height: TILE_H * 1.2,
    backgroundColor: color.danger,
    transform: [{ rotate: '35deg' }],
  },
  num: {
    position: 'absolute',
    left: 4,
    bottom: 2,
    fontFamily: font.medium,
    fontSize: 10,
    color: color.text,
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowRadius: 2,
  },
});
