package app.ghost.nativekit

import android.content.Context
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.media3.common.Effect
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.ChannelMixingAudioProcessor
import androidx.media3.common.audio.ChannelMixingMatrix
import androidx.media3.common.audio.SonicAudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.BitmapOverlay
import androidx.media3.effect.Crop
import androidx.media3.effect.MatrixTransformation
import androidx.media3.effect.OverlayEffect
import androidx.media3.effect.Presentation
import androidx.media3.effect.ScaleAndRotateTransformation
import androidx.media3.effect.SpeedChangeEffect
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.File
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

class CropRect : Record {
  @Field var x: Double = 0.0
  @Field var y: Double = 0.0
  @Field var w: Double = 1.0
  @Field var h: Double = 1.0
}

class Segment : Record {
  @Field var startMs: Double = 0.0
  @Field var endMs: Double = -1.0
}

class ExportOptions : Record {
  @Field var uri: String = ""
  @Field var output: String = ""
  @Field var startMs: Double = 0.0
  @Field var endMs: Double = -1.0
  /** Partes que quedan, en orden: se unen. Si hay, reemplaza a startMs/endMs. */
  @Field var segments: List<Segment> = emptyList()
  @Field var crop: CropRect? = null
  /** Relación ancho/alto final. Si no coincide con el recorte se rellena con bordes negros. */
  @Field var aspect: Double = 0.0
  /** Grados en sentido horario: 0, 90, 180, 270. */
  @Field var rotation: Int = 0
  @Field var flipH: Boolean = false
  @Field var flipV: Boolean = false
  @Field var speed: Double = 1.0
  @Field var volume: Double = 1.0
  @Field var mute: Boolean = false
  @Field var audioOnly: Boolean = false
  /** Lado corto máximo (720, 1080...). 0 = original. */
  @Field var maxShortSide: Int = 1080
  @Field var musicUri: String? = null
  @Field var musicVolume: Double = 0.8
  /** Lugar del video dentro del lienzo (0..1). Null = ajustado y centrado. */
  @Field var place: CropRect? = null
  /** Color del lienzo alrededor del video (vacío = negro). */
  @Field var bg: String = ""
  @Field var layers: List<LayerData> = emptyList()
  /** Si es > 0, uri es una foto y se hace un video de esta duración. */
  @Field var imageDurationMs: Double = 0.0
}

private class ExportFailed(msg: String) : CodedException(msg)

@UnstableApi
class GhostModule : Module() {
  private var transformer: Transformer? = null
  private var pending: Promise? = null
  private val main = Handler(Looper.getMainLooper())

  private val ctx: Context
    get() = appContext.reactContext ?: throw ExportFailed("Sin contexto")

  override fun definition() = ModuleDefinition {
    Name("GhostNative")
    Events("onProgress")

    Function("apkVersion") { Ota.apkVersion(ctx).toInt() }
    Function("otaBundleVersion") { Ota.activeBundleVersion(ctx) }

    AsyncFunction("installBundle") { path: String, bundleVersion: Int, forApk: Int? ->
      val f = File(Uri.parse(path).path!!)
      if (forApk != null) Ota.install(ctx, f, bundleVersion, forApk.toLong()) else Ota.install(ctx, f, bundleVersion)
    }

    Function("clearBundle") { Ota.clear(ctx) }

    Function("canInstall") { SelfUpdate.canInstall(ctx) }
    Function("needsReopen") { SelfUpdate.needsReopen(ctx) }
    Function("skipReopen") { SelfUpdate.skipReopen(ctx) }
    Function("openReopenPermission") { SelfUpdate.openReopenPermission(ctx) }
    Function("clearUpdateNotice") { SelfUpdate.clearNotice(ctx) }
    Function("openInstallPermission") { SelfUpdate.openPermission(ctx) }
    Function("installError") { SelfUpdate.lastError }

    AsyncFunction("installApk") { path: String ->
      SelfUpdate.lastError = null
      SelfUpdate.install(ctx, File(Uri.parse(path).path!!))
    }

    AsyncFunction("getInfo") { uri: String ->
      val r = MediaMetadataRetriever()
      try {
        r.setDataSource(ctx, Uri.parse(uri))
        val rot = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
        var w = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
        var h = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
        if (rot == 90 || rot == 270) { val t = w; w = h; h = t }
        mapOf(
          "width" to w,
          "height" to h,
          "durationMs" to (r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L),
          "hasAudio" to (r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO) == "yes"),
          "hasVideo" to (r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO) == "yes")
        )
      } finally {
        r.release()
      }
    }

    // Momentos exactos (ms) de los fotogramas entre dos tiempos. Mismo lector que el reproductor y la exportación.
    AsyncFunction("frameTimes") { uri: String, fromMs: Double, toMs: Double ->
      val x = androidx.media3.exoplayer.MediaExtractorCompat(ctx)
      try {
        x.setDataSource(ctx, Uri.parse(uri), null)
        val track = (0 until x.trackCount).firstOrNull {
          x.getTrackFormat(it).getString(android.media.MediaFormat.KEY_MIME)?.startsWith("video/") == true
        } ?: return@AsyncFunction emptyList<Double>()
        x.selectTrack(track)
        x.seekTo(max(0.0, fromMs * 1000).toLong(), androidx.media3.exoplayer.MediaExtractorCompat.SEEK_TO_PREVIOUS_SYNC)
        val out = mutableListOf<Double>()
        while (true) {
          val t = x.sampleTime
          // Vienen en orden de decodificación: se lee un poco más por los fotogramas B.
          if (t < 0 || t / 1000.0 > toMs + 500) break
          if (t / 1000.0 in fromMs..toMs) out += t / 1000.0
          if (!x.advance()) break
        }
        out.sorted()
      } finally {
        x.release()
      }
    }

    // Miniatura JPEG de un fotograma (para la lista de proyectos recientes).
    AsyncFunction("thumbnail") { uri: String, timeMs: Double, output: String ->
      val r = MediaMetadataRetriever()
      try {
        r.setDataSource(ctx, Uri.parse(uri))
        val us = (timeMs * 1000).toLong()
        val bmp = (if (android.os.Build.VERSION.SDK_INT >= 27)
          r.getScaledFrameAtTime(us, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 360, 360)
        else r.getFrameAtTime(us, MediaMetadataRetriever.OPTION_CLOSEST_SYNC))
          ?: throw ExportFailed("Sin fotograma")
        val out = File(Uri.parse(output).path ?: output)
        out.parentFile?.mkdirs()
        out.outputStream().use { bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 80, it) }
        bmp.recycle()
        Uri.fromFile(out).toString()
      } finally {
        r.release()
      }
    }

    // Volumen de vista previa (0..3) para el video y el audio.
    AsyncFunction("setPreviewGain") { p: expo.modules.kotlin.sharedobjects.SharedObject, gain: Double ->
      Boost.exoOf(p)?.let { Boost.apply(it, gain) }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("composeImage") { o: ComposeOptions -> Layers.composeImage(o) }

    AsyncFunction("makeGif") { o: GifOptions ->
      var last = 0L
      Gif.make(o) { p ->
        val now = System.currentTimeMillis()
        if (now - last > 200 || p >= 1.0) { last = now; sendEvent("onProgress", mapOf("progress" to p)) }
      }
    }

    AsyncFunction("cancel") {
      Gif.cancelled = true
      transformer?.cancel()
      transformer = null
      pending?.reject(ExportFailed("Cancelado"))
      pending = null
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("exportMedia") { o: ExportOptions, promise: Promise ->
      try {
        start(o, promise)
      } catch (e: Exception) {
        promise.reject(ExportFailed(e.message ?: "Error al exportar"))
      }
    }.runOnQueue(Queues.MAIN)
  }

  /** Null si va completo. */
  private fun trimOf(startMs: Double, endMs: Double): Trim? {
    val start = max(0.0, startMs * 1000).toLong()
    val end = if (endMs > startMs) (endMs * 1000).toLong() else androidx.media3.common.C.TIME_END_OF_SOURCE
    return if (start == 0L && end == androidx.media3.common.C.TIME_END_OF_SOURCE) null else Trim(start, end)
  }

  private fun volumeProcessor(v: Double): AudioProcessor {
    val p = ChannelMixingAudioProcessor()
    for (n in 1..2) p.putChannelMixingMatrix(ChannelMixingMatrix.createForConstantGain(n, n).scaleBy(v.toFloat()))
    return p
  }

  private fun start(o: ExportOptions, promise: Promise) {
    val out = File(Uri.parse(o.output).path ?: o.output)
    out.parentFile?.mkdirs()
    if (out.exists()) out.delete()

    // Los procesadores de audio guardan estado: cada parte necesita los suyos.
    fun audioFx(trim: Trim?, last: Boolean): List<AudioProcessor> = buildList {
      if (trim != null) add(TrimAudio(trim, last))
      if (o.speed != 1.0) add(SonicAudioProcessor().apply { setSpeed(o.speed.toFloat()); setPitch(1f) })
      if (o.volume != 1.0) add(volumeProcessor(o.volume))
      // Silenciar el original pero conservar la música: ganancia 0 en vez de quitar la pista.
      if (o.mute && o.musicUri != null && !o.audioOnly) add(volumeProcessor(0.0))
    }

    // Los de video se comparten entre las partes: el tiempo sigue corrido y las animaciones no se reinician.
    val video = mutableListOf<Effect>()
    if (o.speed != 1.0) video += SpeedChangeEffect(o.speed.toFloat())

    val image = o.imageDurationMs > 0
    if (!o.audioOnly) {
      val info = if (image) {
        val b = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
        android.graphics.BitmapFactory.decodeFile(Uri.parse(o.uri).path, b)
        Pair(max(2, b.outWidth), max(2, b.outHeight))
      } else MediaMetadataRetriever().let { r ->
        try {
          r.setDataSource(ctx, Uri.parse(o.uri))
          val rot = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
          val w = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 1280
          val h = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 720
          if (rot == 90 || rot == 270) Pair(h, w) else Pair(w, h)
        } finally { r.release() }
      }
      var w = info.first.toDouble()
      var h = info.second.toDouble()

      o.crop?.let { c ->
        val full = c.x <= 0.001 && c.y <= 0.001 && c.w >= 0.999 && c.h >= 0.999
        if (!full) {
          // Coordenadas normalizadas (0..1, y hacia abajo) -> NDC (-1..1, y hacia arriba)
          val l = (c.x * 2 - 1).toFloat()
          val r = ((c.x + c.w) * 2 - 1).toFloat()
          val t = (1 - c.y * 2).toFloat()
          val b = (1 - (c.y + c.h) * 2).toFloat()
          video += Crop(l, r, b, t)
          w *= c.w; h *= c.h
        }
      }

      val rot = ((o.rotation % 360) + 360) % 360
      if (rot != 0 || o.flipH || o.flipV) {
        video += ScaleAndRotateTransformation.Builder()
          .setScale(if (o.flipH) -1f else 1f, if (o.flipV) -1f else 1f)
          .setRotationDegrees(-rot.toFloat()) // Media3 gira en sentido antihorario
          .build()
        if (rot == 90 || rot == 270) { val t = w; w = h; h = t }
      }

      // Relación de aspecto final (con bordes si hace falta) + límite de resolución.
      var outW = w
      var outH = h
      if (o.aspect > 0) {
        if (w / h > o.aspect) outH = w / o.aspect else outW = h * o.aspect
      }
      if (o.maxShortSide > 0) {
        val s = min(1.0, o.maxShortSide / min(outW, outH))
        outW *= s; outH *= s
      }
      val even = { v: Double -> max(2, (v / 2).roundToInt() * 2) }
      val fw = even(outW)
      val fh = even(outH)
      video += Presentation.createForWidthAndHeight(fw, fh, Presentation.LAYOUT_SCALE_TO_FIT)

      // Mover/achicar el video dentro del lienzo.
      val ca = w / h
      val fa = fw.toDouble() / fh
      val fitW = if (ca > fa) 1.0 else ca / fa
      val pl = o.place
      if (pl != null) {
        val sc = (pl.w / fitW).toFloat()
        val tx = ((pl.x + pl.w / 2) * 2 - 1).toFloat()
        val ty = (1 - (pl.y + pl.h / 2) * 2).toFloat()
        if (kotlin.math.abs(sc - 1f) > 0.002f || kotlin.math.abs(tx) > 0.002f || kotlin.math.abs(ty) > 0.002f) {
          val m = android.graphics.Matrix().apply { postScale(sc, sc); postTranslate(tx, ty) }
          video += MatrixTransformation { _ -> m }
        }
      }

      // Fondo de color y capas (texto, figuras) como una imagen encima.
      val bgColor = if (o.bg.equals("#000000", true)) "" else o.bg
      if (o.layers.isNotEmpty() || (pl != null && bgColor.isNotEmpty())) {
        val bmp = android.graphics.Bitmap.createBitmap(fw, fh, android.graphics.Bitmap.Config.ARGB_8888)
        val c = android.graphics.Canvas(bmp)
        if (pl != null) Layers.drawBackgroundAround(c, fw, fh, pl, bgColor)
        val moving = o.layers.filter { it.anim.isNotEmpty() }
        Layers.draw(c, fw, o.layers.filter { it.anim.isEmpty() })
        if (moving.isEmpty()) {
          video += OverlayEffect(listOf(BitmapOverlay.createStaticBitmapOverlay(bmp)))
        } else {
          // Con movimiento: se redibuja cada cuadro. Dos bitmaps alternados para que Media3 suba la imagen nueva.
          val bufs = arrayOf(
            android.graphics.Bitmap.createBitmap(fw, fh, android.graphics.Bitmap.Config.ARGB_8888),
            android.graphics.Bitmap.createBitmap(fw, fh, android.graphics.Bitmap.Config.ARGB_8888),
          )
          val overlay = object : BitmapOverlay() {
            var i = 0
            override fun getBitmap(presentationTimeUs: Long): android.graphics.Bitmap {
              val b = bufs[i]
              i = 1 - i
              b.eraseColor(0)
              val cc = android.graphics.Canvas(b)
              cc.drawBitmap(bmp, 0f, 0f, null)
              Layers.draw(cc, fw, moving, presentationTimeUs / 1_000_000.0)
              return b
            }
          }
          video += OverlayEffect(listOf(overlay))
        }
      }
    }

    val trims = when {
      image -> listOf(null)
      o.segments.isNotEmpty() -> o.segments.map { trimOf(it.startMs, it.endMs) }
      else -> listOf(trimOf(o.startMs, o.endMs))
    }
    val items = trims.map { trim ->
      val media = if (image) {
        val mime = if (o.uri.lowercase().endsWith(".png")) MimeTypes.IMAGE_PNG else MimeTypes.IMAGE_JPEG
        MediaItem.Builder().setUri(Uri.parse(o.uri)).setMimeType(mime).setImageDurationMs(o.imageDurationMs.toLong()).build()
      } else if (trim != null) Precise.item(Uri.parse(o.uri), trim)
      else MediaItem.fromUri(Uri.parse(o.uri))
      val builder = EditedMediaItem.Builder(media)
      if (image) builder.setFrameRate(30)
      builder
        .setRemoveAudio(image || (o.mute && o.musicUri == null && !o.audioOnly))
        .setRemoveVideo(o.audioOnly)
        .setEffects(Effects(audioFx(trim, trim === trims.last()), if (o.audioOnly) emptyList() else video))
        .build()
    }

    val sequences = mutableListOf(EditedMediaItemSequence.Builder(items).build())
    o.musicUri?.let { music ->
      val m = EditedMediaItem.Builder(MediaItem.fromUri(Uri.parse(music)))
        .setRemoveVideo(true)
        .setEffects(Effects(listOf(volumeProcessor(o.musicVolume)), emptyList()))
        .build()
      sequences += EditedMediaItemSequence.Builder(listOf(m)).setIsLooping(true).build()
    }
    val composition = Composition.Builder(sequences).build()

    val t = Transformer.Builder(ctx)
      .apply { if (trims.any { it != null }) { setAssetLoaderFactory(Precise.assetLoader(ctx)); setEncoderFactory(Precise.encoder(ctx)) } }
      .setVideoMimeType(MimeTypes.VIDEO_H264)
      .setAudioMimeType(MimeTypes.AUDIO_AAC)
      .addListener(object : Transformer.Listener {
        override fun onCompleted(composition: Composition, result: ExportResult) {
          transformer = null
          pending = null
          sendEvent("onProgress", mapOf("progress" to 1.0))
          promise.resolve(Uri.fromFile(out).toString())
        }

        override fun onError(composition: Composition, result: ExportResult, e: ExportException) {
          transformer = null
          pending = null
          promise.reject(ExportFailed(e.message ?: "Error al exportar (${e.errorCodeName})"))
        }
      })
      .build()
    transformer?.cancel()
    pending?.reject(ExportFailed("Cancelado"))
    transformer = t
    pending = promise

    t.start(composition, out.absolutePath)

    val holder = ProgressHolder()
    val tick = object : Runnable {
      override fun run() {
        val cur = transformer ?: return
        if (cur !== t) return
        if (t.getProgress(holder) == Transformer.PROGRESS_STATE_AVAILABLE) {
          sendEvent("onProgress", mapOf("progress" to holder.progress / 100.0))
        }
        main.postDelayed(this, 300)
      }
    }
    this.main.postDelayed(tick, 300)
  }
}
