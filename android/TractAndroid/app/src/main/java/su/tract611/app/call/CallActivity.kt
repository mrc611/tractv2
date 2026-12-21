package su.tract611.app.call

import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.view.WindowManager
import androidx.appcompat.app.AppCompatActivity

/** Экран звонка: кнопки «микрофон», «динамик», «завершить». */
class CallActivity : AppCompatActivity() {

    private val handler = Handler(Looper.getMainLooper())
    private lateinit var timerText: TextView
    private lateinit var muteButton: Button
    private lateinit var speakerButton: Button
    private var startedAt = 0L
    private var peerName = ""
    private var isIncoming = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        peerName = intent.getStringExtra(EXTRA_PEER) ?: "Звонок"
        isIncoming = intent.getBooleanExtra(EXTRA_INCOMING, false)
        if (savedInstanceState != null) startedAt = savedInstanceState.getLong("startedAt")

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
            getSystemService(KeyguardManager::class.java)?.requestDismissKeyguard(this, null)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            )
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#0e1723"))
            setPadding(48, 140, 48, 96)
        }

        val nameView = TextView(this).apply {
            text = peerName
            setTextColor(Color.WHITE)
            textSize = 26f
            gravity = Gravity.CENTER
        }
        timerText = TextView(this).apply {
            text = if (isIncoming) "входящий звонок" else "соединение…"
            setTextColor(Color.parseColor("#93a4b8"))
            textSize = 16f
            gravity = Gravity.CENTER
            setPadding(0, 16, 0, 0)
        }
        root.addView(nameView)
        root.addView(timerText)
        root.addView(android.view.View(this), LinearLayout.LayoutParams(1, 0, 1f))

        val actions = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }
        muteButton = actionButton("Микрофон") {
            CallSession.setMuted(!CallSession.muted)
            refreshButtons()
        }
        speakerButton = actionButton("Динамик") {
            CallSession.setSpeaker(this, !CallSession.speaker)
            refreshButtons()
        }
        val hangup = actionButton("Завершить") {
            if (isIncoming && !CallSession.active) CallSession.decline() else CallSession.end()
            finish()
        }
        actions.addView(muteButton)
        actions.addView(speakerButton)
        actions.addView(hangup)
        root.addView(actions)
        setContentView(root)

        if (isIncoming && !CallSession.active) {
            timerText.text = "входящий звонок"
        } else {
            beginTimer()
        }
        refreshButtons()
    }

    private fun actionButton(label: String, onClick: () -> Unit): Button {
        val button = Button(this)
        button.text = label
        button.setTextColor(Color.WHITE)
        button.setBackgroundColor(Color.parseColor("#1d2a3a"))
        button.setOnClickListener { onClick() }
        val params = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        params.setMargins(8, 0, 8, 0)
        button.layoutParams = params
        return button
    }

    private fun refreshButtons() {
        muteButton.text = if (CallSession.muted) "Микрофон выкл." else "Микрофон"
        speakerButton.text = if (CallSession.speaker) "Динамик вкл." else "Динамик"
    }

    private fun beginTimer() {
        if (startedAt == 0L) {
            startedAt = System.currentTimeMillis()
            CallSession.begin(this, peerName, false)
        }
        handler.removeCallbacks(ticker)
        handler.post(ticker)
    }

    private val ticker = object : Runnable {
        override fun run() {
            val seconds = ((System.currentTimeMillis() - startedAt) / 1000).toInt()
            timerText.text = String.format("%02d:%02d", seconds / 60, seconds % 60)
            handler.postDelayed(this, 1000)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putLong("startedAt", startedAt)
    }

    override fun onDestroy() {
        handler.removeCallbacks(ticker)
        if (!isChangingConfigurations && CallSession.active) CallSession.end()
        super.onDestroy()
    }

    companion object {
        private const val EXTRA_PEER = "peer"
        private const val EXTRA_INCOMING = "incoming"

        fun intent(context: Context, peer: String, incoming: Boolean): Intent =
            Intent(context, CallActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                putExtra(EXTRA_PEER, peer)
                putExtra(EXTRA_INCOMING, incoming)
            }
    }
}
