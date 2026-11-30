import React, { memo, useCallback, useState } from 'react';
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ListRenderItem,
} from 'react-native';
import { Chip } from '../../components/Chip';
import { hapticTick } from '../../lib/haptics';
import { useProjectStore } from '../../store/projectStore';
import { color, font } from '../../theme';
import { EMOJI_CATEGORIES } from './emoji';

const COLUMNS = 8;
const CELL = 40;

export const StickerPanel = memo(function StickerPanelImpl() {
  const [cat, setCat] = useState(EMOJI_CATEGORIES[0].id);
  const addLayer = useProjectStore(s => s.addLayer);
  const emoji = EMOJI_CATEGORIES.find(c => c.id === cat)?.emoji ?? [];
  const add = useCallback(
    (e: string) => {
      hapticTick();
      addLayer({ kind: 'emoji', content: e });
    },
    [addLayer],
  );
  const renderItem: ListRenderItem<string> = useCallback(
    ({ item }) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Add ${item}`}
        onPress={() => add(item)}
        style={styles.cell}
      >
        <Text style={styles.emoji}>{item}</Text>
      </Pressable>
    ),
    [add],
  );
  return (
    <>
      <Text style={styles.title}>Stickers</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
      >
        {EMOJI_CATEGORIES.map(c => (
          <Chip
            key={c.id}
            label={c.label}
            selected={c.id === cat}
            onPress={() => setCat(c.id)}
          />
        ))}
      </ScrollView>
      <View style={styles.grid}>
        <FlatList
          key={cat}
          data={emoji}
          numColumns={COLUMNS}
          keyExtractor={e => e}
          renderItem={renderItem}
          getItemLayout={(_, index) => ({
            length: CELL,
            offset: CELL * Math.floor(index / COLUMNS),
            index,
          })}
          columnWrapperStyle={styles.colWrap}
        />
      </View>
    </>
  );
});

const styles = StyleSheet.create({
  title: {
    fontFamily: font.semibold,
    fontSize: 16,
    lineHeight: 22,
    color: color.text,
  },
  chips: { gap: 8 },
  grid: { height: CELL * 3 + 8 },
  colWrap: { justifyContent: 'space-between' },
  cell: {
    width: CELL,
    height: CELL,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emoji: { fontSize: 26 },
});
