package app.ghost.nativekit

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.net.Uri
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

class GifOptions : Record {
  /** Foto ya armada (fondo + foto, sin capas). */
  @Field var uri: String = ""
  @Field var output: String = ""
  @Field var layers: List<LayerData> = emptyList()
  /** Lado largo máximo del GIF. */
  @Field var maxSide: Int = 480
  @Field var durationMs: Double = 4000.0
  @Field var fps: Int = 15
}

/** GIF animado: la foto con las capas en movimiento. Paleta única (median cut) y solo se guarda lo que cambia. */
object Gif {
  @Volatile var cancelled = false

  fun make(o: GifOptions, onProgress: (Double) -> Unit): String {
    cancelled = false
    val src = BitmapFactory.decodeFile(Uri.parse(o.uri).path) ?: throw Exception("No se pudo leer la imagen")
    val sc = min(1.0, o.maxSide.toDouble() / max(src.width, src.height))
    val w = max(2, (src.width * sc).roundToInt())
    val h = max(2, (src.height * sc).roundToInt())
    val base = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    Canvas(base).drawBitmap(src, null, RectF(0f, 0f, w.toFloat(), h.toFloat()), Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG))
    src.recycle()

    val fps = o.fps.coerceIn(5, 30)
    val frames = max(1, (o.durationMs / 1000.0 * fps).roundToInt())
    val delay = (100.0 / fps).roundToInt()
    val frame = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    val px = IntArray(w * h)
    fun render(i: Int) {
      frame.eraseColor(0)
      val c = Canvas(frame)
      c.drawBitmap(base, 0f, 0f, null)
      Layers.draw(c, w, o.layers, i.toDouble() / fps)
      frame.getPixels(px, 0, w, 0, 0, w, h)
    }

    // Paleta: muestras de varios cuadros.
    val hist = IntArray(32768)
    val sums = Array(3) { LongArray(32768) }
    var alpha = false
    val step = max(1, frames / 8)
    for (i in 0 until frames step step) {
      render(i)
      for (p in px) {
        if ((p ushr 24) < 128) { alpha = true; continue }
        val r = (p shr 16) and 255; val g = (p shr 8) and 255; val b = p and 255
        val k = ((r shr 3) shl 10) or ((g shr 3) shl 5) or (b shr 3)
        hist[k]++; sums[0][k] += r.toLong(); sums[1][k] += g.toLong(); sums[2][k] += b.toLong()
      }
    }
    val (palette, lookup) = medianCut(hist, sums, 255)
    val trans = 255

    val f = File(Uri.parse(o.output).path ?: o.output)
    f.parentFile?.mkdirs()
    BufferedOutputStream(FileOutputStream(f), 1 shl 16).use { out ->
      out.write("GIF89a".toByteArray())
      le16(out, w); le16(out, h)
      out.write(0xF7); out.write(0); out.write(0)
      for (i in 0 until 256) {
        val c = if (i < palette.size) palette[i] else 0
        out.write((c shr 16) and 255); out.write((c shr 8) and 255); out.write(c and 255)
      }
      out.write(byteArrayOf(0x21, 0xFF.toByte(), 0x0B)); out.write("NETSCAPE2.0".toByteArray()); out.write(byteArrayOf(3, 1, 0, 0, 0))

      val prev = ByteArray(w * h)
      val cur = ByteArray(w * h)
      for (i in 0 until frames) {
        if (cancelled) { out.close(); f.delete(); throw Exception("Cancelado") }
        render(i)
        for (j in px.indices) {
          val p = px[j]
          cur[j] = if ((p ushr 24) < 128) trans.toByte()
          else lookup[(((p shr 19) and 31) shl 10) or (((p shr 11) and 31) shl 5) or ((p shr 3) and 31)]
        }
        // Con transparencia: cuadros completos que se borran. Sin ella: solo el rectángulo que cambió.
        var x0 = 0; var y0 = 0; var x1 = w - 1; var y1 = h - 1
        if (i > 0 && !alpha) {
          x0 = w; y0 = h; x1 = -1; y1 = -1
          for (y in 0 until h) for (x in 0 until w) {
            val j = y * w + x
            if (cur[j] != prev[j]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
          }
          if (x1 < 0) { x0 = 0; y0 = 0; x1 = 0; y1 = 0 }
        }
        val rw = x1 - x0 + 1; val rh = y1 - y0 + 1
        val data = ByteArray(rw * rh)
        val diff = i > 0 && !alpha
        for (y in 0 until rh) for (x in 0 until rw) {
          val j = (y + y0) * w + x + x0
          data[y * rw + x] = if (diff && cur[j] == prev[j]) trans.toByte() else cur[j]
        }
        val useTrans = alpha || diff
        out.write(byteArrayOf(0x21, 0xF9.toByte(), 4))
        out.write(((if (alpha) 2 else 1) shl 2) or (if (useTrans) 1 else 0))
        le16(out, delay); out.write(trans); out.write(0)
        out.write(0x2C); le16(out, x0); le16(out, y0); le16(out, rw); le16(out, rh); out.write(0)
        lzw(data, out)
        cur.copyInto(prev)
        onProgress((i + 1).toDouble() / frames)
      }
      out.write(0x3B)
    }
    base.recycle(); frame.recycle()
    return Uri.fromFile(f).toString()
  }

  private fun le16(out: OutputStream, v: Int) { out.write(v and 255); out.write((v shr 8) and 255) }

  /** Paleta de hasta n colores. lookup: color de 15 bits -> índice. */
  private fun medianCut(hist: IntArray, sums: Array<LongArray>, n: Int): Pair<IntArray, ByteArray> {
    val bins = (0 until 32768).filter { hist[it] > 0 }.toIntArray()
    val lookup = ByteArray(32768)
    if (bins.isEmpty()) return Pair(intArrayOf(0), lookup)
    fun ch(k: Int, c: Int) = when (c) { 0 -> k shr 10; 1 -> (k shr 5) and 31; else -> k and 31 }
    val boxes = mutableListOf(bins)
    while (boxes.size < n) {
      // Parte la caja con más píxeles × rango.
      var best = -1; var bestScore = 0L; var bestAxis = 0
      for ((bi, b) in boxes.withIndex()) {
        if (b.size < 2) continue
        var cnt = 0L
        var axis = 0; var range = -1
        for (c in 0..2) {
          var lo = 31; var hi = 0
          for (k in b) { val v = ch(k, c); if (v < lo) lo = v; if (v > hi) hi = v }
          if (hi - lo > range) { range = hi - lo; axis = c }
        }
        for (k in b) cnt += hist[k]
        val score = cnt * (range + 1)
        if (range > 0 && score > bestScore) { bestScore = score; best = bi; bestAxis = axis }
      }
      if (best < 0) break
      val b = boxes[best].sortedBy { ch(it, bestAxis) }
      var total = 0L
      for (k in b) total += hist[k]
      var acc = 0L
      var cut = 1
      for ((i, k) in b.withIndex()) { acc += hist[k]; if (acc * 2 >= total) { cut = (i + 1).coerceIn(1, b.size - 1); break } }
      boxes[best] = b.subList(0, cut).toIntArray()
      boxes += b.subList(cut, b.size).toIntArray()
    }
    val pal = IntArray(boxes.size)
    for ((i, b) in boxes.withIndex()) {
      var c = 0L; var r = 0L; var g = 0L; var bl = 0L
      for (k in b) { c += hist[k]; r += sums[0][k]; g += sums[1][k]; bl += sums[2][k]; lookup[k] = i.toByte() }
      pal[i] = ((r / c).toInt() shl 16) or ((g / c).toInt() shl 8) or (bl / c).toInt()
    }
    // Colores que no salieron en la muestra: el más cercano.
    for (k in 0 until 32768) {
      if (hist[k] > 0) continue
      val r = (k shr 10) * 8 + 4; val g = ((k shr 5) and 31) * 8 + 4; val b = (k and 31) * 8 + 4
      var bi = 0; var bd = Int.MAX_VALUE
      for ((i, p) in pal.withIndex()) {
        val dr = r - ((p shr 16) and 255); val dg = g - ((p shr 8) and 255); val db = b - (p and 255)
        val d = dr * dr * 3 + dg * dg * 4 + db * db * 2
        if (d < bd) { bd = d; bi = i }
      }
      lookup[k] = bi.toByte()
    }
    return Pair(pal, lookup)
  }

  /** LZW de GIF (código mínimo 8) en sub-bloques de 255 bytes. */
  private fun lzw(data: ByteArray, out: OutputStream) {
    out.write(8)
    val blk = ByteArray(255)
    var blen = 0
    var acc = 0
    var bits = 0
    fun put(b: Int) {
      blk[blen++] = b.toByte()
      if (blen == 255) { out.write(255); out.write(blk, 0, 255); blen = 0 }
    }
    var size = 9
    fun emit(code: Int) {
      acc = acc or (code shl bits); bits += size
      while (bits >= 8) { put(acc and 255); acc = acc ushr 8; bits -= 8 }
    }
    val hsize = 1 shl 14
    val mask = hsize - 1
    val keys = IntArray(hsize) { -1 }
    val vals = IntArray(hsize)
    var next = 258
    emit(256)
    var prefix = data[0].toInt() and 255
    for (i in 1 until data.size) {
      val k = data[i].toInt() and 255
      val key = (prefix shl 8) or k
      var hh = (key * -1640531535) ushr 18
      while (keys[hh] != -1 && keys[hh] != key) hh = (hh + 1) and mask
      if (keys[hh] == key) { prefix = vals[hh]; continue }
      emit(prefix)
      if (next > (1 shl size) - 1 && size < 12) size++
      if (next < 4096) { keys[hh] = key; vals[hh] = next; next++ }
      else { emit(256); keys.fill(-1); next = 258; size = 9 }
      prefix = k
    }
    emit(prefix)
    if (next > (1 shl size) - 1 && size < 12) size++
    emit(257)
    if (bits > 0) put(acc and 255)
    if (blen > 0) { out.write(blen); out.write(blk, 0, blen) }
    out.write(0)
  }
}
