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
  fun draw(canvas: Canvas, w: Int, layers: List<LayerData>) {
    val s = w / 1000f
    for (l in layers) {
      canvas.save()
      canvas.translate((l.cx * s).toFloat(), (l.cy * s).toFloat())
      canvas.rotate(l.rot.toFloat())
      canvas.scale(s, s)
      if (l.kind == "text") drawText(canvas, l) else drawShape(canvas, l)
      canvas.restore()
    }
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
