package su.tract611.app.call

import android.net.Uri
import android.telecom.Connection
import android.telecom.ConnectionRequest
import android.telecom.ConnectionService
import android.telecom.DisconnectCause
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager

/** Системный сервис звонков: звонок виден системному диалеру, аудио-режим отдаётся системе. */
class TractConnectionService : ConnectionService() {

    override fun onCreateOutgoingConnection(
        connectionManagerPhoneAccount: PhoneAccountHandle?,
        request: ConnectionRequest?
    ): Connection {
        val peer = pendingPeer.ifEmpty { request?.address?.schemeSpecificPart ?: "Звонок" }
        val connection = buildConnection(peer)
        connection.setDialing()
        CallSession.begin(this, peer, false)
        return connection
    }

    override fun onCreateIncomingConnection(
        connectionManagerPhoneAccount: PhoneAccountHandle?,
        request: ConnectionRequest?
    ): Connection {
        val peer = pendingPeer.ifEmpty { request?.address?.schemeSpecificPart ?: "Звонок" }
        val connection = buildConnection(peer)
        connection.setRinging()
        return connection
    }

    private fun buildConnection(peer: String): Connection {
        val connection = object : Connection() {
            override fun onDisconnect() {
                CallSession.end()
                setDisconnected(DisconnectCause(DisconnectCause.LOCAL))
                destroy()
            }

            override fun onReject() {
                CallSession.decline()
                setDisconnected(DisconnectCause(DisconnectCause.REJECTED))
                destroy()
            }

            override fun onAnswer() {
                CallSession.accept(this@TractConnectionService, peer)
                setActive()
            }

            override fun onAbort() {
                setDisconnected(DisconnectCause(DisconnectCause.CANCELED))
                destroy()
            }

            override fun onShowIncomingCallUi() {
                CallSession.requestStart(this@TractConnectionService, peer, true)
            }

            override fun onHold() = setOnHold()

            override fun onUnhold() = setActive()

            override fun onPlayDtmfTone(c: Char) {}

            override fun onStopDtmfTone() {}
        }
        connection.connectionProperties = Connection.PROPERTY_SELF_MANAGED
        connection.connectionCapabilities =
            Connection.CAPABILITY_SUPPORT_HOLD or Connection.CAPABILITY_MUTE
        connection.audioModeIsVoip = true
        connection.setAddress(Uri.fromParts("sip", peer, null), TelecomManager.PRESENTATION_ALLOWED)
        connection.setCallerDisplayName(peer, TelecomManager.PRESENTATION_ALLOWED)
        activeConnection = connection
        return connection
    }

    companion object {
        @Volatile var pendingPeer: String = ""
        @Volatile private var activeConnection: Connection? = null

        fun notifyEnded() {
            val connection = activeConnection ?: return
            try {
                connection.setDisconnected(DisconnectCause(DisconnectCause.REMOTE))
                connection.destroy()
            } catch (_: Exception) {
            }
            activeConnection = null
        }
    }
}
