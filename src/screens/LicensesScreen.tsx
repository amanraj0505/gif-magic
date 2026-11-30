import React, { useCallback, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ListRenderItem,
} from 'react-native';
import { SafeAreaView } from '../components/SafeAreaView';
import { IconButton } from '../components/Button';
import { IconBack } from '../components/icons';
import { TopBar } from '../components/TopBar';
import {
  LICENSES,
  type LicenseEntry,
} from '../features/licenses/licenses.generated';
import type { ScreenProps } from '../navigation/types';
import { color, font, radius } from '../theme';

const Item = React.memo(function ItemImpl({ item }: { item: LicenseEntry }) {
  const [open, setOpen] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`${item.name}, ${item.license}`}
      onPress={() => setOpen(o => !o)}
      style={styles.item}
    >
      <View style={styles.head}>
        <Text style={styles.name}>
          {item.name}
          {item.version ? (
            <Text style={styles.version}>{`  ${item.version}`}</Text>
          ) : null}
        </Text>
        <Text style={styles.license}>{item.license}</Text>
      </View>
      {open ? (
        <Text style={styles.text} selectable>
          {item.text}
        </Text>
      ) : null}
    </Pressable>
  );
});

export default function LicensesScreen({
  navigation,
}: ScreenProps<'Licenses'>) {
  const renderItem: ListRenderItem<LicenseEntry> = useCallback(
    ({ item }) => <Item item={item} />,
    [],
  );
  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <TopBar
        left={
          <IconButton
            icon={IconBack}
            label="Back"
            tone="plain"
            onPress={navigation.goBack}
          />
        }
        title="Licenses"
      />
      <FlatList
        data={LICENSES}
        keyExtractor={l => l.name}
        renderItem={renderItem}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <Text style={styles.intro}>
            GIFMagic is built with these open-source fonts and libraries. Tap
            one to read its license.
          </Text>
        }
        ItemSeparatorComponent={Separator}
      />
    </SafeAreaView>
  );
}

const Separator = () => <View style={styles.sep} />;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.bg },
  list: { paddingHorizontal: 16, paddingBottom: 32 },
  intro: {
    fontFamily: font.regular,
    fontSize: 14,
    lineHeight: 20,
    color: color.textMuted,
    marginBottom: 12,
  },
  item: { paddingVertical: 12, minHeight: 44 },
  head: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: 12,
  },
  name: {
    flex: 1,
    fontFamily: font.medium,
    fontSize: 15,
    lineHeight: 20,
    color: color.text,
  },
  version: { fontFamily: font.regular, fontSize: 12, color: color.textFaint },
  license: { fontFamily: font.medium, fontSize: 12, color: color.accent },
  text: {
    marginTop: 10,
    padding: 12,
    borderRadius: radius.md,
    backgroundColor: color.surface,
    fontFamily: 'SpaceMono-Regular',
    fontSize: 11,
    lineHeight: 16,
    color: color.textMuted,
  },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: color.stroke },
});
