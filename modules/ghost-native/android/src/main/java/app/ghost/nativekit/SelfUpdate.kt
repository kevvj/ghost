package app.ghost.nativekit

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import java.io.File

/**
 * Autoactualización del APK con PackageInstaller.
 * Android 12+: con el permiso "instalar apps desconocidas" concedido una vez,
 * la app se actualiza a sí misma sin pedir confirmación.
 */
object SelfUpdate {
  @Volatile var lastError: String? = null

  fun canInstall(ctx: Context): Boolean =
    Build.VERSION.SDK_INT < 26 || ctx.packageManager.canRequestPackageInstalls()

  fun openPermission(ctx: Context) {
    val i = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${ctx.packageName}"))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    ctx.startActivity(i)
  }

  /** "Mostrar sobre otras apps": sin esto Android no deja reabrir la app desde segundo plano. */
  fun canReopen(ctx: Context): Boolean = Build.VERSION.SDK_INT < 29 || Settings.canDrawOverlays(ctx)

  /** Falta ese permiso y no ha dicho "Ahora no". */
  fun needsReopen(ctx: Context): Boolean = !canReopen(ctx) && !prefs(ctx).getBoolean("skipReopen", false)

  fun skipReopen(ctx: Context) { prefs(ctx).edit().putBoolean("skipReopen", true).apply() }

  fun openReopenPermission(ctx: Context) {
    val i = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${ctx.packageName}"))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    ctx.startActivity(i)
  }

  fun install(ctx: Context, apk: File) {
    val installer = ctx.packageManager.packageInstaller
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
      setAppPackageName(ctx.packageName)
      if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
    }
    prefs(ctx).edit().putLong("reopen", System.currentTimeMillis()).commit()
    val id = installer.createSession(params)
    installer.openSession(id).use { session ->
      apk.inputStream().use { input ->
        session.openWrite("ghost.apk", 0, apk.length()).use { out ->
          input.copyTo(out)
          session.fsync(out)
        }
      }
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
      val pi = PendingIntent.getBroadcast(ctx, id, Intent(ctx, InstallReceiver::class.java), flags)
      session.commit(pi.intentSender)
    }
  }

  fun prefs(ctx: Context) = ctx.getSharedPreferences("ghost_update", Context.MODE_PRIVATE)

  /** Reabre la app solo si la actualización la lanzó ella misma hace menos de 10 min. */
  fun reopenIfPending(ctx: Context) {
    val p = prefs(ctx)
    val t = p.getLong("reopen", 0)
    if (t == 0L || System.currentTimeMillis() - t > 600_000) return
    p.edit().remove("reopen").commit()
    // Android 10+ a veces no deja abrir una pantalla desde segundo plano: por eso también va una notificación.
    val ok = try { launch(ctx); true } catch (_: Exception) { false }
    if (!ok || !canReopen(ctx)) notifyUpdated(ctx)
  }

  private fun notifyUpdated(ctx: Context) {
    val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as android.app.NotificationManager
    if (Build.VERSION.SDK_INT >= 26) {
      nm.createNotificationChannel(android.app.NotificationChannel("updates", "Actualizaciones", android.app.NotificationManager.IMPORTANCE_HIGH))
    }
    val open = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: return
    val pi = PendingIntent.getActivity(ctx, 1, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    val b = (if (Build.VERSION.SDK_INT >= 26) android.app.Notification.Builder(ctx, "updates") else @Suppress("DEPRECATION") android.app.Notification.Builder(ctx))
      .setSmallIcon(ctx.applicationInfo.icon)
      .setContentTitle("Ghost se actualizó")
      .setContentText("Toca para abrir")
      .setContentIntent(pi)
      .setAutoCancel(true)
    if (Build.VERSION.SDK_INT >= 26) b.setTimeoutAfter(120_000)
    try { nm.notify(7, b.build()) } catch (_: SecurityException) {}
  }

  /** Quitar la notificación cuando la app ya está abierta. */
  fun clearNotice(ctx: Context) {
    (ctx.getSystemService(Context.NOTIFICATION_SERVICE) as android.app.NotificationManager).cancel(7)
  }

  fun launch(ctx: Context) {
    ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)?.let {
      it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      ctx.startActivity(it)
    }
  }
}

class InstallReceiver : BroadcastReceiver() {
  override fun onReceive(ctx: Context, intent: Intent) {
    when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
      // Android < 12 (o si el sistema lo exige): mostrar la confirmación.
      PackageInstaller.STATUS_PENDING_USER_ACTION -> {
        @Suppress("DEPRECATION")
        val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
        confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(confirm)
      }
      PackageInstaller.STATUS_SUCCESS -> {}
      else -> {
        SelfUpdate.prefs(ctx).edit().remove("reopen").apply()
        SelfUpdate.lastError = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "Falló la instalación"
      }
    }
  }
}

class UpdatedReceiver : BroadcastReceiver() {
  override fun onReceive(ctx: Context, intent: Intent) {
    if (intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
      try { SelfUpdate.reopenIfPending(ctx) } catch (_: Exception) {}
    }
  }
}
