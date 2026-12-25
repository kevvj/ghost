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
import androidx.media3.effect.FrameDropEffect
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

/** Una pieza de la línea de tiempo. */
class ClipData : Record {
  /** main (el video del proyecto), video (otro video), image o gap (hueco negro). */
  @Field var kind: String = "main"
  @Field var uri: String = ""
  @Field var startMs: Double = 0.0
  /** -1 = hasta el final del archivo. */
  @Field var endMs: Double = -1.0
  /** Lo que ocupa, sin contar la velocidad. */
  @Field var durationMs: Double = 0.0
  @Field var muted: Boolean = false

  val still get() = kind == "image" || kind == "gap"
}

/** Un audio añadido. atMs y lenMs son tiempos del resultado (ya con la velocidad). */
class AudioData : Record {
  @Field var uri: String = ""
  @Field var atMs: Double = 0.0
  @Field var lenMs: Double = 0.0
  @Field var startMs: Double = 0.0
  @Field var endMs: Double = 0.0
  @Field var speed: Double = 1.0
  @Field var volume: Double = 1.0
  /** Se repite hasta llenar lenMs. */
  @Field var loop: Boolean = false
}

class ExportOptions : Record {
  @Field var uri: String = ""
  @Field var output: String = ""
  @Field var startMs: Double = 0.0
  @Field var endMs: Double = -1.0
  /** Línea de tiempo: piezas en orden, se unen. Si hay, reemplaza a startMs/endMs. */
  @Field var clips: List<ClipData> = emptyList()
  @Field var audios: List<AudioData> = emptyList()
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

  private fun imageItem(uri: String, durationMs: Double): MediaItem {
    val mime = if (uri.lowercase().endsWith(".png")) MimeTypes.IMAGE_PNG else MimeTypes.IMAGE_JPEG
    return MediaItem.Builder().setUri(Uri.parse(uri)).setMimeType(mime).setImageDurationMs(max(1, durationMs.toLong())).build()
  }

  /** Imagen negra para los huecos. */
  private fun blackImage(): String {
    val f = File(ctx.cacheDir, "ghost-negro.png")
    if (!f.exists()) {
      val b = android.graphics.Bitmap.createBitmap(16, 16, android.graphics.Bitmap.Config.ARGB_8888)
      b.eraseColor(android.graphics.Color.BLACK)
      f.outputStream().use { b.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
      b.recycle()
    }
    return Uri.fromFile(f).toString()
  }

  private fun hasAudioTrack(uri: String): Boolean {
    val r = MediaMetadataRetriever()
    return try {
      r.setDataSource(ctx, Uri.parse(uri))
      r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO) == "yes"
    } catch (_: Exception) { false } finally { r.release() }
  }

  /** Un audio en su momento: silencio, y luego el corte (repetido si hace falta). */
  private fun audioSequence(a: AudioData): EditedMediaItemSequence? {
    val piece = (a.endMs - a.startMs) / a.speed
    if (piece < 10 || a.lenMs < 10 || !hasAudioTrack(a.uri)) return null
    val seq = EditedMediaItemSequence.Builder(setOf(androidx.media3.common.C.TRACK_TYPE_AUDIO))
    if (a.atMs >= 1) seq.addGap((a.atMs * 1000).toLong())
    var left = a.lenMs
    do {
      val take = min(piece, left)
      left -= take
      val trim = Trim((a.startMs * 1000).toLong(), ((a.startMs + take * a.speed) * 1000).toLong())
      val fx = buildList<AudioProcessor> {
        add(TrimAudio(trim, false))
        add(EdgeFade(true, true))
        if (a.speed != 1.0) add(SonicAudioProcessor().apply { setSpeed(a.speed.toFloat()); setPitch(1f) })
        if (a.volume != 1.0) add(volumeProcessor(a.volume))
      }
      seq.addItem(EditedMediaItem.Builder(Precise.item(Uri.parse(a.uri), trim)).setRemoveVideo(true).setEffects(Effects(fx, emptyList())).build())
    } while (a.loop && left >= 10)
    return seq.build()
  }

  /** Fotogramas por segundo de un video (0 si no se sabe). */
  private fun frameRate(uri: String): Double {
    val x = android.media.MediaExtractor()
    return try {
      x.setDataSource(ctx, Uri.parse(uri), null)
      val i = (0 until x.trackCount).first { x.getTrackFormat(it).getString(android.media.MediaFormat.KEY_MIME)?.startsWith("video/") == true }
      x.selectTrack(i)
      // Se miden los primeros: el dato del archivo a veces falta o no es cierto.
      val times = mutableListOf<Long>()
      while (times.size < 60 && x.sampleTime >= 0) { times += x.sampleTime; if (!x.advance()) break }
      val span = (times.maxOrNull() ?: 0L) - (times.minOrNull() ?: 0L)
      if (span > 0) (times.size - 1) * 1e6 / span else 0.0
    } catch (_: Exception) { 0.0 } finally { x.release() }
  }

  /**
   * Cambia la velocidad. Al acelerar sobran fotogramas (30 fps a 3x son 90, y otra vez a 3x, 270): los celulares
   * no pueden con tantos y el video se ve lento o trabado. Se dejan 30 o 60 por segundo, como el original.
   */
  private fun speedEffects(uri: String, speed: Double): List<Effect> = buildList {
    if (speed == 1.0) return@buildList
    add(SpeedChangeEffect(speed.toFloat()))
    if (speed < 1.0) return@buildList
    val fps = frameRate(uri)
    if (fps * speed > 61) add(FrameDropEffect.createDefaultFrameDropEffect(if (fps < 50) 30f else 60f))
  }

  private fun layersOverlay(layers: List<LayerData>, w: Int, h: Int): BitmapOverlay {
    fun bitmap() = android.graphics.Bitmap.createBitmap(w, h, android.graphics.Bitmap.Config.ARGB_8888)
    if (layers.none { it.timed || it.anim.isNotEmpty() }) {
      return BitmapOverlay.createStaticBitmapOverlay(bitmap().also { Layers.draw(android.graphics.Canvas(it), w, layers) })
    }
    // Se redibuja solo si algo se mueve, aparece o se va. Dos bitmaps alternados para que Media3 suba la imagen nueva.
    val bufs = arrayOf(bitmap(), bitmap())
    return object : BitmapOverlay() {
      var i = 0
      var shown: List<LayerData>? = null
      override fun getBitmap(presentationTimeUs: Long): android.graphics.Bitmap {
        val t = presentationTimeUs / 1_000_000.0
        val now = layers.filter { it.visibleAt(t) }
        if (now == shown && now.none { it.anim.isNotEmpty() }) return bufs[i]
        shown = now
        i = 1 - i
        bufs[i].eraseColor(0)
        Layers.draw(android.graphics.Canvas(bufs[i]), w, now, t)
        return bufs[i]
      }
    }
  }

  private fun start(o: ExportOptions, promise: Promise) {
    val out = File(Uri.parse(o.output).path ?: o.output)
    out.parentFile?.mkdirs()
    if (out.exists()) out.delete()

    // Los procesadores de audio guardan estado: cada parte necesita los suyos.
    fun clipAudioFx(trim: Trim?, last: Boolean, first: Boolean = true): List<AudioProcessor> = buildList {
      if (trim != null) add(TrimAudio(trim, last))
      if (!first || !last) add(EdgeFade(!first, !last))
      if (o.speed != 1.0) add(SonicAudioProcessor().apply { setSpeed(o.speed.toFloat()); setPitch(1f) })
      if (o.volume != 1.0) add(volumeProcessor(o.volume))
      // Silenciar el original pero conservar la música: ganancia 0 en vez de quitar la pista.
      if (o.mute && o.musicUri != null && !o.audioOnly) add(volumeProcessor(0.0))
    }

    // Los de video se comparten entre las piezas del original. Media3 reinicia la velocidad en cada pieza y le
    // suma lo que duraron las anteriores: las capas siempre reciben el tiempo del resultado.
    val video = mutableListOf<Effect>()
    // Lo que va encima de todo (también de otros videos, imágenes y huecos).
    val top = mutableListOf<Effect>()
    var frame = Pair(2, 2)
    val image = o.imageDurationMs > 0
    if (!o.audioOnly && !image) video += speedEffects(o.uri, o.speed)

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
      frame = Pair(fw, fh)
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

      // Fondo de color alrededor del video.
      val bgColor = if (o.bg.equals("#000000", true)) "" else o.bg
      if (pl != null && bgColor.isNotEmpty()) {
        val b = android.graphics.Bitmap.createBitmap(fw, fh, android.graphics.Bitmap.Config.ARGB_8888)
        Layers.drawBackgroundAround(android.graphics.Canvas(b), fw, fh, pl, bgColor)
        video += OverlayEffect(listOf(BitmapOverlay.createStaticBitmapOverlay(b)))
      }
      // Capas (texto, figuras, imágenes) como una imagen encima.
      if (o.layers.isNotEmpty()) top += OverlayEffect(listOf(layersOverlay(o.layers, fw, fh)))
    }

    val hasClips = o.clips.isNotEmpty()
    val trims = when {
      image -> listOf(null)
      hasClips -> o.clips.map { if (it.still) null else trimOf(it.startMs, it.endMs) }
      else -> listOf(trimOf(o.startMs, o.endMs))
    }
    val fit = Presentation.createForWidthAndHeight(frame.first, frame.second, Presentation.LAYOUT_SCALE_TO_FIT)
    val sound = HashMap<String, Boolean>()
    fun hasAudio(uri: String) = sound.getOrPut(uri) { hasAudioTrack(uri) }

    // La pista principal.
    val mainSequence = if (!hasClips) {
      val trim = trims[0]
      val media = if (image) imageItem(o.uri, o.imageDurationMs)
      else if (trim != null) Precise.item(Uri.parse(o.uri), trim)
      else MediaItem.fromUri(Uri.parse(o.uri))
      val b = EditedMediaItem.Builder(media)
      if (image) b.setFrameRate(30)
      b.setRemoveAudio(image || (o.mute && o.musicUri == null && !o.audioOnly))
        .setRemoveVideo(o.audioOnly)
        .setEffects(Effects(clipAudioFx(trim, true), if (o.audioOnly) emptyList() else video + top))
      EditedMediaItemSequence.Builder(listOf(b.build())).build()
    } else {
      fun sounds(c: ClipData) = !c.still && !c.muted && !o.mute && hasAudio(c.uri.ifEmpty { o.uri })
      val withAudio = o.audioOnly || o.audios.isNotEmpty() || o.clips.any { sounds(it) }
      val types = buildSet {
        if (withAudio) add(androidx.media3.common.C.TRACK_TYPE_AUDIO)
        if (!o.audioOnly) add(androidx.media3.common.C.TRACK_TYPE_VIDEO)
      }
      val seq = EditedMediaItemSequence.Builder(types)
      o.clips.forEachIndexed { i, c ->
        val trim = trims[i]
        val outMs = c.durationMs / o.speed
        if (o.audioOnly && !sounds(c)) {
          seq.addGap((outMs * 1000).toLong())
        } else if (c.still) {
          val uri = if (c.kind == "gap") blackImage() else c.uri
          seq.addItem(
            EditedMediaItem.Builder(imageItem(uri, outMs)).setFrameRate(30).setRemoveAudio(true)
              .setEffects(Effects(emptyList(), listOf<Effect>(fit) + top)).build()
          )
        } else {
          val uri = Uri.parse(c.uri.ifEmpty { o.uri })
          val fx = when {
            o.audioOnly -> emptyList()
            c.kind == "video" -> buildList<Effect> {
              addAll(speedEffects(c.uri, o.speed))
              add(fit)
              addAll(top)
            }
            else -> video + top
          }
          seq.addItem(
            EditedMediaItem.Builder(if (trim != null) Precise.item(uri, trim) else MediaItem.fromUri(uri))
              .setRemoveAudio(!sounds(c)).setRemoveVideo(o.audioOnly)
              .setEffects(Effects(if (sounds(c)) clipAudioFx(trim, i == o.clips.lastIndex, i == 0) else emptyList(), fx)).build()
          )
        }
      }
      seq.build()
    }

    val sequences = mutableListOf(mainSequence)
    for (a in o.audios) audioSequence(a)?.let { sequences += it }
    o.musicUri?.let { music ->
      val m = EditedMediaItem.Builder(MediaItem.fromUri(Uri.parse(music)))
        .setRemoveVideo(true)
        .setEffects(Effects(listOf(volumeProcessor(o.musicVolume)), emptyList()))
        .build()
      sequences += EditedMediaItemSequence.Builder(listOf(m)).setIsLooping(true).build()
    }
    val composition = Composition.Builder(sequences)
      // Un video HDR no se puede mezclar con imágenes u otros videos: todo a SDR.
      .apply { if (o.clips.any { it.kind != "main" }) setHdrMode(Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL) }
      .build()

    val t = Transformer.Builder(ctx)
      .apply { if (trims.any { it != null } || o.audios.isNotEmpty()) { setAssetLoaderFactory(Precise.assetLoader(ctx)); setEncoderFactory(Precise.encoder(ctx)) } }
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
