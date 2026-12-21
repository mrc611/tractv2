package su.tract611.app.call

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import su.tract611.app.web.WebBridge

/**
 * Состояние звонка для экрана, сервиса и веб-клиента.
 * Голос обрабатывает WebRTC в WebView. Нативный слой управляет android-звонком:
 * аудио-режимом, фокусом, динамиком и системным диалером.
 */
object CallSession {

    @Volatile var active = false
        private set
    @Volatile var peer: String = ""
        private set
    @Volatile var incoming = false
        private set
    @Volatile var muted = false
        private set
    @Volatile var speaker = false
        private set

    private var focusRequest: AudioFocusRequest? = null
    private var audioManager: AudioManager? = null

    fun requestStart(context: Context, peerName: String, isIncoming: Boolean) {
        context.startActivity(CallActivity.intent(context, peerName, isIncoming))
    }

    fun begin(context: Context, peerName: String, isIncoming: Boolean) {
        val am = context.getSystemService(AudioManager::class.java)
        audioManager = am
        peer = peerName
        incoming = isIncoming
        active = true
        muted = false
        speaker = false
        if (am != null) {
            am.mode = AudioManager.MODE_IN_COMMUNICATION
            requestFocus(am)
            am.isSpeakerphoneOn = false
        }
        WebBridge.emitToWeb("call-visible", if (isIncoming) "incoming" else "outgoing")
    }

    private fun requestFocus(am: AudioManager) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val attributes = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build()
                val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(attributes)
                    .build()
                focusRequest = request
                am.requestAudioFocus(request)
            } else {
                @Suppress("DEPRECATION")
                am.requestAudioFocus(null, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            }
        } catch (_: Exception) {
        }
    }

    fun end() {
        val am = audioManager
        active = false
        if (am != null) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    focusRequest?.let { am.abandonAudioFocusRequest(it) }
                } else {
                    @Suppress("DEPRECATION")
                    am.abandonAudioFocus(null)
                }
                am.mode = AudioManager.MODE_NORMAL
                am.isSpeakerphoneOn = false
            } catch (_: Exception) {
            }
        }
        focusRequest = null
        audioManager = null
        TractConnectionService.notifyEnded()
    }

    fun setMuted(value: Boolean) {
        muted = value
        WebBridge.emitToWeb("call-mute", if (value) "1" else "0")
    }

    fun setSpeaker(context: Context, value: Boolean) {
        speaker = value
        val am = audioManager ?: context.getSystemService(AudioManager::class.java)
        try {
            am?.isSpeakerphoneOn = value
        } catch (_: Exception) {
        }
        WebBridge.emitToWeb("call-speaker", if (value) "1" else "0")
    }

    fun accept(context: Context, peerName: String) {
        begin(context, peerName, false)
        WebBridge.emitToWeb("call-accept", peerName)
    }

    fun decline() {
        WebBridge.emitToWeb("call-decline", peer)
        end()
    }
}
