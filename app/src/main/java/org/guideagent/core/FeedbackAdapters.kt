package org.guideagent.core

import android.content.Context
import android.os.VibrationEffect
import android.os.Vibrator

@Suppress("DEPRECATION")
class VibrationOutput(context: Context, private val profile: () -> Profile) : FeedbackOutput {
    private val vibrator = context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
    fun hasVibrator(): Boolean = vibrator.hasVibrator()
    fun pulse(milliseconds: Long) {
        if (vibrator.hasVibrator()) {
            vibrator.cancel()
            vibrator.vibrate(VibrationEffect.createOneShot(milliseconds.coerceIn(20L, 1000L),
                VibrationEffect.DEFAULT_AMPLITUDE))
        }
    }
    override fun show(event: FeedbackEvent, interrupt: Boolean) {
        vibrator.cancel()
        val timings = event.haptic.timings()
        if (profile().vibration && timings.isNotEmpty() && vibrator.hasVibrator()) {
            vibrator.vibrate(VibrationEffect.createWaveform(timings, -1))
        }
    }

    override fun clear() = vibrator.cancel()
}

class TextOutput : FeedbackOutput {
    var listener: ((FeedbackEvent?) -> Unit)? = null
        set(value) {
            field = value
            value?.invoke(current)
        }
    private var current: FeedbackEvent? = null

    override fun show(event: FeedbackEvent, interrupt: Boolean) {
        current = event
        listener?.invoke(event)
    }

    override fun clear() {
        current = null
        listener?.invoke(null)
    }
}

