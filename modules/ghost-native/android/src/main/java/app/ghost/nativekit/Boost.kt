package app.ghost.nativekit

import android.media.audiofx.LoudnessEnhancer
import android.util.Log
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import expo.modules.kotlin.sharedobjects.SharedObject
import expo.modules.kotlin.sharedobjects.SharedRef
import java.lang.ref.WeakReference
import java.util.WeakHashMap
import kotlin.math.log10
import kotlin.math.roundToInt

/** Volumen de la vista previa por encima del 100%: el reproductor llega a 1.0 y el resto lo sube LoudnessEnhancer. */
object Boost {
  private class State(var gain: Double, var session: Int = C.AUDIO_SESSION_ID_UNSET, var enhancer: LoudnessEnhancer? = null)

  private val states = WeakHashMap<ExoPlayer, State>()

  /**
   * El ExoPlayer de un reproductor de expo-audio (SharedRef) o expo-video (campo).
   * Se busca por tipo y no por nombre: en release R8 renombra los métodos y campos.
   */
  fun exoOf(obj: SharedObject): ExoPlayer? {
    if (obj is SharedRef<*>) (obj.ref as? ExoPlayer)?.let { return it }
    var c: Class<*>? = obj.javaClass
    while (c != null && c != Any::class.java) {
      for (f in c.declaredFields) {
        try {
          f.isAccessible = true
          (f.get(obj) as? ExoPlayer)?.let { return it }
        } catch (_: Exception) {}
      }
      c = c.superclass
    }
    return null
  }

  fun apply(exo: ExoPlayer, gain: Double) {
    val known = states[exo]
    val s = known ?: State(gain).also { states[exo] = it }
    s.gain = gain
    if (known == null) {
      // La sesión de audio puede llegar después de crear el reproductor, o cambiar.
      val ref = WeakReference(exo)
      exo.addListener(object : Player.Listener {
        override fun onAudioSessionIdChanged(audioSessionId: Int) {
          ref.get()?.let { update(s, audioSessionId) }
        }
      })
    }
    update(s, exo.audioSessionId)
  }

  private fun update(s: State, session: Int) {
    if (session == C.AUDIO_SESSION_ID_UNSET) return
    val extra = if (s.gain > 1.0) (2000 * log10(s.gain)).roundToInt() else 0 // milibeles
    try {
      if (s.session != session) {
        s.enhancer?.release()
        s.enhancer = null
        s.session = session
      }
      if (extra == 0 && s.enhancer == null) return
      val e = s.enhancer ?: LoudnessEnhancer(session).also { s.enhancer = it }
      e.setTargetGain(extra)
      e.enabled = extra > 0
    } catch (e: Exception) {
      Log.w("Ghost", "No se pudo subir el volumen de la vista previa", e)
    }
  }
}
