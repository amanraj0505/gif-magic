import React, {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  PixelRatio,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SafeAreaView } from '../components/SafeAreaView';
import { type SkPicture } from '@shopify/react-native-skia';
import Animated, {
  useAnimatedKeyboard,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { Button, IconButton } from '../components/Button';
import { IconBack, IconRedo, IconUndo } from '../components/icons';
import { ToolDock, type ToolId } from '../components/ToolDock';
import { ToolPanel } from '../components/ToolPanel';
import { TopBar } from '../components/TopBar';
import { useToast } from '../components/Toast';
import { EncodingOverlay } from '../features/export/EncodingOverlay';
import { exportPlanOf } from '../features/export/useExportPlan';
import { recordExport } from '../features/recents/recents';
import { useOverlayFonts } from '../features/overlays/fonts';
import {
  OverlayLayers,
  type PoseEntry,
} from '../features/overlays/OverlayCanvas';
import { OverlayContext } from '../features/overlays/OverlayContext';
import { OverlayGestures } from '../features/overlays/OverlayGestures';
import { renderOverlayPng } from '../features/overlays/renderOverlay';
import { StickerPanel } from '../features/overlays/StickerPanel';
import { TextPanel } from '../features/overlays/TextPanel';
import { useLayerContents } from '../features/overlays/useLayerContents';
import { CropOverlay } from '../features/studio/CropOverlay';
import { CropPanel } from '../features/studio/CropPanel';
import { useCropLive } from '../features/studio/cropLive';
import { DirectionPanel } from '../features/studio/DirectionPanel';
import { FpsPanel } from '../features/studio/FpsPanel';
import { FramesPanel } from '../features/studio/FramesPanel';
import { PreviewCanvas } from '../features/studio/PreviewCanvas';
import {
  INFO_STRIP_HEIGHT,
  PreviewInfoStrip,
} from '../features/studio/PreviewInfoStrip';
import { SpeedPanel } from '../features/studio/SpeedPanel';
import { TrimPanel } from '../features/studio/TrimPanel';
import { previewHeightFor } from '../features/studio/previewHeight';
import { usePreviewFrames } from '../features/studio/usePreviewFrames';
import { aspectRatioOf, containRect, croppedDrawRects } from '../lib/crop';
import {
  forwardFrameCount,
  planTimeline,
  type CropRectN,
} from '../lib/timeline';
import { hapticError, hapticSuccess } from '../lib/haptics';
import {
  GifMaker,
  friendlyMessage,
  isCancelled,
  newJobId,
} from '../native/gifMaker';
import { specFromState, useProjectStore } from '../store/projectStore';
import type { ScreenProps } from '../navigation/types';
import { color } from '../theme';

// The export sheet (and @gorhom/bottom-sheet) loads on first use, not at startup.
const ExportSheet = lazy(() => import('../features/export/ExportSheet'));

const NO_PATHS: string[] = [];

export default function StudioScreen({ navigation }: ScreenProps<'Studio'>) {
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const source = useProjectStore(s => s.source);
  const trim = useProjectStore(s => s.trim);
  const speed = useProjectStore(s => s.speed);
  const fps = useProjectStore(s => s.fps);
  const direction = useProjectStore(s => s.direction);
  const excluded = useProjectStore(s => s.excludedFrames);
  const crop = useProjectStore(s => s.crop);
  const cropAspect = useProjectStore(s => s.cropAspect);
  const layers = useProjectStore(s => s.layers);
  const selectedLayerId = useProjectStore(s => s.selectedLayerId);
  const canUndo = useProjectStore(s => s.canUndo);
  const canRedo = useProjectStore(s => s.canRedo);
  const undo = useProjectStore(s => s.undo);
  const redo = useProjectStore(s => s.redo);
  const setCrop = useProjectStore(s => s.setCrop);
  const selectLayer = useProjectStore(s => s.selectLayer);
  const updateLayer = useProjectStore(s => s.updateLayer);
  const removeLayer = useProjectStore(s => s.removeLayer);
  const setLastResult = useProjectStore(s => s.setLastResult);
  const setCropLive = useCropLive(s => s.set);

  const [tool, setTool] = useState<ToolId | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [playing, setPlaying] = useState(true);
  const [sheetMounted, setSheetMounted] = useState(false);
  const [sheetRequest, setSheetRequest] = useState(0);
  const [jobId, setJobId] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  // ---- preview frames -------------------------------------------------------------------------
  // Previews are full frames: crop is applied on the canvas, so it never invalidates them.
  const previewSpec = useMemo(
    () =>
      specFromState({
        source,
        trim,
        speed,
        fps,
        direction,
        excludedFrames: excluded,
        crop: null,
      }),
    [source, trim, speed, fps, direction, excluded],
  );
  const onPreviewError = useCallback(
    (m: string) => toast.show(m, 'error'),
    [toast],
  );
  // Preview frame size: as sharp as plays smoothly for this many frames (previewHeight.ts).
  const previewFramePx = useMemo(() => {
    if (!source || box.w <= 0) return 0;
    const scale = PixelRatio.get();
    return previewHeightFor(
      forwardFrameCount(trim.startMs, trim.endMs, speed, fps),
      source.width,
      source.height,
      box.w * scale,
      box.h * scale,
    );
  }, [source, box, trim, speed, fps]);
  const { frames, loading } = usePreviewFrames(
    previewSpec,
    onPreviewError,
    previewFramePx,
  );
  // Reorder-only changes (direction, exclusions) are computed here, never re-requested natively.
  const plan = useMemo(
    () =>
      planTimeline(trim.startMs, trim.endMs, speed, fps, excluded, direction),
    [trim, speed, fps, excluded, direction],
  );

  // ---- overlays -------------------------------------------------------------------------------
  // Skia fonts load with the Studio module, not at app start.
  const fonts = useOverlayFonts();
  const contents = useLayerContents(layers, fonts);
  const contentsRef = useRef(contents);
  contentsRef.current = contents;
  const poses = useSharedValue<PoseEntry[]>([]);
  const selectedIndex = useSharedValue(-1);
  useEffect(() => {
    poses.value = layers.map(l => {
      const c = contents.get(l.id);
      return {
        id: l.id,
        x: l.x,
        y: l.y,
        scale: l.scale,
        rotation: l.rotation,
        w: c?.w ?? 0,
        h: c?.h ?? 0,
      };
    });
  }, [layers, contents, poses]);
  useEffect(() => {
    selectedIndex.value = layers.findIndex(l => l.id === selectedLayerId);
  }, [layers, selectedLayerId, selectedIndex]);
  const overlayShared = useMemo(
    () => ({ poses, selected: selectedIndex }),
    [poses, selectedIndex],
  );
  const layerIds = useMemo(() => layers.map(l => l.id), [layers]);
  const pictures = useMemo(() => {
    const m = new Map<string, SkPicture>();
    for (const [id, c] of contents) m.set(id, c.picture);
    return m;
  }, [contents]);

  const onSelectLayer = useCallback(
    (i: number) => {
      const l = useProjectStore.getState().layers[i];
      if (!l) return;
      selectLayer(l.id);
      if (l.kind === 'text') setTool('text');
    },
    [selectLayer],
  );
  const onTapEmpty = useCallback(() => {
    if (useProjectStore.getState().selectedLayerId) selectLayer(null);
    else setPlaying(p => !p);
  }, [selectLayer]);
  const onCommitPose = useCallback(
    (
      i: number,
      pose: { x: number; y: number; scale: number; rotation: number },
    ) => {
      const l = useProjectStore.getState().layers[i];
      if (l) updateLayer(l.id, pose);
    },
    [updateLayer],
  );
  const onDeleteLayer = useCallback(() => {
    const id = useProjectStore.getState().selectedLayerId;
    if (id) removeLayer(id);
  }, [removeLayer]);

  // ---- tools ------------------------------------------------------------------------------------
  const selectTool = useCallback(
    (id: ToolId) => {
      setCropLive(0, 0);
      setTool(t => (t === id ? null : id));
    },
    [setCropLive],
  );

  const onBoxLayout = useCallback((e: LayoutChangeEvent) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    setBox(b => (b.w === w && b.h === h ? b : { w, h }));
  }, []);

  // The live size only covers the drag; afterwards the panel reads the store, so undo/redo,
  // aspect chips and reset show their own size.
  const onCropChange = useCallback(
    (c: CropRectN | null) => {
      setCrop(c);
      setCropLive(0, 0);
    },
    [setCrop, setCropLive],
  );

  // ---- export -----------------------------------------------------------------------------------
  const openExport = useCallback(() => {
    setTool(null);
    selectLayer(null);
    setSheetMounted(true);
    setSheetRequest(n => n + 1);
  }, [selectLayer]);

  const create = useCallback(async () => {
    const state = useProjectStore.getState();
    const exportPlan = exportPlanOf(state);
    if (!exportPlan) return;
    const id = newJobId(exportPlan.format);
    setJobId(id);
    let overlayPath: string | null = null;
    try {
      // Overlays are rasterized at exactly the output size the engine will produce.
      if (state.layers.length > 0) {
        const png = renderOverlayPng(
          state.layers,
          contentsRef.current,
          exportPlan.width,
          exportPlan.height,
        );
        if (png) {
          overlayPath = `${GifMaker.getDocumentsDir()}/overlays/overlay_${Date.now()}.png`;
          await GifMaker.writeBase64File(overlayPath, png);
        }
      }
      const spec = { ...exportPlan.spec, overlayPngPath: overlayPath };
      const result =
        exportPlan.format === 'gif'
          ? await GifMaker.encodeGif(id, spec, exportPlan.opts)
          : await GifMaker.encodeMp4(id, spec, exportPlan.opts);
      // Keep it: move out of the cache into documents/exports and list it under Recent.
      const entry = await recordExport(result, exportPlan.format);
      hapticSuccess();
      setLastResult(entry);
      navigation.navigate('Done');
    } catch (e) {
      if (isCancelled(e)) {
        toast.show('Export cancelled');
      } else {
        hapticError();
        toast.show(friendlyMessage(e), 'error');
      }
    } finally {
      setJobId(null);
      if (overlayPath) GifMaker.deleteFile(overlayPath).catch(() => {});
    }
  }, [navigation, setLastResult, toast]);

  const cancel = useCallback(() => {
    if (jobId) GifMaker.cancel(jobId);
  }, [jobId]);

  // ---- layout -------------------------------------------------------------------------------------
  // The info strip below takes its share of the preview's 55 %, so panels sit where they did.
  const previewHeight = Math.round(height * 0.55) - INFO_STRIP_HEIGHT - 8;
  const cropping = tool === 'crop';
  const srcW = source?.width ?? 1;
  const srcH = source?.height ?? 1;
  const fullImage = useMemo(
    () => containRect(box.w, box.h, srcW / srcH),
    [box, srcW, srcH],
  );
  const outputFrame = useMemo(
    () => croppedDrawRects(box.w, box.h, srcW, srcH, crop).clip,
    [box, srcW, srcH, crop],
  );

  // Bottom panel rides above the keyboard (text editing).
  const keyboard = useAnimatedKeyboard();
  const bottomInset = insets.bottom + 16;
  const bottomStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: -Math.max(0, keyboard.height.value - bottomInset + 8) },
    ],
  }));

  return (
    <OverlayContext.Provider value={overlayShared}>
      <View style={styles.root}>
        <SafeAreaView edges={['top']} style={styles.root}>
          <TopBar
            left={
              <>
                <IconButton
                  icon={IconBack}
                  label="Back to trim"
                  tone="plain"
                  onPress={navigation.goBack}
                />
                <IconButton
                  icon={IconUndo}
                  label="Undo"
                  tone="plain"
                  disabled={!canUndo}
                  onPress={undo}
                />
                <IconButton
                  icon={IconRedo}
                  label="Redo"
                  tone="plain"
                  disabled={!canRedo}
                  onPress={redo}
                />
              </>
            }
            right={
              <Button
                title="Export"
                compact
                onPress={openExport}
                disabled={!source}
              />
            }
          />
          <View
            style={[styles.preview, { height: previewHeight }]}
            onLayout={onBoxLayout}
          >
            <PreviewCanvas
              images={frames?.images ?? null}
              order={plan.outputOrder}
              delaysCs={plan.delaysCs}
              loading={loading}
              width={box.w}
              height={box.h}
              srcW={srcW}
              srcH={srcH}
              crop={cropping ? null : crop}
              playing={playing}
            >
              {!cropping && box.w > 0 ? (
                <OverlayLayers
                  ids={layerIds}
                  pictures={pictures}
                  poses={poses}
                  selected={selectedIndex}
                  frame={outputFrame}
                />
              ) : null}
            </PreviewCanvas>
            {cropping && box.w > 0 ? (
              <CropOverlay
                width={box.w}
                height={box.h}
                image={fullImage}
                srcW={srcW}
                srcH={srcH}
                crop={crop}
                ratio={aspectRatioOf(cropAspect)}
                onChange={onCropChange}
                onLive={setCropLive}
              />
            ) : null}
            {!cropping && box.w > 0 ? (
              <OverlayGestures
                poses={poses}
                selected={selectedIndex}
                frame={outputFrame}
                onSelect={onSelectLayer}
                onTapEmpty={onTapEmpty}
                onCommit={onCommitPose}
                onDelete={onDeleteLayer}
              />
            ) : null}
          </View>
          <PreviewInfoStrip
            frames={plan.outputOrder.length}
            estimate={!sheetOpen && !jobId}
          />
        </SafeAreaView>

        <Animated.View
          style={[styles.bottom, { bottom: bottomInset }, bottomStyle]}
          pointerEvents="box-none"
        >
          {tool ? (
            <ToolPanel key={tool}>
              {tool === 'trim' ? <TrimPanel /> : null}
              {tool === 'crop' ? <CropPanel /> : null}
              {tool === 'speed' ? <SpeedPanel /> : null}
              {tool === 'direction' ? <DirectionPanel /> : null}
              {tool === 'fps' ? <FpsPanel /> : null}
              {tool === 'text' ? <TextPanel /> : null}
              {tool === 'sticker' ? <StickerPanel /> : null}
              {tool === 'frames' ? (
                <FramesPanel paths={frames?.paths ?? NO_PATHS} />
              ) : null}
            </ToolPanel>
          ) : null}
          <ToolDock active={tool} onSelect={selectTool} />
        </Animated.View>

        {sheetMounted ? (
          <Suspense fallback={null}>
            <ExportSheet
              openRequest={sheetRequest}
              onCreate={create}
              onOpenChange={setSheetOpen}
            />
          </Suspense>
        ) : null}
        {jobId ? <EncodingOverlay jobId={jobId} onCancel={cancel} /> : null}
      </View>
    </OverlayContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.bg },
  preview: { marginHorizontal: 16 },
  bottom: { position: 'absolute', left: 16, right: 16, gap: 10 },
});
