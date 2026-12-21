package su.tract611.app.web

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import su.tract611.app.BuildConfig
import su.tract611.app.MainActivity
import su.tract611.app.R
import su.tract611.app.TractApp
import su.tract611.app.call.CallSession
import su.tract611.app.update.UpdateManager
import java.lang.ref.WeakReference

/**
 * Мост для веб-клиента. Из страницы доступен как window.TractNative.
 */
class WebBridge(context: Context, webView: WebView) {

    private val appContext = context.applicationContext

    init {
        current = WeakReference(webView)
    }

    @JavascriptInterface
    fun appVersion(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun platform(): String = "android"

    @JavascriptInterface
    fun checkForUpdates(): String {
        UpdateManager.checkAndPrompt(appContext, silent = false)
        return "started"
    }

    /** Показать уведомление о новом сообщении (веб-клиент не умеет Web Push в WebView). */
    @JavascriptInterface
    fun notifyMessage(title: String, body: String, chatId: String): Boolean {
        val open = Intent(appContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra("chatId", chatId)
        }
        val pending = PendingIntent.getActivity(
            appContext, chatId.hashCode(), open,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notification = NotificationCompat.Builder(appContext, TractApp.CH_MESSAGES)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(pending)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .build()
        return try {
            NotificationManagerCompat.from(appContext).notify(chatId.hashCode(), notification)
            true
        } catch (e: SecurityException) {
            false
        }
    }

    /** Звонок: incoming = true для входящего. */
    @JavascriptInterface
    fun startCall(peer: String, incoming: Boolean) {
        val intent = Intent(appContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK
        }
        CallSession.requestStart(appContext, peer, incoming)
        intent.putExtra("peer", peer)
    }

    @JavascriptInterface
    fun endCall() {
        CallSession.end()
    }

    @JavascriptInterface
    fun setMuted(muted: Boolean) {
        CallSession.setMuted(muted)
    }

    @JavascriptInterface
    fun setSpeaker(on: Boolean) {
        CallSession.setSpeaker(appContext, on)
    }

    @JavascriptInterface
    fun openUrl(url: String) {
        try {
            appContext.startActivity(
                Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        } catch (_: Exception) {
        }
    }

    @JavascriptInterface
    fun vibrate(millis: Int) {
        val vm = appContext.getSystemService(android.os.Vibrator::class.java) ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vm.vibrate(android.os.VibrationEffect.createOneShot(millis.toLong().coerceAtLeast(50L), 200))
        } else {
            @Suppress("DEPRECATION")
            vm.vibrate(millis.toLong())
        }
    }

    companion object {
        @Volatile
        private var current: WeakReference<WebView>? = null

        /** Отправить событие из нативного слоя в веб-клиент. */
        fun emitToWeb(event: String, value: String) {
            val webView = current?.get() ?: return
            val safeValue = value.replace("\\", "\\\\").replace("'", "\\'")
            webView.post {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('tract-native',{detail:{event:'$event',value:'$safeValue'}}));",
                    null
                )
            }
        }
    }
}
