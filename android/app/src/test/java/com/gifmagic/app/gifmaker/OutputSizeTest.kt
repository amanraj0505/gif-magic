package com.gifmagic.app.gifmaker

import java.io.File
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Test

/** Same fixtures as src/features/export/__tests__/presets.test.ts. */
class OutputSizeTest {
  @Test fun sharedFixtures() {
    val f = listOf("../../fixtures/output_size.json", "../fixtures/output_size.json").map { File(it) }.first { it.exists() }
    val all = JSONArray(f.readText())
    for (i in 0 until all.length()) {
      val c = all.getJSONObject(i)
      val crop = if (c.isNull("crop")) null else c.getJSONArray("crop").let { a -> DoubleArray(4) { a.getDouble(it) } }
      val r = OutputSize.compute(c.getInt("sourceW"), c.getInt("sourceH"), crop, c.getInt("requestedWidth"))
      val e = c.getJSONArray("expected")
      assertEquals("case $i width", e.getInt(0), r[0])
      assertEquals("case $i height", e.getInt(1), r[1])
    }
  }
}
