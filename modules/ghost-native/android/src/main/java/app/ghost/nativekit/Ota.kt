package app.ghost.nativekit

import android.content.Context
import android.os.Build
import org.json.JSONObject
import java.io.File

/** Bundles JS descargados desde GitHub Releases. Solo valen para el APK con el que se descargaron. */
object Ota {
  private fun dir(ctx: Context) = File(ctx.filesDir, "ota")
  private fun bundle(ctx: Context) = File(dir(ctx), "index.android.bundle")
  private fun meta(ctx: Context) = File(dir(ctx), "meta.json")

  fun apkVersion(ctx: Context): Long {
    val info = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
    @Suppress("DEPRECATION")
    return if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
  }

  private fun readMeta(ctx: Context): JSONObject? =
    try { JSONObject(meta(ctx).readText()) } catch (_: Exception) { null }

  /** Ruta del bundle activo o null para usar el que trae el APK. */
  fun activeBundle(ctx: Context): String? {
    val m = readMeta(ctx) ?: return null
    val b = bundle(ctx)
    if (!b.exists() || m.optLong("apkVersion", -1) != apkVersion(ctx)) return null
    return b.absolutePath
  }

  fun activeBundleVersion(ctx: Context): Int? =
    if (activeBundle(ctx) != null) readMeta(ctx)?.optInt("bundleVersion") else null

  /** apkVersion: el APK para el que vale este bundle (por defecto, el instalado). */
  fun install(ctx: Context, downloaded: File, bundleVersion: Int, apkVersion: Long = apkVersion(ctx)) {
    val d = dir(ctx); d.mkdirs()
    val tmp = File(d, "index.android.bundle.tmp")
    downloaded.copyTo(tmp, overwrite = true)
    downloaded.delete()
    if (!tmp.renameTo(bundle(ctx))) { tmp.copyTo(bundle(ctx), overwrite = true); tmp.delete() }
    meta(ctx).writeText(JSONObject().put("apkVersion", apkVersion).put("bundleVersion", bundleVersion).toString())
  }

  fun clear(ctx: Context) { dir(ctx).deleteRecursively() }
}
