import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { ICON_STROKE, IconPlus, IconTrash } from '../../components/icons';
import { Slider } from '../../components/Slider';
import { hapticTick } from '../../lib/haptics';
import {
  useProjectStore,
  type OverlayFont,
  type OverlayLayer,
} from '../../store/projectStore';
import { color, font, radius } from '../../theme';
import { FONT_RN } from './content';
import { MAX_SCALE, MIN_SCALE } from './geometry';
import { useOverlayShared } from './OverlayContext';

const FONTS: readonly { id: OverlayFont; label: string }[] = [
  { id: 'Inter', label: 'Inter' },
  { id: 'Anton', label: 'Anton' },
  { id: 'Pacifico', label: 'Pacifico' },
  { id: 'SpaceMono', label: 'Mono' },
];
const SWATCHES = [
  '#FFFFFF',
  '#0B0B0F',
  '#C6FF3D',
  '#FF5A5F',
  '#FFD23F',
  '#3DA5FF',
  '#B36BFF',
  '#FF8FD1',
];
const TEXT_COMMIT_MS = 400;

const Editor = memo(function EditorImpl({ layer }: { layer: OverlayLayer }) {
  const updateLayer = useProjectStore(s => s.updateLayer);
  const removeLayer = useProjectStore(s => s.removeLayer);
  const { poses, selected } = useOverlayShared();
  const [text, setText] = useState(layer.content);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const style = layer.style ?? {
    outline: false,
    shadow: false,
    background: false,
  };

  // A different layer got selected: show its text.
  useEffect(() => setText(layer.content), [layer.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Typing commits after a short pause (one undo step per pause, not per keystroke).
  const onChangeText = useCallback(
    (t: string) => {
      setText(t);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(
        () => updateLayer(layer.id, { content: t }),
        TEXT_COMMIT_MS,
      );
    },
    [layer.id, updateLayer],
  );
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    if (text !== layer.content) updateLayer(layer.id, { content: text });
  }, [text, layer.id, layer.content, updateLayer]);

  const onLiveScale = useCallback(
    (v: number) => {
      'worklet';
      const i = selected.value;
      if (i < 0 || !poses.value[i]) return;
      const list = poses.value.slice();
      list[i] = { ...list[i], scale: v };
      poses.value = list;
    },
    [poses, selected],
  );

  const toggle = (k: keyof typeof style) => {
    hapticTick();
    updateLayer(layer.id, { style: { ...style, [k]: !style[k] } });
  };

  return (
    <View style={styles.editor}>
      <View style={styles.row}>
        <TextInput
          value={text}
          onChangeText={onChangeText}
          onBlur={flush}
          onSubmitEditing={flush}
          placeholder="Type something"
          placeholderTextColor={color.textFaint}
          style={styles.input}
          selectionColor={color.accent}
          multiline
          maxLength={120}
          accessibilityLabel="Layer text"
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Delete text"
          onPress={() => removeLayer(layer.id)}
          hitSlop={8}
          style={styles.iconBtn}
        >
          <IconTrash size={20} color={color.danger} strokeWidth={ICON_STROKE} />
        </Pressable>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.gap}
      >
        {FONTS.map(f => {
          const on = (layer.font ?? 'Inter') === f.id;
          return (
            <Pressable
              key={f.id}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`Font ${f.label}`}
              onPress={() => {
                hapticTick();
                updateLayer(layer.id, { font: f.id });
              }}
              style={[styles.fontChip, on && styles.fontChipOn]}
            >
              <Text
                style={[
                  styles.fontLabel,
                  { fontFamily: FONT_RN[f.id] },
                  on && styles.fontLabelOn,
                ]}
              >
                {f.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <View style={styles.row}>
        {SWATCHES.map(c => {
          const on = (layer.color ?? '#FFFFFF') === c;
          return (
            <Pressable
              key={c}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`Color ${c}`}
              onPress={() => {
                hapticTick();
                updateLayer(layer.id, { color: c });
              }}
              hitSlop={4}
              style={[
                styles.swatch,
                { backgroundColor: c },
                on && styles.swatchOn,
              ]}
            />
          );
        })}
      </View>
      <View style={styles.row}>
        <Slider
          min={MIN_SCALE}
          max={Math.min(4, MAX_SCALE)}
          value={layer.scale}
          onLive={onLiveScale}
          onCommit={v => updateLayer(layer.id, { scale: v })}
          accessibilityLabel="Text size"
        />
        <Chip
          label="Outline"
          selected={style.outline}
          onPress={() => toggle('outline')}
        />
        <Chip
          label="Shadow"
          selected={style.shadow}
          onPress={() => toggle('shadow')}
        />
        <Chip
          label="Pill"
          selected={style.background}
          onPress={() => toggle('background')}
        />
      </View>
    </View>
  );
});

export const TextPanel = memo(function TextPanelImpl() {
  const layer = useProjectStore(s =>
    s.layers.find(l => l.id === s.selectedLayerId && l.kind === 'text'),
  );
  const addLayer = useProjectStore(s => s.addLayer);
  const add = useCallback(() => {
    hapticTick();
    addLayer({
      kind: 'text',
      content: 'Your text',
      font: 'Inter',
      color: '#FFFFFF',
      style: { outline: true, shadow: false, background: false },
    });
  }, [addLayer]);

  return (
    <>
      <View style={styles.head}>
        <Text style={styles.title}>Text</Text>
        <Button title="Add text" compact icon={IconPlus} onPress={add} />
      </View>
      {layer ? (
        <Editor layer={layer} />
      ) : (
        <Text style={styles.hint}>
          Add a text, or tap one on the preview to edit it.
        </Text>
      )}
    </>
  );
});

const styles = StyleSheet.create({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontFamily: font.semibold,
    fontSize: 16,
    lineHeight: 22,
    color: color.text,
  },
  hint: {
    fontFamily: font.regular,
    fontSize: 14,
    lineHeight: 20,
    color: color.textMuted,
  },
  editor: { gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  gap: { gap: 8 },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 88,
    borderRadius: radius.md,
    backgroundColor: color.surfaceRaised,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: color.text,
    fontFamily: font.medium,
    fontSize: 16,
  },
  iconBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fontChip: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: color.surfaceRaised,
    justifyContent: 'center',
  },
  fontChipOn: { backgroundColor: color.accent },
  fontLabel: { fontSize: 15, color: color.text },
  fontLabelOn: { color: color.accentInk },
  swatch: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    borderColor: color.stroke,
  },
  swatchOn: { borderColor: color.accent, transform: [{ scale: 1.12 }] },
});
