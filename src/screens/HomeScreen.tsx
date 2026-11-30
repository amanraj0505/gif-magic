import React, { useCallback, useMemo, useState } from 'react';
import {
  Alert,
  BackHandler,
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ListRenderItem,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SafeAreaView } from '../components/SafeAreaView';
import { SvgXml } from 'react-native-svg';
import { BRAND_GLYPH_SVG } from '../components/brandGlyph';
import { Button, IconButton } from '../components/Button';
import {
  ICON_STROKE,
  IconCheck,
  IconFilm,
  IconSettings,
  IconTrash,
} from '../components/icons';
import { useToast } from '../components/Toast';
import {
  deleteDraft,
  listDrafts,
  loadDraft,
  type DraftEntry,
} from '../features/drafts/drafts';
import {
  deleteExports,
  listExports,
  pruneExports,
  seedRecentsForPerfTest,
  type ExportEntry,
} from '../features/recents/recents';
import { formatSeconds } from '../lib/format';
import { hapticTick } from '../lib/haptics';
import { GifMaker, friendlyMessage } from '../native/gifMaker';
import { useProjectStore } from '../store/projectStore';
import type { ScreenProps } from '../navigation/types';
import { color, font, radius, type } from '../theme';

const COLUMNS = 3;
const GAP = 8;
const PAD = 16;
const DRAFT_W = 112;
const DRAFT_H = 84;

const DraftItem = React.memo(function DraftItemImpl(props: {
  item: DraftEntry;
  onOpen: (d: DraftEntry) => void;
  onDelete: (d: DraftEntry) => void;
}) {
  const d = props.item;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Draft, ${formatSeconds(d.durationMs)}`}
      accessibilityHint="Opens the draft. Long-press to delete."
      onPress={() => props.onOpen(d)}
      onLongPress={() => props.onDelete(d)}
      style={({ pressed }) => [styles.draft, pressed && styles.pressed]}
    >
      {d.thumbPath ? (
        <Image
          source={{ uri: 'file://' + d.thumbPath }}
          style={styles.draftImg}
          resizeMode="cover"
          fadeDuration={0}
        />
      ) : null}
      <View style={styles.badge}>
        <Text style={styles.badgeText}>{formatSeconds(d.durationMs)}</Text>
      </View>
    </Pressable>
  );
});

const RecentItem = React.memo(function RecentItemImpl(props: {
  item: ExportEntry;
  size: number;
  /** Selection mode: taps toggle instead of opening. */
  selecting: boolean;
  selected: boolean;
  onPress: (e: ExportEntry) => void;
  onLongPress: (e: ExportEntry) => void;
}) {
  const e = props.item;
  const what = `${e.kind === 'mp4' ? 'Video' : 'GIF'}, ${e.width} by ${
    e.height
  }`;
  return (
    <Pressable
      accessibilityRole={props.selecting ? 'checkbox' : 'button'}
      accessibilityLabel={what}
      accessibilityState={props.selecting ? { checked: props.selected } : {}}
      accessibilityHint={
        props.selecting
          ? 'Toggles selection.'
          : 'Opens it. Long-press to select several.'
      }
      onPress={() => props.onPress(e)}
      onLongPress={() => props.onLongPress(e)}
      style={({ pressed }) => [
        styles.tile,
        { width: props.size, height: props.size },
        pressed && styles.pressed,
      ]}
    >
      {/* Static poster only: GIFs animate on the Done screen, never in the grid. */}
      <Image
        source={{ uri: 'file://' + e.posterPath }}
        style={styles.tileImg}
        resizeMode="cover"
        resizeMethod="resize"
        fadeDuration={0}
      />
      {e.kind === 'mp4' ? (
        <View style={[styles.badge, styles.kind]}>
          <Text style={styles.badgeText}>MP4</Text>
        </View>
      ) : null}
      {props.selecting ? (
        <>
          {props.selected ? (
            <View style={styles.tileSelected} pointerEvents="none" />
          ) : null}
          <View
            style={[styles.check, props.selected && styles.checkOn]}
            pointerEvents="none"
          >
            {props.selected ? (
              <IconCheck size={14} color={color.accentInk} strokeWidth={3} />
            ) : null}
          </View>
        </>
      ) : null}
    </Pressable>
  );
});

export default function HomeScreen({ navigation }: ScreenProps<'Home'>) {
  const toast = useToast();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const startProject = useProjectStore(s => s.startProject);
  const restoreProject = useProjectStore(s => s.restoreProject);
  const setLastResult = useProjectStore(s => s.setLastResult);
  const [busy, setBusy] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  // Synchronous MMKV reads: Home renders its lists on the first frame.
  const [drafts, setDrafts] = useState<DraftEntry[]>(() => listDrafts());
  const [recents, setRecents] = useState<ExportEntry[]>(() => listExports());
  // Recent multi-select: null = normal mode, otherwise the selected entry ids.
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const selecting = selection !== null;

  useFocusEffect(
    useCallback(() => {
      setDrafts(listDrafts());
      setRecents(listExports());
      let alive = true;
      pruneExports().then(kept => alive && setRecents(kept));
      return () => {
        alive = false;
      };
    }, []),
  );

  const tile = Math.floor((width - PAD * 2 - GAP * (COLUMNS - 1)) / COLUMNS);

  const choose = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const info = await GifMaker.pickVideo();
      if (info) {
        startProject(info);
        navigation.navigate('Trim');
      }
    } catch (e) {
      toast.show(friendlyMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  }, [busy, navigation, startProject, toast]);

  const removeDraft = useCallback(async (d: DraftEntry) => {
    await deleteDraft(d.id);
    setDrafts(listDrafts());
  }, []);

  const openDraft = useCallback(
    async (d: DraftEntry) => {
      const data = loadDraft(d.id);
      if (!data) {
        await removeDraft(d);
        return;
      }
      try {
        // The picked video may have been deleted or its access revoked since.
        await GifMaker.getVideoInfo(data.source.uri);
      } catch {
        Alert.alert(
          'Video unavailable',
          "The original video for this draft can't be opened anymore.",
          [
            { text: 'Keep draft', style: 'cancel' },
            {
              text: 'Delete draft',
              style: 'destructive',
              onPress: () => removeDraft(d),
            },
          ],
        );
        return;
      }
      restoreProject(d.id, data);
      navigation.navigate('Studio');
    },
    [navigation, restoreProject, removeDraft],
  );

  const confirmDeleteDraft = useCallback(
    (d: DraftEntry) =>
      Alert.alert('Delete draft?', 'This removes the draft and its edits.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => removeDraft(d) },
      ]),
    [removeDraft],
  );

  const openRecent = useCallback(
    (e: ExportEntry) => {
      setLastResult(e, true);
      navigation.navigate('Done');
    },
    [navigation, setLastResult],
  );

  const toggleRecent = useCallback((e: ExportEntry) => {
    setSelection(sel => {
      const next = new Set(sel ?? []);
      if (next.has(e.id)) next.delete(e.id);
      else next.add(e.id);
      return next;
    });
  }, []);
  // Long-press enters selection mode with that tile selected (or toggles it when already in it).
  const longPressRecent = useCallback(
    (e: ExportEntry) => {
      hapticTick();
      toggleRecent(e);
    },
    [toggleRecent],
  );
  const pressRecent = selecting ? toggleRecent : openRecent;

  const startSelecting = useCallback(() => setSelection(new Set()), []);
  const cancelSelecting = useCallback(() => setSelection(null), []);
  const allSelected = selecting && selection.size === recents.length;
  const toggleAll = useCallback(
    () =>
      setSelection(sel =>
        sel && sel.size === recents.length
          ? new Set()
          : new Set(recents.map(e => e.id)),
      ),
    [recents],
  );

  const deleteSelected = useCallback(() => {
    if (!selection || selection.size === 0) return;
    const n = selection.size;
    const all = n === recents.length;
    Alert.alert(
      all ? 'Clear all recents?' : `Delete ${n} item${n === 1 ? '' : 's'}?`,
      'Removes them from GIFMagic. Copies saved to your gallery are not affected.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: all ? 'Clear all' : 'Delete',
          style: 'destructive',
          onPress: async () => {
            const kept = await deleteExports(Array.from(selection));
            setRecents(kept);
            setSelection(null);
            toast.show(all ? 'Recents cleared' : `Deleted ${n}`);
          },
        },
      ],
    );
  }, [selection, recents.length, toast]);

  // System back leaves selection mode instead of the app.
  useFocusEffect(
    useCallback(() => {
      if (!selecting) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        setSelection(null);
        return true;
      });
      return () => sub.remove();
    }, [selecting]),
  );
  // Nothing left to select (e.g. pruned on focus): leave selection mode.
  if (selecting && recents.length === 0) setSelection(null);

  const clearCache = useCallback(async () => {
    try {
      await GifMaker.clearTempCache();
      toast.show('Cache cleared');
    } catch (e) {
      toast.show(friendlyMessage(e), 'error');
    }
  }, [toast]);

  const renderRecent: ListRenderItem<ExportEntry> = useCallback(
    ({ item }) => (
      <RecentItem
        item={item}
        size={tile}
        selecting={selecting}
        selected={selection?.has(item.id) ?? false}
        onPress={pressRecent}
        onLongPress={longPressRecent}
      />
    ),
    [tile, selecting, selection, pressRecent, longPressRecent],
  );
  const renderDraft: ListRenderItem<DraftEntry> = useCallback(
    ({ item }) => (
      <DraftItem item={item} onOpen={openDraft} onDelete={confirmDeleteDraft} />
    ),
    [openDraft, confirmDeleteDraft],
  );
  const getItemLayout = useCallback(
    (_: ArrayLike<ExportEntry> | null | undefined, index: number) => {
      const row = Math.floor(index / COLUMNS);
      return { length: tile + GAP, offset: (tile + GAP) * row, index };
    },
    [tile],
  );

  const header = useMemo(
    () => (
      <View>
        <View style={styles.header}>
          <Text
            style={type.title}
            accessibilityRole="header"
            onLongPress={
              GifMaker.isBenchmarkBuild()
                ? () => {
                    toast.show(`Seeded ${seedRecentsForPerfTest(60)} recents`);
                    setRecents(listExports());
                  }
                : undefined
            }
          >
            GIFMagic
          </Text>
          <SvgXml
            xml={BRAND_GLYPH_SVG}
            width={44}
            height={20}
            style={styles.glyph}
            accessible={false}
          />
          <View style={styles.flex} />
          <IconButton
            icon={IconSettings}
            label="Settings"
            tone="plain"
            onPress={() => setShowAbout(v => !v)}
          />
        </View>
        {showAbout ? (
          <View style={styles.about}>
            <Text style={type.label}>GIFMagic 1.0 · works fully offline</Text>
            <Text style={type.caption}>
              No accounts, no ads, no watermark. Fonts: Inter, Anton, Pacifico,
              Space Mono (OFL).
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={clearCache}
              style={styles.aboutAction}
              hitSlop={8}
            >
              <Text style={styles.aboutActionText}>Clear cache</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => navigation.navigate('Licenses')}
              style={styles.aboutAction}
              hitSlop={8}
            >
              <Text style={styles.aboutActionText}>Open-source licenses</Text>
            </Pressable>
          </View>
        ) : null}
        <Text style={styles.lead}>Turn any clip into a GIF in seconds.</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Choose video"
          accessibilityHint="Opens the photo picker to choose a video"
          accessibilityState={{ busy }}
          onPress={choose}
          style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
        >
          <View style={styles.cardIcon}>
            <IconFilm
              size={28}
              color={color.accentInk}
              strokeWidth={ICON_STROKE}
            />
          </View>
          <View style={styles.cardText}>
            <Text style={styles.cardTitle}>Choose video</Text>
            <Text style={styles.cardSub}>Pick a clip from your gallery</Text>
          </View>
        </Pressable>
        <Text style={styles.section}>Drafts</Text>
        {drafts.length === 0 ? (
          <EmptySection text="No drafts" />
        ) : (
          <FlatList
            horizontal
            data={drafts}
            keyExtractor={d => d.id}
            renderItem={renderDraft}
            showsHorizontalScrollIndicator={false}
            getItemLayout={(_, index) => ({
              length: DRAFT_W + GAP,
              offset: (DRAFT_W + GAP) * index,
              index,
            })}
            ItemSeparatorComponent={DraftGap}
            style={styles.draftList}
          />
        )}
        <View style={styles.sectionRow}>
          <Text style={styles.sectionTitle} accessibilityLiveRegion="polite">
            {selecting ? `${selection.size} selected` : 'Recent'}
          </Text>
          {recents.length === 0 ? null : selecting ? (
            <>
              <SectionLink
                title={allSelected ? 'Deselect all' : 'Select all'}
                onPress={toggleAll}
              />
              <SectionLink title="Cancel" onPress={cancelSelecting} />
            </>
          ) : (
            <SectionLink title="Select" onPress={startSelecting} />
          )}
        </View>
      </View>
    ),
    [
      navigation,
      showAbout,
      busy,
      choose,
      clearCache,
      drafts,
      recents.length,
      renderDraft,
      toast,
      selecting,
      selection,
      allSelected,
      toggleAll,
      cancelSelecting,
      startSelecting,
    ],
  );

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <FlatList
        data={recents}
        keyExtractor={e => e.id}
        renderItem={renderRecent}
        numColumns={COLUMNS}
        columnWrapperStyle={styles.columns}
        ListHeaderComponent={header}
        ListEmptyComponent={<EmptySection text="No recent GIFs" />}
        getItemLayout={getItemLayout}
        removeClippedSubviews
        initialNumToRender={12}
        maxToRenderPerBatch={9}
        windowSize={7}
        extraData={selection}
        contentContainerStyle={[styles.list, selecting && styles.listSelecting]}
      />
      {selecting ? (
        // Absolute children ignore the SafeAreaView padding, so offset by the inset explicitly.
        <View
          style={[styles.selectBar, { bottom: insets.bottom + 16 }]}
          pointerEvents="box-none"
        >
          <View style={styles.selectDock}>
            <Button
              compact
              icon={IconTrash}
              title={
                allSelected
                  ? 'Clear all'
                  : `Delete${selection.size > 0 ? ` (${selection.size})` : ''}`
              }
              disabled={selection.size === 0}
              onPress={deleteSelected}
              accessibilityHint={
                allSelected
                  ? 'Removes every recent after you confirm'
                  : 'Removes the selected recents after you confirm'
              }
            />
          </View>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const DraftGap = () => <View style={{ width: GAP }} />;

/** Placeholder for an empty Home section, so both sections always show. */
const EmptySection = ({ text }: { text: string }) => (
  <View style={styles.emptySection}>
    <Text style={styles.emptyText}>{text}</Text>
  </View>
);

const SectionLink = (props: { title: string; onPress: () => void }) => (
  <Pressable
    accessibilityRole="button"
    onPress={props.onPress}
    hitSlop={10}
    style={styles.sectionLink}
  >
    <Text style={styles.aboutActionText}>{props.title}</Text>
  </Pressable>
);

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.bg },
  list: { paddingHorizontal: PAD, paddingBottom: 32 },
  listSelecting: { paddingBottom: 96 },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 24,
    marginBottom: 10,
    minHeight: 32,
  },
  sectionTitle: {
    flex: 1,
    fontFamily: font.semibold,
    fontSize: 16,
    lineHeight: 22,
    color: color.text,
  },
  sectionLink: { marginLeft: 20, minHeight: 32, justifyContent: 'center' },
  selectBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  selectDock: {
    padding: 6,
    borderRadius: radius.pill,
    backgroundColor: color.glass,
    borderWidth: 1,
    borderColor: color.stroke,
  },
  emptySection: {
    height: 56,
    borderRadius: radius.md,
    backgroundColor: color.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    fontFamily: font.regular,
    fontSize: 14,
    color: color.textMuted,
  },
  tileSelected: {
    ...StyleSheet.absoluteFill,
    borderRadius: radius.sm,
    borderWidth: 3,
    borderColor: color.accent,
    backgroundColor: 'rgba(198,255,61,0.12)',
  },
  check: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: color.text,
    backgroundColor: 'rgba(11,11,15,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkOn: { borderColor: color.accent, backgroundColor: color.accent },
  columns: { gap: GAP, marginBottom: GAP },
  glyph: { marginLeft: 8 },
  flex: { flex: 1 },
  header: {
    height: 64,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  lead: {
    fontFamily: font.regular,
    fontSize: 16,
    lineHeight: 22,
    color: color.textMuted,
    marginTop: 8,
    marginBottom: 20,
  },
  card: {
    minHeight: 160,
    borderRadius: radius.xl,
    padding: 20,
    backgroundColor: 'rgba(198,255,61,0.10)',
    borderWidth: 1,
    borderColor: 'rgba(198,255,61,0.35)',
    justifyContent: 'space-between',
  },
  cardPressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
  cardIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardText: { gap: 2, marginTop: 24 },
  cardTitle: {
    fontFamily: font.bold,
    fontSize: 22,
    lineHeight: 28,
    color: color.text,
  },
  cardSub: {
    fontFamily: font.regular,
    fontSize: 14,
    lineHeight: 20,
    color: color.textMuted,
  },
  about: {
    backgroundColor: color.surface,
    borderRadius: radius.lg,
    padding: 16,
    gap: 6,
    marginBottom: 8,
  },
  aboutAction: {
    alignSelf: 'flex-start',
    marginTop: 6,
    minHeight: 32,
    justifyContent: 'center',
  },
  aboutActionText: {
    fontFamily: font.semibold,
    fontSize: 14,
    color: color.accent,
  },
  section: {
    fontFamily: font.semibold,
    fontSize: 16,
    lineHeight: 22,
    color: color.text,
    marginTop: 24,
    marginBottom: 10,
  },
  draftList: { flexGrow: 0 },
  draft: {
    width: DRAFT_W,
    height: DRAFT_H,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: color.surfaceRaised,
  },
  draftImg: { ...StyleSheet.absoluteFill },
  badge: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(11,11,15,0.72)',
  },
  kind: { left: undefined, right: 6 },
  badgeText: {
    fontFamily: font.medium,
    fontSize: 11,
    color: color.text,
    fontVariant: ['tabular-nums'],
  },
  tile: {
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: color.surfaceRaised,
  },
  tileImg: { ...StyleSheet.absoluteFill },
  pressed: { opacity: 0.8 },
});
