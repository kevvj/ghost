package app.ghost.nativekit

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import androidx.core.graphics.PathParser
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.File
import java.io.FileOutputStream

/** Una capa (texto o figura) en unidades de lienzo: ancho del lienzo = 1000. */
class LayerData : Record {
  @Field var kind: String = "rect"
  @Field var cx: Double = 500.0
  @Field var cy: Double = 500.0
  @Field var rot: Double = 0.0
  @Field var path: String = ""
  @Field var fill: Boolean = false
  @Field var color: String = "#FFFFFF"
  @Field var sw: Double = 10.0
  @Field var text: String = ""
  @Field var size: Double = 80.0
  @Field var bg: String = ""
  @Field var w: Double = 0.0
  /** Movimiento: pulse, spin, nudge, blink, shake, pop. */
  @Field var anim: String = ""
  /** Solo kind = "image": archivo y alto (unidades de lienzo). */
  @Field var uri: String = ""
  @Field var h: Double = 0.0
  /** Cuándo se ve, en ms del resultado. toMs < 0 = siempre. */
  @Field var fromMs: Double = 0.0
  @Field var toMs: Double = -1.0

  val timed get() = toMs >= 0
  fun visibleAt(t: Double) = !timed || (t * 1000 >= fromMs - 1 && t * 1000 < toMs - 1)
}

class ComposeOptions : Record {
  @Field var uri: String = ""
  @Field var output: String = ""
  @Field var width: Int = 0
  @Field var height: Int = 0
  @Field var place: CropRect? = null
  @Field var bg: String = ""
  @Field var layers: List<LayerData> = emptyList()
  @Field var png: Boolean = false
}

object Layers {
  private fun color(c: String, fallback: Int = Color.WHITE) = try { Color.parseColor(c) } catch (_: Exception) { fallback }

  /** Dibuja las capas en un lienzo de w×h píxeles. Igual que la vista previa (LayerCanvas). */
  private class AnimState(var s: Double = 1.0, var rot: Double = 0.0, var dx: Double = 0.0, var show: Boolean = true)

  /** Igual que animAt en src/layers.ts. */
  private fun animAt(anim: String, t: Double, w: Double): AnimState {
    val r = AnimState()
    fun wave(period: Double) = (1 - Math.cos(2 * Math.PI * t / period)) / 2
    when (anim) {
      "pulse" -> r.s = 1 + 0.15 * wave(1.0)
      "spin" -> r.rot = 360 * t / 2
      "nudge" -> r.dx = 0.15 * maxOf(w, 200.0) * wave(0.8)
      "shake" -> r.rot = 8 * Math.sin(2 * Math.PI * t / 0.5)
      "blink" -> r.show = t % 1 < 0.6
      "pop" -> {
        val x = (t / 0.35).coerceIn(0.0, 1.0) - 1
        r.s = 1 + 2.70158 * x * x * x + 1.70158 * x * x
      }
    }
    return r
  }

  /** t = segundo del video (null = sin animación, como en las fotos). */
  fun draw(canvas: Canvas, w: Int, layers: List<LayerData>, t: Double? = null) {
    val s = w / 1000f
    for (l in layers) {
      if (t != null && !l.visibleAt(t)) continue
      // El movimiento arranca cuando aparece la capa.
      val a = if (t != null && l.anim.isNotEmpty()) animAt(l.anim, if (l.timed) maxOf(0.0, t - l.fromMs / 1000) else t, if (l.kind == "text") 0.0 else l.w) else null
      if (a != null && (!a.show || a.s <= 0.001)) continue
      canvas.save()
      canvas.translate((l.cx * s).toFloat(), (l.cy * s).toFloat())
      canvas.rotate((l.rot + (a?.rot ?: 0.0)).toFloat())
      canvas.scale(s, s)
      if (a != null) {
        canvas.translate(a.dx.toFloat(), 0f)
        canvas.scale(a.s.toFloat(), a.s.toFloat())
      }
      when (l.kind) {
        "text" -> drawText(canvas, l)
        "image" -> drawImage(canvas, l)
        else -> drawShape(canvas, l)
      }
      canvas.restore()
    }
  }

  private val images = android.util.LruCache<String, Bitmap>(6)

  private fun drawImage(canvas: Canvas, l: LayerData) {
    val b = images.get(l.uri) ?: android.graphics.BitmapFactory.decodeFile(android.net.Uri.parse(l.uri).path)?.also { images.put(l.uri, it) } ?: return
    val r = RectF((-l.w / 2).toFloat(), (-l.h / 2).toFloat(), (l.w / 2).toFloat(), (l.h / 2).toFloat())
    canvas.drawBitmap(b, null, r, Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG))
  }

  private fun drawShape(canvas: Canvas, l: LayerData) {
    val path: Path = try { PathParser.createPathFromPathData(l.path) } catch (_: Exception) { return }
    val p = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = color(l.color)
      style = if (l.fill) Paint.Style.FILL else Paint.Style.STROKE
      strokeWidth = l.sw.toFloat()
      strokeCap = Paint.Cap.ROUND
      strokeJoin = Paint.Join.ROUND
    }
    canvas.drawPath(path, p)
  }

  private fun drawText(canvas: Canvas, l: LayerData) {
    val size = l.size.toFloat()
    val p = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = color(l.color)
      textSize = size
      typeface = Typeface.DEFAULT_BOLD
      textAlign = Paint.Align.CENTER
    }
    val lines = l.text.split("\n")
    val lh = size * 1.25f
    val padX = size * 0.3f
    val padY = size * 0.15f
    val tw = lines.maxOf { p.measureText(it) }
    val bw = tw + padX * 2
    val bh = lines.size * lh + padY * 2
    if (l.bg.isNotEmpty()) {
      val bp = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = color(l.bg, Color.BLACK) }
      val r = size * 0.25f
      canvas.drawRoundRect(RectF(-bw / 2, -bh / 2, bw / 2, bh / 2), r, r, bp)
    }
    val fm = p.fontMetrics
    lines.forEachIndexed { i, line ->
      val mid = -bh / 2 + padY + lh * (i + 0.5f)
      canvas.drawText(line, 0f, mid - (fm.ascent + fm.descent) / 2, p)
    }
  }

  /** Fondo del lienzo fuera del lugar del contenido (para video: el resto se ve negro). */
  fun drawBackgroundAround(canvas: Canvas, w: Int, h: Int, place: CropRect, bg: String) {
    if (bg.isEmpty()) return
    val p = Paint().apply { color = color(bg, Color.BLACK) }
    val l = (place.x * w).toFloat(); val t = (place.y * h).toFloat()
    val r = ((place.x + place.w) * w).toFloat(); val b = ((place.y + place.h) * h).toFloat()
    canvas.drawRect(0f, 0f, w.toFloat(), t, p)
    canvas.drawRect(0f, b, w.toFloat(), h.toFloat(), p)
    canvas.drawRect(0f, t, l, b, p)
    canvas.drawRect(r, t, w.toFloat(), b, p)
  }

  /** Foto final: fondo + imagen en su lugar + capas. */
  fun composeImage(o: ComposeOptions): String {
    val src = android.graphics.BitmapFactory.decodeFile(android.net.Uri.parse(o.uri).path) ?: throw Exception("No se pudo leer la imagen")
    val out = Bitmap.createBitmap(o.width, o.height, Bitmap.Config.ARGB_8888)
    val c = Canvas(out)
    if (o.bg.isNotEmpty()) c.drawColor(color(o.bg, Color.BLACK))
    val pl = o.place
    val dst = if (pl != null) RectF((pl.x * o.width).toFloat(), (pl.y * o.height).toFloat(), ((pl.x + pl.w) * o.width).toFloat(), ((pl.y + pl.h) * o.height).toFloat())
    else RectF(0f, 0f, o.width.toFloat(), o.height.toFloat())
    c.drawBitmap(src, null, dst, Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG))
    src.recycle()
    draw(c, o.width, o.layers)
    val f = File(android.net.Uri.parse(o.output).path!!)
    FileOutputStream(f).use { out.compress(if (o.png) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG, 92, it) }
    out.recycle()
    return android.net.Uri.fromFile(f).toString()
  }
}
