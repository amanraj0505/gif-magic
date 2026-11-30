package com.gifmagic.app.gifmaker

import org.junit.Assert.assertEquals
import org.junit.Test

class PreviewGridTest {
  @Test fun gridDensity() {
    // 30/s at 1x regardless of the output fps option.
    assertEquals(30.0, FramePreviewer.gridFps(sourceFps = 60.0, speed = 1.0, spanMs = 5000.0), 1e-9)
    // Never denser than the source.
    assertEquals(24.0, FramePreviewer.gridFps(sourceFps = 24.0, speed = 1.0, spanMs = 5000.0), 1e-9)
    // Slow motion needs more source frames (up to 60/s) ...
    assertEquals(60.0, FramePreviewer.gridFps(sourceFps = 60.0, speed = 0.25, spanMs = 2000.0), 1e-9)
    // ... but the grid is capped at MAX_UNIQUE (450) frames over the range.
    assertEquals(15.0, FramePreviewer.gridFps(sourceFps = 30.0, speed = 1.0, spanMs = 30_000.0), 1e-9)
    assertEquals(20.0, FramePreviewer.gridFps(sourceFps = 60.0, speed = 1.0, spanMs = 20_921.0), 1e-9)
    assertEquals(30.0, FramePreviewer.gridFps(sourceFps = 30.0, speed = 2.0, spanMs = 5000.0), 1e-9)
    // 29.97 fps sources still get the 30/s grid; densities snap to a fixed ladder so small trim
    // changes keep the same (cached) grid.
    assertEquals(30.0, FramePreviewer.gridFps(sourceFps = 29.97, speed = 1.0, spanMs = 5000.0), 1e-9)
    assertEquals(
      FramePreviewer.gridFps(60.0, 1.0, 7_000.0),
      FramePreviewer.gridFps(60.0, 1.0, 7_400.0),
      1e-9,
    )
  }

  @Test fun slotCountCoversTheRange() {
    assertEquals(151, FramePreviewer.slotCount(0.0, 5000.0, 30.0))
    assertEquals(4, FramePreviewer.slotCount(1000.0, 1100.0, 30.0))
  }
}
