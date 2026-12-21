package su.tract611.app.call

import android.content.ComponentName
import android.content.Context
import android.net.Uri
import android.os.Bundle
import android.telecom.PhoneAccount
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager

/** Регистрация Tract в системном диалере как self-managed приложения звонков. */
object TelecomIntegration {

    private var handle: PhoneAccountHandle? = null

    fun registerPhoneAccount(context: Context) {
        val telecom = context.getSystemService(TelecomManager::class.java) ?: return
        val accountHandle = PhoneAccountHandle(
            ComponentName(context, TractConnectionService::class.java), "tract"
        )
        try {
            val account = PhoneAccount.builder(accountHandle, "Tract")
                .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
                .setSupportedUriSchemes(listOf("sip"))
                .setShortDescription("Tract")
                .build()
            telecom.registerPhoneAccount(account)
            handle = accountHandle
        } catch (_: Exception) {
            handle = null
        }
    }

    fun placeOutgoingCall(context: Context, peer: String) {
        val telecom = context.getSystemService(TelecomManager::class.java) ?: return
        val accountHandle = handle ?: return
        try {
            TractConnectionService.pendingPeer = peer
            val extras = Bundle().apply {
                putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, accountHandle)
            }
            telecom.placeCall(Uri.fromParts("sip", peer, null), extras)
        } catch (_: Exception) {
        }
    }

    fun reportIncomingCall(context: Context, peer: String) {
        val telecom = context.getSystemService(TelecomManager::class.java) ?: return
        val accountHandle = handle ?: return
        try {
            TractConnectionService.pendingPeer = peer
            val extras = Bundle().apply {
                putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, accountHandle)
            }
            @Suppress("DEPRECATION")
            telecom.addNewIncomingCall(accountHandle, extras)
        } catch (_: Exception) {
        }
    }
}
