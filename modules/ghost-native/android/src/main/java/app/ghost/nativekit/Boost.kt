package app.ghost.nativekit

import android.media.audiofx.LoudnessEnhancer
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import expo.modules.kotlin.sharedobjects.SharedObject
import expo.modules.kotlin.sharedobjects.SharedRef
import kotlin.math.log10
import kotlin.math.roundToInt

/** Volumen de la vista previa por encima del 100%: el reproductor llega a 1.0 y el resto lo sube LoudnessEnhancer. */
object Boost {
  private val enhancers = mutableMapOf<Int, LoudnessEnhancer>()

  /** El ExoPlayer de un reproductor de expo-video (propiedad player) o expo-audio (SharedRef). */
  fun exoOf(obj: SharedObject): ExoPlayer? {
    if (obj is SharedRef<*>) (obj.ref as? ExoPlayer)?.let { return it }
    return try {
      obj.javaClass.methods.firstOrNull { it.name == "getPlayer" && it.parameterCount == 0 }?.invoke(obj) as? ExoPlayer
    } catch (_: Exception) { null }
  }

  fun apply(player: Player, gain: Double) {
    val exo = player as? ExoPlayer ?: return
    val session = exo.audioSessionId
    if (session == C.AUDIO_SESSION_ID_UNSET) return
    val extra = if (gain > 1.0) (2000 * log10(gain)).roundToInt() else 0 // milibeles
    try {
      val e = enhancers.getOrPut(session) { LoudnessEnhancer(session) }
      e.setTargetGain(extra)
      e.enabled = extra > 0
    } catch (_: Exception) {}
  }
}
