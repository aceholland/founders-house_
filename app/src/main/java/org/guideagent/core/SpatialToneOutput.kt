package org.guideagent.core

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.Handler
import android.os.Looper
import kotlin.math.PI
import kotlin.math.sin
import kotlin.math.abs
import kotlin.math.roundToInt

/** A brief, optional stereo cue. It never replaces the spoken or tactile danger alert. */
internal class SpatialToneOutput(private val profile: () -> Profile) : FeedbackOutput {
    private val main = Handler(Looper.getMainLooper())
    private var track: AudioTrack? = null
    private var release: Runnable? = null

    override fun show(event: FeedbackEvent, interrupt: Boolean) {
        clear()
        if (!profile().spatialTones || event.priority == Priority.DANGER) return
        val pan = event.spatialPan?.takeIf(Float::isFinite)?.coerceIn(-1f, 1f) ?: return
        runCatching {
            val rate = 16_000
            val frames = rate * 140 / 1000
            val theta = abs(pan) * PI / 2
            val delay = ((0.0875 / 343.0) * (theta + sin(theta)) * rate).roundToInt()
            val pcm = ShortArray((frames + delay) * 2)
            val left = if (pan > 0f) 1f - pan * 0.75f else 1f
            val right = if (pan < 0f) 1f + pan * 0.75f else 1f
            val frequency = if (event.priority == Priority.WARNING) 620.0 else 440.0
            for (index in 0 until frames) {
                val fade = minOf(1f, index / (rate * 0.012f), (frames - index - 1) / (rate * 0.020f))
                val sample = sin(2 * PI * frequency * index / rate) * Short.MAX_VALUE * 0.11 * fade
                pcm[(index + if (pan > 0) delay else 0) * 2] = (sample * left).toInt().toShort()
                pcm[(index + if (pan < 0) delay else 0) * 2 + 1] = (sample * right).toInt().toShort()
            }
            val player = AudioTrack.Builder()
                .setAudioAttributes(AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                .setAudioFormat(AudioFormat.Builder().setSampleRate(rate)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build())
                .setTransferMode(AudioTrack.MODE_STATIC)
                .setBufferSizeInBytes(pcm.size * 2)
                .build()
            track = player
            check(player.write(pcm, 0, pcm.size) == pcm.size)
            player.play()
            val finish = Runnable { if (track === player) clear() }
            release = finish
            main.postDelayed(finish, 350)
        }.onFailure { clear() }
    }

    override fun clear() {
        release?.let(main::removeCallbacks)
        release = null
        track?.let { player ->
            runCatching { player.stop() }
            player.release()
        }
        track = null
    }
}
