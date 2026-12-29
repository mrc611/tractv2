package su.tract611.app.update

import android.app.Activity
import java.lang.ref.WeakReference
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.FileProvider
import org.json.JSONObject
import su.tract611.app.BuildConfig
import su.tract611.app.R
import su.tract611.app.TractApp
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Обновления внутри приложения: скачиваем APK с нашего сервера и ставим его сами.
 * Манифест: JSON {versionCode, versionName, url, sha256, notes}.
 */
object UpdateManager {

    private val executor = Executors.newSingleThreadExecutor()
    private val running = AtomicBoolean(false)
    private var lastCheckAt = 0L
    private var lastPromptedCode = 0
    private var foreground = WeakReference<Activity>(null)

    const val CHECK_INTERVAL_MS = 6L * 60L * 60L * 1000L

    data class Release(
        val versionCode: Int,
        val versionName: String,
        val url: String,
        val sha256: String?,
        val notes: String?
    )

    fun onPageLoaded() {
        val ctx = foreground.get() ?: return
        if (System.currentTimeMillis() - lastCheckAt < CHECK_INTERVAL_MS) return
        checkAndPrompt(ctx, silent = true)
    }

    fun checkAndPrompt(context: Context, silent: Boolean) {
        if (context is Activity) foreground = WeakReference(context)
        val ctx = foreground.get() ?: return
        if (silent && System.currentTimeMillis() - lastCheckAt < CHECK_INTERVAL_MS) return
        if (!running.compareAndSet(false, true)) return
        lastCheckAt = System.currentTimeMillis()

        runAsync {
            val release = try {
                fetchRelease()
            } catch (e: Exception) {
                null
            } finally {
                running.set(false)
            }
            if (release == null) {
                if (!silent) toast(ctx, "Не удалось проверить обновления")
                return@runAsync
            }
            if (release.versionCode <= BuildConfig.VERSION_CODE) {
                if (!silent) toast(ctx, "У вас последняя версия " + BuildConfig.VERSION_NAME)
                return@runAsync
            }
            if (silent && release.versionCode <= lastPromptedCode) return@runAsync
            android.os.Handler(ctx.mainLooper).post {
                val owner = foreground.get() ?: return@post
                if (owner.isDestroyed || owner.isFinishing || !owner.hasWindowFocus()) {
                    lastCheckAt = 0L
                    return@post
                }
                lastPromptedCode = release.versionCode
                showDialog(owner, release)
            }
        }
    }

    private fun showDialog(context: Context, release: Release) {
        AlertDialog.Builder(context)
            .setTitle("Обновление Tract " + release.versionName)
            .setMessage(release.notes ?: "Доступна новая версия приложения.")
            .setPositiveButton("Обновить") { _, _ -> downloadAndInstall(context, release) }
            .setNegativeButton("Позже", null)
            .show()
    }

    private fun downloadAndInstall(context: Context, release: Release) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !context.packageManager.canRequestPackageInstalls()
        ) {
            lastPromptedCode = 0
            lastCheckAt = 0L
            toast(context, "Разрешите установку из этого источника и нажмите «Обновить» снова")
            try {
                context.startActivity(
                    Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + context.packageName)
                    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            } catch (_: Exception) {
            }
            return
        }

        toast(context, "Скачиваю обновление…")
        runAsync {
            try {
                val apk = download(context, release)
                if (!verify(apk, release.sha256)) {
                    toast(context, "Файл обновления повреждён")
                    return@runAsync
                }
                install(context, apk)
            } catch (e: Exception) {
                toast(context, "Ошибка загрузки обновления")
            }
        }
    }

    private fun runAsync(block: () -> Unit) {
        executor.execute(block)
    }

    private fun fetchRelease(): Release? {
        val urls = listOf(BuildConfig.UPDATE_URL, BuildConfig.UPDATE_URL_FALLBACK)
        for (url in urls) {
            val body = httpGet(url) ?: continue
            val json = try {
                JSONObject(body)
            } catch (e: Exception) {
                continue
            }
            val code = json.optInt("versionCode", 0)
            val apkUrl = json.optString("url", "")
            if (code <= 0 || !apkUrl.startsWith(BuildConfig.BASE_URL + "/android/")) continue
            if (!Regex("[a-fA-F0-9]{64}").matches(json.optString("sha256"))) continue
            return Release(
                versionCode = code,
                versionName = json.optString("versionName").ifEmpty { code.toString() },
                url = apkUrl,
                sha256 = json.optString("sha256").ifEmpty { null },
                notes = json.optString("notes").ifEmpty { null }
            )
        }
        return null
    }

    private fun httpGet(url: String): String? {
        var connection: HttpURLConnection? = null
        return try {
            connection = URL(url).openConnection() as HttpURLConnection
            connection.connectTimeout = 15000
            connection.readTimeout = 15000
            connection.instanceFollowRedirects = true
            connection.setRequestProperty("Accept", "application/json")
            if (connection.responseCode != 200) return null
            connection.inputStream.bufferedReader().use { it.readText() }
        } catch (e: Exception) {
            null
        } finally {
            connection?.disconnect()
        }
    }

    private fun download(context: Context, release: Release): File {
        val dir = File(context.cacheDir, "updates").apply { mkdirs() }
        val target = File(dir, "tract-${release.versionCode}.apk")
        if (target.exists() && verify(target, release.sha256)) return target

        val temp = File(dir, "tract-${release.versionCode}.part")
        val connection = URL(release.url).openConnection() as HttpURLConnection
        connection.connectTimeout = 20000
        connection.readTimeout = 60000
        connection.instanceFollowRedirects = true
        require(connection.responseCode == 200 && connection.url.protocol == "https" &&
            connection.url.host == URL(BuildConfig.BASE_URL).host)
        val total = connection.contentLengthLong
        val notificationId = 611001
        val builder = NotificationCompat.Builder(context, TractApp.CH_UPDATES)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("Обновление Tract")
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .setProgress(100, 0, total <= 0)

        connection.inputStream.use { input ->
            temp.outputStream().use { output ->
                val buffer = ByteArray(64 * 1024)
                var done = 0L
                var lastNotify = 0L
                while (true) {
                    val read = input.read(buffer)
                    if (read <= 0) break
                    output.write(buffer, 0, read)
                    done += read
                    if (System.currentTimeMillis() - lastNotify > 400) {
                        lastNotify = System.currentTimeMillis()
                        val percent = if (total > 0) (done * 100 / total).toInt() else 0
                        builder.setProgress(100, percent, total <= 0)
                        try {
                            NotificationManagerCompat.from(context).notify(notificationId, builder.build())
                        } catch (_: SecurityException) {
                        }
                    }
                }
            }
        }
        connection.disconnect()
        if (target.exists()) target.delete()
        temp.renameTo(target)
        try {
            NotificationManagerCompat.from(context).cancel(notificationId)
        } catch (_: Exception) {
        }
        return target
    }

    private fun verify(file: File, expected: String?): Boolean {
        if (expected.isNullOrBlank()) return false
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(buffer)
                if (read <= 0) break
                digest.update(buffer, 0, read)
            }
        }
        val actual = digest.digest().joinToString("") { "%02x".format(it) }
        return actual.equals(expected.trim(), ignoreCase = true)
    }

    private fun install(context: Context, apk: File) {
        val uri = FileProvider.getUriForFile(context, context.packageName + ".files", apk)
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(intent)
    }

    private fun toast(context: Context, text: String) {
        android.os.Handler(context.mainLooper).post {
            Toast.makeText(context, text, Toast.LENGTH_SHORT).show()
        }
    }
}
