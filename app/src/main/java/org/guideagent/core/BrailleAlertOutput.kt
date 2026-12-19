package org.guideagent.core

import org.guideagent.modules.extended.BrailleReader
import org.guideagent.modules.extended.BrailleTranslation

internal data class BrailleAlert(
    val event: FeedbackEvent,
    val language: String,
    val message: String,
    val translation: BrailleTranslation
)

/** Retains the current and most recent sensor alert in memory for deliberate tactile reading. */
internal class BrailleAlertOutput(private val profile: () -> Profile) : FeedbackOutput {
    private data class State(val current: BrailleAlert?, val last: BrailleAlert?)

    // FeedbackEngine dispatches on the main thread. Publish one complete snapshot for other readers.
    @Volatile private var state = State(null, null)

    /** Live notification of available content when enabled. This output never drives vibration. */
    var listener: ((BrailleAlert?) -> Unit)? = null
        set(value) {
            field = value
            value?.invoke(if (profile().brailleAlerts) state.current else null)
        }

    override fun show(event: FeedbackEvent, interrupt: Boolean) {
        val preferences = profile()
        val alert = translate(event, preferences.language)
        state = State(alert, alert)
        notifyListener(preferences)
    }

    override fun clear() {
        state = state.copy(current = null)
        notifyListener(profile())
    }

    fun currentAlert(): BrailleAlert? = state.current

    fun mostRecentAlert(): BrailleAlert? = state.last

    fun refreshProfile() {
        val preferences = profile()
        val old = state
        val current = old.current?.event?.let { translate(it, preferences.language) }
        val last = if (old.current?.event == old.last?.event) current
        else old.last?.event?.let { translate(it, preferences.language) }
        state = State(current, last)
        notifyListener(preferences)
    }

    private fun notifyListener(preferences: Profile) {
        listener?.invoke(if (preferences.brailleAlerts) state.current else null)
    }

    private fun translate(event: FeedbackEvent, selectedLanguage: String): BrailleAlert {
        val message = localizeAlert(event, selectedLanguage)
        val language = if (BrailleReader.hasDevanagari(message)) "hi-IN" else "en-IN"
        return BrailleAlert(event, language, message, BrailleReader.translate(message, language))
    }
}
