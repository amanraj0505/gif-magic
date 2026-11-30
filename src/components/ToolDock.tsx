import React, { memo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { color, font, radius } from '../theme';
import {
  ICON_STROKE,
  IconCrop,
  IconDirection,
  IconFps,
  IconFrames,
  IconSpeed,
  IconSticker,
  IconText,
  IconTrim,
} from './icons';

export type ToolId =
  | 'trim'
  | 'crop'
  | 'speed'
  | 'direction'
  | 'fps'
  | 'text'
  | 'sticker'
  | 'frames';

export const TOOLS: readonly {
  id: ToolId;
  label: string;
  icon: React.ComponentType<{
    size?: number;
    color?: string;
    strokeWidth?: number;
  }>;
}[] = [
  { id: 'trim', label: 'Trim', icon: IconTrim },
  { id: 'crop', label: 'Crop', icon: IconCrop },
  { id: 'speed', label: 'Speed', icon: IconSpeed },
  { id: 'direction', label: 'Direction', icon: IconDirection },
  { id: 'fps', label: 'FPS', icon: IconFps },
  { id: 'text', label: 'Text', icon: IconText },
  { id: 'sticker', label: 'Sticker', icon: IconSticker },
  { id: 'frames', label: 'Frames', icon: IconFrames },
];

/** Floating glass dock; active tool gets an accent icon and a dot under its label. */
export const ToolDock = memo(function ToolDockImpl({
  active,
  onSelect,
}: {
  active: ToolId | null;
  onSelect: (id: ToolId) => void;
}) {
  return (
    <View style={styles.dock}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
      >
        {TOOLS.map(t => {
          const on = t.id === active;
          const Icon = t.icon;
          return (
            <Pressable
              key={t.id}
              accessibilityRole="tab"
              accessibilityLabel={t.label}
              accessibilityState={{ selected: on }}
              onPress={() => onSelect(t.id)}
              style={({ pressed }) => [styles.tool, pressed && styles.pressed]}
            >
              <Icon
                size={22}
                color={on ? color.accent : color.text}
                strokeWidth={ICON_STROKE}
              />
              <Text style={[styles.label, on && styles.labelOn]}>
                {t.label}
              </Text>
              <View style={[styles.dot, on && styles.dotOn]} />
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  dock: {
    borderRadius: radius.xl,
    backgroundColor: color.glass,
    borderWidth: 1,
    borderColor: color.stroke,
    overflow: 'hidden',
  },
  row: { paddingHorizontal: 8, paddingVertical: 8 },
  tool: {
    width: 64,
    minHeight: 60,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  pressed: { opacity: 0.7 },
  label: {
    fontFamily: font.medium,
    fontSize: 11,
    lineHeight: 14,
    color: color.textMuted,
  },
  labelOn: { color: color.text },
  dot: { width: 4, height: 4, borderRadius: 2, backgroundColor: 'transparent' },
  dotOn: { backgroundColor: color.accent },
});
