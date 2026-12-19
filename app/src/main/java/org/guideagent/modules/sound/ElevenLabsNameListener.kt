package org.guideagent.modules.sound

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import org.guideagent.core.AgentRuntime
import org.guideagent.core.FeedbackEvent
import org.guideagent.core.Haptic
import org.guideagent.core.Priority
import org.guideagent.voice.ElevenLabsVoiceInput

/** Foreground, opt-in Scribe listening. Only a matching name or phrase becomes a local alert. */
internal class ElevenLabsNameListener(
    context: Context,
    private val runtime: AgentRuntime,
    private val status: (String) -> Unit,
    private val heard: () -> Unit,
    private val ended: (String) -> Unit
) {
    private val input = ElevenLabsVoiceInput(context, runtime.voiceApi)
    private val main = Handler(Looper.getMainLooper())
    private var notifications: NameNotifications? = null
    private var generation = 0
    private var deadline: Runnable? = null
    private var restart: Runnable? = null

    fun start(phrase: NamePhrase, language: String) {
        stop()
        notifications = NameNotifications(phrase)
        val token = generation
        deadline = Runnable {
            if (token == generation) finishListening("Name listening ended after five minutes.")
        }.also { main.postDelayed(it, 5 * 60 * 1000L) }
        listen(token, language)
    }

    private fun listen(token: Int, language: String) {
        if (token != generation) return
        input.start(language,
            status = { status(it) },
            partial = { /* Only finalized words can trigger a name alert. */ },
            committed = { transcript ->
                if (token == generation && notifications?.shouldNotify(
                        transcript, null, SystemClock.elapsedRealtime()) == true) {
                    // Pause capture while the spoken/haptic notification is delivered.
                    input.cancel()
                    runtime.feedback.replace(SOURCE, listOf(FeedbackEvent("name-heard", Priority.INFO,
                        "Your name or phrase was heard.", 0.20f, Haptic.TOUCH_ATTENTION)))
                    heard()
                    status("Name or phrase heard. Listening will resume.")
                    restart = Runnable {
                        if (token == generation) {
                            runtime.feedback.clear(SOURCE)
                            listen(token, language)
                        }
                    }.also { main.postDelayed(it, 4_000L) }
                }
            },
            failure = { if (token == generation) finishListening(it) })
    }

    private fun finishListening(message: String) {
        stop()
        ended(message)
    }

    fun stop() {
        generation++
        notifications = null
        deadline?.let { main.removeCallbacks(it) }
        restart?.let { main.removeCallbacks(it) }
        deadline = null
        restart = null
        input.cancel()
        runtime.feedback.clear(SOURCE)
    }

    companion object {
        private const val SOURCE = "name-notification"
    }
}
