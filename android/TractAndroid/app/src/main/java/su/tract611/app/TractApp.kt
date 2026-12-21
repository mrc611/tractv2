package su.tract611.app

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import su.tract611.app.call.TelecomIntegration

class TractApp : Application() {

    override fun onCreate() {
        super.onCreate()
        instance = this
        createChannels()
        TelecomIntegration.registerPhoneAccount(this)
    }

    private fun createChannels() {
        val nm = getSystemService(NotificationManager::class.java) ?: return
        nm.createNotificationChannel(
            NotificationChannel(CH_MESSAGES, "Сообщения", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Новые сообщения Tract"
            }
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_CALLS, "Звонки", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Входящие и активные звонки"
                enableVibration(true)
                setSound(null, null)
            }
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_UPDATES, "Обновления", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Загрузка и установка обновлений приложения"
            }
        )
    }

    companion object {
        lateinit var instance: TractApp
            private set

        const val CH_MESSAGES = "messages"
        const val CH_CALLS = "calls"
        const val CH_UPDATES = "updates"
    }
}
