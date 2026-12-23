package app.ghost.nativekit

import android.content.Context
import android.media.MediaCodec
import android.view.Surface
import android.media.metrics.LogSessionId
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.Clock
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSourceBitmapLoader
import androidx.media3.decoder.DecoderInputBuffer
import androidx.media3.exoplayer.FormatHolder
import androidx.media3.exoplayer.LoadingInfo
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.exoplayer.drm.DrmSessionManagerProvider
import androidx.media3.exoplayer.source.ClippingMediaSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MediaPeriod
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.SampleStream
import androidx.media3.exoplayer.source.TrackGroupArray
import androidx.media3.exoplayer.source.WrappingMediaSource
import androidx.media3.exoplayer.trackselection.ExoTrackSelection
import androidx.media3.exoplayer.upstream.Allocator
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.transformer.Codec
import androidx.media3.transformer.DefaultAssetLoaderFactory
import androidx.media3.transformer.DefaultDecoderFactory
import androidx.media3.transformer.DefaultEncoderFactory
import java.nio.ByteBuffer
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

// Corte exacto. Media3 solo no alcanza:
//  - Video: corta en el primer fotograma (en orden de decodificación) que pasa del final, y con fotogramas B
//    se pierden los últimos. Aquí se sigue leyendo y se descartan ya decodificados los que sobran.
//  - Audio: corta por bloques de ~21 ms y, si no empieza en 0, olvida el retardo del AAC. Aquí se recorta por muestras.

/** Corte de una parte. Va como `tag` del MediaItem y lo comparten el lector y el procesador de audio. */
class Trim(val startUs: Long, val endUs: Long) {
  /** Momento real de la primera muestra de audio que sale del decodificador. */
  @Volatile var firstAudioUs: Long = C.TIME_UNSET
  val hasEnd get() = endUs != C.TIME_END_OF_SOURCE
}

@UnstableApi
object Precise {
  fun item(uri: android.net.Uri, trim: Trim): MediaItem = MediaItem.Builder().setUri(uri).setTag(trim).build()

  fun assetLoader(ctx: Context) = DefaultAssetLoaderFactory(
    ctx, DecoderFactory(DefaultDecoderFactory.Builder(ctx).build()), Clock.DEFAULT, SourceFactory(ctx),
    DataSourceBitmapLoader.Builder(ctx).build()
  )

  /** Con cortes siempre se recodifica: copiar tal cual solo puede empezar en un fotograma clave. */
  fun encoder(ctx: Context): Codec.EncoderFactory {
    val d = DefaultEncoderFactory.Builder(ctx).build()
    return object : Codec.EncoderFactory by d {
      override fun audioNeedsEncoding() = d.audioNeedsEncoding()
      override fun videoNeedsEncoding() = true
    }
  }
}

@UnstableApi
private class SourceFactory(ctx: Context) : MediaSource.Factory {
  private val d = DefaultMediaSourceFactory(ctx, DefaultExtractorsFactory().setConstantBitrateSeekingEnabled(true))
  override fun setDrmSessionManagerProvider(p: DrmSessionManagerProvider) = apply { d.setDrmSessionManagerProvider(p) }
  override fun setLoadErrorHandlingPolicy(p: LoadErrorHandlingPolicy) = apply { d.setLoadErrorHandlingPolicy(p) }
  override fun getSupportedTypes() = d.supportedTypes
  override fun createMediaSource(item: MediaItem): MediaSource {
    val src = d.createMediaSource(item)
    val trim = item.localConfiguration?.tag as? Trim ?: return src
    return ClippingMediaSource.Builder(PreciseSource(src, trim))
      .setStartPositionUs(trim.startUs).setEndPositionUs(trim.endUs).build()
  }
}

@UnstableApi
private class PreciseSource(src: MediaSource, val trim: Trim) : WrappingMediaSource(src) {
  override fun createPeriod(id: MediaSource.MediaPeriodId, allocator: Allocator, startPositionUs: Long): MediaPeriod =
    PrecisePeriod(super.createPeriod(id, allocator, startPositionUs), trim)

  override fun releasePeriod(p: MediaPeriod) = super.releasePeriod((p as PrecisePeriod).child)
}

@UnstableApi
private class PrecisePeriod(val child: MediaPeriod, val trim: Trim) : MediaPeriod, MediaPeriod.Callback {
  private var callback: MediaPeriod.Callback? = null

  override fun prepare(cb: MediaPeriod.Callback, positionUs: Long) { callback = cb; child.prepare(this, positionUs) }
  override fun onPrepared(p: MediaPeriod) { callback?.onPrepared(this) }
  override fun onContinueLoadingRequested(p: MediaPeriod) { callback?.onContinueLoadingRequested(this) }
  override fun maybeThrowPrepareError() = child.maybeThrowPrepareError()
  override fun getTrackGroups(): TrackGroupArray = child.trackGroups

  override fun selectTracks(
    sel: Array<out ExoTrackSelection?>, retain: BooleanArray, streams: Array<SampleStream?>, reset: BooleanArray, positionUs: Long
  ): Long {
    val old = streams.map { it as PreciseStream? }
    val inner = Array(streams.size) { old[it]?.child }
    val pos = child.selectTracks(sel, retain, inner, reset, positionUs)
    for (i in streams.indices) {
      val s = inner[i]
      streams[i] = when {
        s == null -> null
        old[i]?.child === s -> old[i]
        else -> PreciseStream(s, sel[i]!!.selectedFormat, trim)
      }
    }
    return pos
  }

  override fun discardBuffer(positionUs: Long, toKeyframe: Boolean) = child.discardBuffer(positionUs, toKeyframe)
  override fun readDiscontinuity() = child.readDiscontinuity()
  override fun seekToUs(positionUs: Long) = child.seekToUs(positionUs)
  override fun getAdjustedSeekPositionUs(positionUs: Long, p: SeekParameters) = child.getAdjustedSeekPositionUs(positionUs, p)
  override fun continueLoading(info: LoadingInfo) = child.continueLoading(info)
  override fun isLoading() = child.isLoading
  override fun reevaluateBuffer(positionUs: Long) = child.reevaluateBuffer(positionUs)

  // Se dice que hay menos cargado para que siga leyendo un poco después del final.
  override fun getBufferedPositionUs() = less(child.bufferedPositionUs)
  override fun getNextLoadPositionUs() = less(child.nextLoadPositionUs)
  private fun less(us: Long) = if (us == C.TIME_END_OF_SOURCE) us else max(0L, us - EXTRA_US)

  private companion object { const val EXTRA_US = 1_000_000L }
}

@UnstableApi
private class PreciseStream(val child: SampleStream, format: Format, val trim: Trim) : SampleStream {
  private val isVideo = MimeTypes.isVideo(format.sampleMimeType)
  private val isAudio = MimeTypes.isAudio(format.sampleMimeType)
  // Con retardo de AAC, los tiempos vienen corridos y al empezar en 0 lo recorta el decodificador.
  private val delayUs =
    if (isAudio && trim.startUs > 0 && format.encoderDelay > 0 && format.sampleRate > 0) format.encoderDelay * 1_000_000L / format.sampleRate else 0L
  private var past = 0
  private var ended = false

  override fun isReady() = ended || child.isReady
  override fun maybeThrowError() = child.maybeThrowError()
  override fun skipData(positionUs: Long) = child.skipData(positionUs)

  override fun readData(h: FormatHolder, b: DecoderInputBuffer, flags: Int): Int {
    if (ended) return end(b)
    val r = child.readData(h, b, flags)
    if (r != C.RESULT_BUFFER_READ || b.isEndOfStream) return r
    if (isAudio) {
      val t = b.timeUs - delayUs
      // Se lee un poco de más: el decodificador se guarda los últimos bloques. TrimAudio quita lo que sobre.
      if (trim.hasEnd && t >= trim.endUs + POSTROLL_US) return end(b)
      if (trim.firstAudioUs == C.TIME_UNSET && t >= trim.startUs - PREROLL_US) trim.firstAudioUs = t
      // Lo anterior al inicio se decodifica igual y se quita después, por muestras.
      b.timeUs = if (trim.firstAudioUs == C.TIME_UNSET) t else max(t, trim.startUs)
      if (trim.hasEnd) b.timeUs = min(b.timeUs, trim.endUs - 1)
    } else if (isVideo && trim.hasEnd && b.timeUs >= trim.endUs) {
      // Pasa del final: puede hacer falta para decodificar otros que sí van. Se marca para descartarlo.
      if (++past > MAX_REORDER) return end(b)
      b.timeUs = trim.endUs - 300 + past
      b.addFlag(C.BUFFER_FLAG_FIRST_SAMPLE)
    }
    return r
  }

  private fun end(b: DecoderInputBuffer): Int {
    ended = true
    b.clear()
    b.setFlags(C.BUFFER_FLAG_END_OF_STREAM)
    return C.RESULT_BUFFER_READ
  }

  private companion object {
    const val MAX_REORDER = 16
    const val PREROLL_US = 60_000L
    const val POSTROLL_US = 150_000L
  }
}

@UnstableApi
private class DecoderFactory(val d: Codec.DecoderFactory) : Codec.DecoderFactory {
  override fun createForAudioDecoding(format: Format, id: LogSessionId?): Codec = d.createForAudioDecoding(format, id)
  override fun createForVideoDecoding(format: Format, surface: Surface, toneMap: Boolean, id: LogSessionId?): Codec =
    PreciseCodec(d.createForVideoDecoding(format, surface, toneMap, id))
}

/** Descarta, ya decodificados, los fotogramas marcados por [PreciseStream]. */
@UnstableApi
private class PreciseCodec(val d: Codec) : Codec by d {
  private val drop = HashSet<Long>()

  override fun getMaxPendingFrameCount() = d.maxPendingFrameCount

  override fun queueInputBuffer(b: DecoderInputBuffer) {
    if (!b.isEndOfStream && b.isFirstSample) drop += b.timeUs
    d.queueInputBuffer(b)
  }

  override fun getOutputBufferInfo(): MediaCodec.BufferInfo? {
    while (true) {
      val i = d.outputBufferInfo ?: return null
      if (!drop.remove(i.presentationTimeUs)) return i
      d.releaseOutputBuffer(false)
    }
  }
}

/**
 * Procesador que añade algo al terminar. Media3 puede avisar del final cuando la última salida aún no se ha
 * recogido, y escribir ahí mismo la pisa (se pierde sonido y se oye un clic): lo del final espera su turno.
 */
@UnstableApi
abstract class TailProcessor : BaseAudioProcessor() {
  private var pending = false
  private var tailDone = false

  /** Escribe lo último con replaceOutputBuffer (o nada). */
  protected abstract fun writeTail()

  override fun onQueueEndOfStream() { if (!tailDone) { tailDone = true; pending = true } }

  override fun getOutput(): ByteBuffer {
    val out = super.getOutput()
    if (out.hasRemaining() || !pending) return out
    pending = false
    writeTail()
    return super.getOutput()
  }

  override fun isEnded() = !pending && super.isEnded()

  protected fun resetTail() { pending = false; tailDone = false }
}

/**
 * Deja el audio exactamente entre el inicio y el final del corte. Va de primero.
 * [last]: última parte. El codificador AAC se guarda los últimos ~50 ms: se le da silencio para que no se coma el audio.
 */
@UnstableApi
class TrimAudio(private val trim: Trim, private val last: Boolean) : TailProcessor() {
  private var started = false
  private var skip = 0L
  private var left = Long.MAX_VALUE

  override fun onConfigure(f: AudioProcessor.AudioFormat) = f

  override fun queueInput(input: ByteBuffer) {
    if (!input.hasRemaining()) return
    val frame = inputAudioFormat.bytesPerFrame
    var pad = 0L
    if (!started) {
      started = true
      val rate = inputAudioFormat.sampleRate
      val first = if (trim.firstAudioUs == C.TIME_UNSET) trim.startUs else trim.firstAudioUs
      val n = ((trim.startUs - first) * rate / 1e6).roundToLong()
      skip = max(0L, n)
      left = if (trim.hasEnd) ((trim.endUs - trim.startUs) * rate / 1e6).roundToLong() else Long.MAX_VALUE
      // El audio empieza después del corte: silencio para no adelantarlo.
      pad = min(min(max(0L, -n), left), 30L * rate)
      left -= pad
    }
    val s = min(skip, (input.remaining() / frame).toLong())
    skip -= s
    input.position(input.position() + (s * frame).toInt())
    val n = min(left, (input.remaining() / frame).toLong())
    left -= n
    val end = input.limit()
    if (pad + n > 0) {
      val out = replaceOutputBuffer(((pad + n) * frame).toInt())
      repeat((pad * frame).toInt()) { out.put(0) }
      input.limit(input.position() + (n * frame).toInt())
      out.put(input)
      out.flip()
    }
    input.limit(end)
    input.position(end)
  }

  override fun writeTail() {
    if (!last || !started) return
    val n = TAIL_FRAMES * inputAudioFormat.bytesPerFrame
    val out = replaceOutputBuffer(n)
    repeat(n) { out.put(0) }
    out.flip()
  }

  private companion object { const val TAIL_FRAMES = 2496 }

  override fun onFlush(m: AudioProcessor.StreamMetadata) { started = false; resetTail() }
}

/** Suaviza los bordes de una pieza (unos ms): sin esto, al unir sonidos distintos se oye un clic. */
@UnstableApi
class EdgeFade(private val fadeIn: Boolean, private val fadeOut: Boolean) : TailProcessor() {
  private var held = ByteArray(0) // lo último, hasta saber si es el final
  private var seen = 0L
  private var frames = 0

  override fun onConfigure(f: AudioProcessor.AudioFormat) = f

  override fun onFlush(m: AudioProcessor.StreamMetadata) {
    resetTail()
    held = ByteArray(0)
    seen = 0
    frames = (inputAudioFormat.sampleRate * FADE_S).toInt()
  }

  override fun queueInput(input: ByteBuffer) {
    if (!input.hasRemaining()) return
    val all = held.copyOf(held.size + input.remaining())
    input.get(all, held.size, input.remaining())
    val keep = if (fadeOut) min(all.size, frames * inputAudioFormat.bytesPerFrame) else 0
    held = all.copyOfRange(all.size - keep, all.size)
    if (all.size > keep) emit(all, all.size - keep, false)
  }

  override fun writeTail() {
    if (held.isNotEmpty()) emit(held, held.size, true)
    held = ByteArray(0)
  }

  private fun emit(data: ByteArray, size: Int, ending: Boolean) {
    val out = replaceOutputBuffer(size)
    out.put(data, 0, size)
    out.flip()
    val bpf = inputAudioFormat.bytesPerFrame
    val n = size / bpf
    for (f in 0 until n) {
      var g = 1.0
      if (fadeIn && seen < frames) g = curve(seen.toDouble() / frames)
      if (ending) g *= curve((n - 1 - f).toDouble() / n)
      seen++
      if (g >= 1.0) { if (!ending && seen >= frames) { seen += n - f - 1; break } else continue }
      for (c in 0 until inputAudioFormat.channelCount) {
        when (inputAudioFormat.encoding) {
          C.ENCODING_PCM_16BIT -> { val i = f * bpf + c * 2; out.putShort(i, (out.getShort(i) * g).toInt().toShort()) }
          C.ENCODING_PCM_FLOAT -> { val i = f * bpf + c * 4; out.putFloat(i, (out.getFloat(i) * g).toFloat()) }
        }
      }
    }
  }

  private fun curve(x: Double) = (1 - Math.cos(Math.PI * x.coerceIn(0.0, 1.0))) / 2

  private companion object { const val FADE_S = 0.012 }
}
