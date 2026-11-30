# GIFMagic — Video to GIF (Android)

Offline video → GIF maker. Bare React Native (CLI, New Architecture, Hermes) with an app-level
Kotlin **Turbo Native Module** that does all pixel work natively. No Expo, no FFmpeg, no network,
no ads, no tracking.

Status: **M7 — personal signed release** complete on top of M1–M6, verified end to end on a
Galaxy S25 Ultra (release code). Screen recording and store publishing are out of scope.

## Personal release APK (signed)

The release build is signed with your own key, shrunk with R8, and split per ABI.

**One-time: create a signing key** (kept outside the repo — back up both files; you need the same
key to install updates over an existing install):

```bash
mkdir -p ~/.gifmagic && chmod 700 ~/.gifmagic
keytool -genkeypair -storetype PKCS12 -keystore ~/.gifmagic/gifmagic-release.jks \
  -alias gifmagic -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=GIFMagic"
```

and put its details in `~/.gradle/gradle.properties` (`chmod 600`; never commit them):

```properties
GIFMAGIC_UPLOAD_STORE_FILE=/Users/<you>/.gifmagic/gifmagic-release.jks
GIFMAGIC_UPLOAD_STORE_PASSWORD=…
GIFMAGIC_UPLOAD_KEY_ALIAS=gifmagic
GIFMAGIC_UPLOAD_KEY_PASSWORD=…        # same as the store password for PKCS12
```

Without these properties the release build falls back to the debug key (with a warning).

**Build and install** (npm scripts, from the repo root):

| Script | Does |
|---|---|
| `npm run android:release` | checks signing is configured, regenerates the licenses list, `./gradlew assembleRelease`, lists the APKs |
| `npm run android:release:clean` | same, from a clean build (`./gradlew clean assembleRelease`) |
| `npm run android:release:install` | `adb install -r` the arm64 APK on the connected phone |
| `npm run android:release:run` | build + install + launch |
| `npm run licenses` | regenerate the in-app open-source licenses list |

```
android/app/build/outputs/apk/release/app-arm64-v8a-release.apk   (nearly all phones)
android/app/build/outputs/apk/release/app-armeabi-v7a-release.apk (old 32-bit phones)
```

The signing check (`scripts/check-release-signing.js`) stops the build if the `GIFMAGIC_UPLOAD_*`
properties or the keystore file are missing, instead of silently signing with the debug key.
A phone with the **debug** build installed has a different signature: uninstall it first
(`adb uninstall com.gifmagic.app`, which deletes drafts/recents) or `install` fails with
`INSTALL_FAILED_UPDATE_INCOMPATIBLE`.

Release builds have no `INTERNET` permission, no logging, and no debug tooling.
The launcher icon and splash come from the `gifmagic-brand` kit (`android/app/src/main/res`,
`Theme.GIFMagic.Starting` via `androidx.core:core-splashscreen`). Open-source licenses are listed
in-app (Home → settings → Open-source licenses); regenerate them with `node scripts/gen-licenses.js`
after changing dependencies.

## Requirements

- Node **22+** (React Native 0.88 requires `^22.13 || ^24.3 || >=26`). `nvm use` picks it up from `.nvmrc`.
- JDK 17, Android SDK (compileSdk 37, build-tools 37), NDK 27.1.12297006.
- If Gradle fails with `PKIX path building failed`, your network does TLS inspection: add the
  proxy's root CA to a Java truststore and pass it via `JAVA_TOOL_OPTIONS`
  (`-Djavax.net.ssl.trustStore=… -Djavax.net.ssl.trustStorePassword=…`).

## Build & run

```bash
nvm use                                      # Node 22 from .nvmrc
npm install
npx react-native run-android                 # debug build on device/emulator (starts Metro)
npx react-native run-android --mode release  # release build (use this to judge performance)

cd android
./gradlew :app:testDebugUnitTest             # Kotlin JVM unit tests (LZW, GIF structure, timeline, quantizer)
./gradlew assembleRelease                    # release APK -> app/build/outputs/apk/release/
```

JS checks: `npx tsc --noEmit`, `npx eslint .`, `npx jest`.

### Instrumented tests (device/emulator)

```bash
cd android
# Functional: encode, reorder, crop, rotation, fallback path, short clips, cancel
./gradlew :app:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=com.gifmagic.app.gifmaker.EncodeInstrumentedTest

# Performance budgets — always on RELEASE code
./gradlew :app:connectedReleaseAndroidTest -PgifmagicTestBuildType=release \
  -Pandroid.testInstrumentationRunnerArguments.class=com.gifmagic.app.gifmaker.PerfRegressionTest
#   low-end device (2x budgets):  -Pandroid.testInstrumentationRunnerArguments.perfTolerance=2.4
#   device that can't encode 4K:  -Pandroid.testInstrumentationRunnerArguments.clip4k=/sdcard/Download/clip_4k.mp4
adb logcat -s GIFMagicPerf    # budget table + per-stage timings
```

Test clips: `bbb_360_10s.mp4` (Big Buck Bunny, CC-BY 3.0, Blender Foundation) is bundled in
`androidTest/assets` only. The 1080p/4K/portrait/HEVC/short clips are generated on device by
`ClipGenerator` (procedural GL scene → hardware encoder), so no third-party footage is needed.

`benchmark(uri)` is available in debug builds, or in release builds built with `-PgifmagicBenchmark=true`.

Perf logs in a release build: build with `GIFMAGIC_PERF_LOGS=1 ./gradlew assembleRelease -PgifmagicBenchmark=true`
and read `adb logcat -s ReactNativeJS GIFMagicPerf` (`[perf] filmstrip …`, `[perf] preview … ready …`).
Normal release builds strip all `console.*` except errors.

If Gradle downloads fail with "Remote host terminated the handshake" behind a proxy, retry with
`--max-workers=2`.

## Architecture

```
JS (TypeScript)                          Kotlin (com.gifmagic.app.gifmaker)
─────────────────                        ───────────────────────────────────────────────
specs/NativeGifMaker.ts  ──Codegen──►    NativeGifMakerSpec (generated)
src/native/gifMaker.ts   (typed wrapper,  GifMakerModule  ── coroutine scope, jobs, events
   errors, events)                        GifJob (FramePipeline.kt)
src/lib/timeline.ts  ◄── same fixtures ─► Timeline.kt
                     fixtures/timeline.json
```

**Encode pipeline** (`FramePipeline.kt`) — three overlapping stages on bounded channels (capacity 4):

1. **Decode + GPU** (one thread, owns EGL): `MediaExtractor` → hardware `MediaCodec` → `SurfaceTexture`
   → one GL draw applying rotation + crop + filtered downscale (+ overlay quad) → `glReadPixels` into a
   reused direct buffer. The video is walked **once**, sequentially; for each target time the frame
   actually on screen is chosen by holding one decoder buffer (no per-frame seeking).
   Fallback: `MediaMetadataRetriever.getScaledFrameAtTime` + Canvas if GL/decoder setup fails.
2. **Map + dither** (`cores − 1` workers, 2 under severe thermal status): global palette lookup via a
   lazily-filled 32×32×32 table, serpentine Floyd–Steinberg with two reused error rows.
3. **Diff + LZW + write** (one thread, strict output order): a reorder store (memory budget, then
   disk spill) handles reverse/boomerang without re-decoding; frame differencing encodes only the
   changed rectangle, with pixels that are unchanged or perceptually identical (≤ ~±8/channel) written
   as transparent; hash-table LZW into 255-byte sub-blocks.

**Palette**: one global palette built before the main pass from ≤ 12 key frames decoded at 128 px
(octree on a 5-bit histogram + 2 k-means refinements). Falls back to per-frame local palettes when
the global palette's error is much worse than local ones (e.g. hard scene cuts).

**Cancellation** checks once per frame in every stage, releases codec/EGL/streams in `finally`, and
deletes the partial file. `OutOfMemoryError` → `OUT_OF_MEMORY`. Errors reject with stable codes.

## UI architecture (M2)

- **Navigation**: native stack (`enableFreeze(true)`); Home is eager, Trim/Studio/Done are required on
  first navigation and the export sheet is `React.lazy`, so they don't cost cold start.
- **State**: `zustand` store (`src/store/projectStore.ts`) with per-field selectors; `specFromState`
  derives the engine `ProjectSpec`.
- **Trim**: `react-native-video` loops inside the selection; the filmstrip handles, dimming,
  selection frame and playhead are Reanimated shared values driven by Gesture Handler worklets
  (transforms only, no layout per frame); the store is written on gesture end.
- **Studio preview**: native decodes the trim range once onto a time grid of preview JPEGs
  (30/s, ≤150 frames); any fps maps onto that grid, so fps changes never decode again. JS keeps
  decoded `SkImage`s in an LRU (≤150) and a Skia canvas plays them; a `useFrameCallback` advances
  the frame index on the UI thread using the real GIF delays — no React render per frame.

## Studio tools (M3)

- **Undo/redo**: `src/store/history.ts` is a zustand middleware that snapshots the project fields
  (`trim, crop, cropAspect, speed, direction, fps, excludedFrames`) whenever a committed edit
  changes them; gestures commit on release, so one drag is one undo step. Capped at 50.
- **Crop**: geometry is pure worklet code in `src/lib/crop.ts` (unit-tested). The crop box is drawn
  by Skia from shared values; corner drag (aspect-locked unless Free), move and pinch run on the UI
  thread and write the store once per gesture. The preview draws the full frame scaled/offset
  inside a clip, so it shows exactly the region the engine crops.
- **Direction / Frames**: reorder-only — `planTimeline` in JS recomputes the output order instantly;
  previews are never re-requested.
- **Speed / FPS**: map onto the cached preview grid (no decode) unless slow motion needs a denser grid.

## Overlays (M4)

- **One placement formula** (`src/features/overlays/geometry.ts`, unit-tested): a layer stores its
  center (0..1 of the cropped frame), `scale` (1 ≈ text 10 % of frame height) and `rotation`;
  on a frame rect it is drawn with `translate · rotate · scale(k)`, `k = scale·h·0.1/100`.
- **One picture per layer** (`content.ts`): Skia Paragraph (bundled fonts via `useFonts`; emoji via
  the system emoji fallback) recorded into an `SkPicture` at a fixed reference size, re-recorded only
  when content/style changes. The preview draws the pictures with UI-thread transforms from a
  shared value; gestures (tap-select, drag, pinch, rotate) never re-render React and commit one
  undo step per gesture.
- **Export** (`renderOverlay.ts`): the same pictures and formula are drawn on a raster Skia surface at
  exactly the output size (JS and Kotlin compute it identically — shared fixture
  `fixtures/output_size.json`), PNG-encoded, written via `writeBase64File`, and composited by the
  native GL pass as a second alpha-blended quad.

## Export, drafts and recents (M5)

- **Size estimate** (`SizeEstimator.kt`): decodes 3 pairs of consecutive frames (on key frames, or
  in one sequential pass when key frames are sparse), caches them, and runs the real
  palette → dither → frame-diff → LZW code on them into a byte counter, extrapolating to the frame
  count. Settings changes re-use the cached samples; a newer request cancels the older one.
  MP4: bitrate × duration.
- **MP4** (`Mp4Writer.kt`): H.264 encoder input surface + muxer. Forward clips go decoder texture →
  GPU crop/scale/overlay → encoder surface with no CPU copy; reverse/boomerang read frames back once
  and replay them from a bounded store (memory, then disk spill).
- **Studio preview quality** (`previewHeight.ts`, `FramePreviewer.kt`): up to 450 distinct frames
  per request (was 150), so motion follows the GIF's fps (e.g. 20 updates/s on a 21 s clip instead
  of 6). Preview SkImages are deferred (JPEG bytes; decoded on draw into Skia's GPU cache, ~256 MB
  budget), so frame size is chosen for decode cost, not CPU memory: original resolution when all
  frames fit ~48 MP of GPU cache (short clips), otherwise ≤ 0.3 MP per frame (~6 ms decode on the
  fly), never above what the preview box shows or the source; JPEG q90. Measured on a 1080×1596
  60 fps clip, 20.9 s @ 30 fps (418 unique, 600 px): ready 2.35 s (native 1.8 s), 0 % janky playback.
- **Studio preview frame**: only the video is drawn (rounded, 1.5 px border, no container or bars);
  a placeholder frame + spinner shows until the first preview frames arrive, and a spinner while
  they refresh. A thin strip under the preview (`PreviewInfoStrip`) shows fps · speed · frames and
  the live output size estimate for the current export settings (`useEstimate`, debounced 300 ms;
  paused while the export sheet or an export is running, since a newer native estimate cancels an
  older one).
- **Drafts**: MMKV (`drafts:index`, `draft:<id>`), autosaved 1 s after any edit and on background;
  thumbnail in `documents/drafts/<id>/`. Resuming checks the picked video still opens.
- **Recents**: finished exports move from the cache to `documents/exports/` and are listed in MMKV;
  the grid shows static JPEG posters (no autoplaying GIFs) and drops entries whose file is gone.
  **Select** (or long-press a tile) enters multi-select: tap to toggle, Select all, then
  Delete (N) / Clear all with a confirm; system Back leaves selection. `deleteExports(ids)` deletes a
  file only when no remaining entry uses it. Gallery copies are never touched.
- Perf tooling (debug / `-PgifmagicBenchmark=true` builds only): long-press the Home title to seed
  60 Recent items for scroll measurements.

## Hardening (M6)

- **Frame selection** handles variable frame rate: a later frame may stand in for a target at most
  half a frame early *and* at most half the real gap, so pauses hold the frame that was on screen.
- **Errors**: deleted / moved sources → `IO_ERROR` ("may have been moved or deleted"), corrupt files →
  `UNSUPPORTED_VIDEO`, OOM → `OUT_OF_MEMORY` with partial output and spill files removed; Studio
  surfaces preview failures as a toast instead of failing silently.
- **Memory**: caches (estimate samples, preview/thumbnail indexes) are dropped on `onTrimMemory`;
  overlay fonts load once per process; preview JPEG data is freed right after decoding.
- **Drafts**: leaving Trim asks to keep or discard the draft (no empty drafts left behind).
- Test hooks (instrumented tests only): `GlFrameSource.failAfterFrames`, `GifJob(onFrameWritten=…)`.

## Phone checks (Galaxy S25 Ultra, 120 Hz, release code)

| Check | Result |
|---|---|
| Encode: 5 s 1080p → 480 GIF / 30 s / 4K HEVC 10 s → 720 / MP4 10 s → 720 | 385 ms / 1.5 s / 1.9 s (PSS 252 MB) / 1.5 s ✓ |
| HD boomerang memory; 5 back-to-back encodes; overlay cost | PSS 150 MB; flat at 44 MB; +2 % ✓ |
| Functional instrumented suite | 21 / 21 ✓ |
| Cold start (splash → Home) | 79–133 ms ✓ |
| Trim filmstrip; trim handle drag | 673 ms; 0 % janky, 5 ms frames ✓ |
| Studio first preview; fps change | ~0.8–1.0 s; 159–359 ms ✓ |
| Trim change → preview refresh (slot-grid cache) | shrink 153–159 ms, extend 410–442 ms (only new slots decode), odd-phase shrink 284 ms ✓ (was 787–858 ms) |
| Crop: aspect chips, move, corner resize, undo/redo/reset readout | 0.2–0.3 % janky, p99 7 ms; size readout follows undo/redo ✓ (fixed: stale live size) |
| Text + 6 stickers drag | 2.8 % janky, p99 9 ms ✓ (was 8–15 %: overlays now draw in the preview canvas) — pinch/rotate need manual multi-touch check |
| GIF estimate vs actual (480p Chat, 66 fr, 7 overlays) | 3.8 MB vs 3.5 MB (+9 %), 507 ms ✓ |
| MP4 estimate vs actual (480p Small / 720p Balanced / 1080p Best) | +18 % / +17 % / ~+15 % ✓ (CBR; VBR overshot to −24 %) |
| Save to gallery | valid GIF89a 480×270; MP4 H.264 1080×608, 66 samples, 4.4 s, keyframe/s ✓ |
| Drafts: kill → resume | trim, crop, text, stickers restored ✓ |
| Recents grid, 64 items, fling | 0.4 % janky ✓ |
| Studio enter/leave × 6 | PSS 219 MB plateau after visit 2 (GL/Skia caches), no per-visit creep ✓ |
| Licenses screen | 4 fonts, 18 npm packages, 7 native components; 1.4 % janky ✓ |
| Known residual | RN Skia 2.14 TextureView logs + throws on every canvas render (`updateTexImage … not attached`), ~7 % of UI-thread time during drags |

## M6 checks (emulator, release build)

| Check | Result |
|---|---|
| Matrix: 720p / 1080p / HEVC; rot 0/90/180/270; 0.6 s / 1 s / 10 s / 30 s — thumbnails, previews, estimate, GIF, MP4 | no crashes, frame counts and orientation correct ✓ (4K: emulator can't make 4K clips) |
| Orientation for every rotation (content check) | sky on the correct side for 0/90/180/270 ✓ |
| Variable frame rate (stamped frames, 500 ms gap) | frame on screen chosen for every target ✓ |
| GL failure mid-encode | finishes on the fallback path, all frames ✓ |
| OOM mid-encode | `OUT_OF_MEMORY`, no partial file / spill, next encode works ✓ |
| Deleted / corrupt source | `IO_ERROR` / `UNSUPPORTED_VIDEO`, no crash ✓ |
| 5 back-to-back 30 s encodes | 4.9–5.3 s each, PSS flat at 40 MB ✓ |
| Every §6.2 encode budget (5 s, 30 s, MP4, HD memory, overlay cost) | all within budget on the emulator ✓ (MP4 2.4 s this run; 7.7 s in M5 — software encoder, noisy) |
| Studio enter/leave × 10 | +~50 MB once (Skia GPU cache, bounded), then ~2.4 MB/visit; Trim alone ~1.6 MB/visit → mostly RN/picker/player churn; profile with heapprofd on device |

## M5 checks (emulator, release build)

| Check | Result |
|---|---|
| GIF estimate accuracy (6 configs: presets, no dither, boomerang, reverse) | −12.6 % … +22.7 % ✓ (±25 %) |
| Estimate after a settings change (cached samples) | 17–146 ms ✓ |
| Estimate, first call (decodes samples) | 0.5–0.9 s test clips; 3.7 s for 1080p60 while previews decode ✗ emulator (software decode) — measure on phone |
| MP4 forward / reverse / boomerang: frames, size, duration | instrumented ✓ |
| MP4 upright + overlay pixels | instrumented ✓ |
| MP4 10 s 1080p → 720 px (< 4 s) | 7.7 s ✗ emulator — encoder is the software `c2.android.avc.encoder` |
| Recent grid scroll, 61 items | p50 17 ms, p95 21 ms, p99 23 ms ✓ |
| Kill mid-edit → reopen → resume draft | crop, boomerang and text layer intact ✓ |
| Cold start (MMKV on the startup path) | 93–281 ms ✓ |

## M4 checks (emulator, release build)

| Check | Result |
|---|---|
| Overlay pixels land exactly (GL and fallback paths) | instrumented `overlayIsCompositedAtExactPixels` ✓ |
| Export matches preview at every preset (text pill edges, normalized) | preview / Chat / HD / Sticker agree within 0.0066 (≤ 2 px at 270 px tall) ✓ |
| Overlay compositing cost (5 s 1080p → 480 px, median of 3) | 1076 ms → 1069 ms (+0 %, budget < 10 %) ✓ |
| Drag with 7 layers | p50 17 ms, p95 19 ms, p99 34 ms ✓ |
| Drag a text layer | p50 16 ms, p90 18 ms ✓ |

## M3 checks (emulator, release build)

| Check | Result |
|---|---|
| Preview matches export: 1:1 crop + 2× + boomerang + 2 excluded frames | Studio chip 68 fr, square crop → export 480×480, 68 frames, 4.5 s, same region ✓ |
| Crop region (not only size) matches | instrumented `cropSelectsTheRightRegion` ✓ |
| Crop drag/resize/move | p50 18 ms, p90 22 ms ✓ |
| Direction / frames change | reorder in JS, no native call ✓ |
| Speed change (grid hit) | preview ready 175 ms (native 5 ms) ✓ |
| Undo/redo ×6 | p50 16 ms, p99 20 ms ✓ |
| Trim change from the Trim panel | 2.3 s (decode-bound on the emulator; measure on phone) |

## M2 measurements

Release build (`-PgifmagicBenchmark=true`, perf logs on) on the **emulator** with a 1080p **60 fps**
clip. The emulator decodes video in software on 4 shared cores, so decode-bound numbers are far
worse than a phone's hardware decoder; treat ✗ rows as "measure on the phone".

| Budget (§6.2) | Target | Emulator | |
|---|---|---|---|
| Cold start (`am start -W`, release) | < 1.2 s | 87–191 ms | ✓ (activity start) |
| Filmstrip, all 10 thumbnails (cold cache) | < 800 ms | 1.4–1.6 s | ✗ emulator: competes with software video playback |
| Studio preview after fps change | < 400 ms | 177–191 ms (frames cached), 575 ms (50 new frames) | ✓ / ~ |
| Studio preview after trim change (≈5–7 s range) | < 400 ms | 2.3–2.5 s | ✗ emulator: 400 source frames of 1080p60 software decode |
| Preview playback | UI thread, every frame | redraws exactly at GIF fps (45 frames / 3 s at 15 fps), p50 16 ms | ✓ |
| Trim handle drag | < 3 % janky | p50 18 ms, p90 69 ms | ? gfxinfo jank % is meaningless on this emulator (an idle screen reports 95 % "janky" at 17 ms) |
| Release APK arm64 | < 35 MB | 51.7 MB | ✗ before R8 (M7): 24 MB of unshrunk dex + 14 MB Skia |

## M1 measurements

Measured on the **Android emulator** (Apple-silicon host, arm64 Android 17 image, 4 vCPU), release
code. The emulator is **not** the §6.1 reference device (its codecs are software/host-backed and
its GPU readback is much slower), so these numbers show the pipeline works within budget, not the
final sign-off; run `PerfRegressionTest` on a mid-range phone for that.

| Budget (§6.2) | Target | Measured (emulator) |
|---|---|---|
| Encode GIF 5 s 1080p → 480 px, 15 fps | < 3 s | 1.15 s |
| Encode GIF 30 s 1080p → 480 px, 15 fps | < 15 s | 5.13 s |
| Encode GIF 10 s 4K → 720 px, 20 fps | < 15 s | not measured: emulator can't encode/provide a 4K clip (test skips; pass `clip4k`) |
| Cancel → work stopped, no partial file | < 300 ms | 14–21 ms |
| Peak PSS, 30 s HD (720 px, 30 fps, 256 colors, boomerang) | < 300 MB | 101 MB |
| Release APK, arm64-v8a (no R8 yet — M7) | < 35 MB | 19.6 MB |
| Cold start (`am start -W`, release) | < 1.2 s | 87–161 ms (activity start; to-interactive measured from M2) |

Real-footage sizes (Big Buck Bunny 1080p60, 5 s, 480 px, 15 fps, 128 colors, dithered): boomerang
148 frames = 9.3 MB before near-colour suppression; suppression saves ~10% on real footage and
~27% on the heavy HD boomerang test.
