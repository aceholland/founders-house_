package org.guideagent.modules.extended

import android.content.Context
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.widget.ImageView
import org.guideagent.modules.sign.SignClip
import org.guideagent.modules.sign.SignLandmarkDetector
import org.guideagent.modules.sign.TimedSignFrame
import org.guideagent.modules.sign.makeSignClip
import org.guideagent.ui.ToolActivity

internal sealed interface SignCaptureResult {
    data class Captured(val clip: SignClip) : SignCaptureResult
    data class Failure(val message: String) : SignCaptureResult
}

/** One deliberate signing clip. The camera stays open only during preparation and capture. */
internal class SignClipCapture(
    private val host: ToolActivity,
    private val preview: ImageView,
    private val onStatus: (String) -> Unit,
    private val onBusy: (Boolean) -> Unit
) {
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var active: Attempt? = null
    private var timeout: Runnable? = null
    val running: Boolean get() = active != null

    fun start(complete: (SignCaptureResult) -> Unit) {
        cancel()
        val attempt = Attempt(host.applicationContext)
        active = attempt
        onBusy(true)
        timeout = Runnable {
            finish(attempt, SignCaptureResult.Failure("Sign capture timed out. Check camera access and try again."), complete)
        }.also { main.postDelayed(it, 20_000L) }
        try {
            host.startCamera(front = true, maxSide = 640, intervalMs = 90, preview = preview,
                onFailure = { finish(attempt, SignCaptureResult.Failure(it), complete) }) { bitmap, now ->
                if (active !== attempt) return@startCamera
                val result = attempt.process(bitmap, now) { message ->
                    main.post {
                        if (active === attempt) {
                            host.status(message)
                            onStatus(message)
                        }
                    }
                }
                if (result != null) main.post { finish(attempt, result, complete) }
            }
        } catch (_: RuntimeException) {
            finish(attempt, SignCaptureResult.Failure("Sign capture could not start."), complete)
        }
    }

    fun cancel() {
        val attempt = active ?: return
        active = null
        timeout?.let(main::removeCallbacks)
        timeout = null
        attempt.cancel()
        host.stopCamera()
        onBusy(false)
    }

    private fun finish(attempt: Attempt, result: SignCaptureResult, complete: (SignCaptureResult) -> Unit) {
        if (active !== attempt) return
        cancel()
        complete(result)
    }

    private class Attempt(private val context: Context) {
        @Volatile private var cancelled = false
        @Volatile private var released = false
        private var detector: SignLandmarkDetector? = null
        private val frames = mutableListOf<TimedSignFrame>()
        private var prepareUntil = 0L
        private var recordingAt = 0L

        fun process(bitmap: Bitmap, now: Long, status: (String) -> Unit): SignCaptureResult? = synchronized(this) {
            if (cancelled || released) return@synchronized null
            try {
                val model = detector ?: run {
                    status("Loading hand and pose models…")
                    SignLandmarkDetector(context).also { detector = it }
                }
                val frame = model.detect(bitmap, now)
                if (prepareUntil == 0L) {
                    prepareUntil = SystemClock.uptimeMillis() + 2_000
                    status("Get ready. Keep your head, shoulders and signing hands in view.")
                    return@synchronized null
                }
                if (now < prepareUntil) return@synchronized null
                if (recordingAt == 0L) {
                    recordingAt = now
                    status("Sign now. Recording landmarks for about four seconds.")
                }
                frames += TimedSignFrame(now, frame)
                if (now - recordingAt < 3_600) return@synchronized null
                val clip = makeSignClip(frames)
                release()
                if (clip != null) SignCaptureResult.Captured(clip)
                else SignCaptureResult.Failure("Too few clear hand and body landmarks. Keep one signer in view and try again.")
            } catch (_: RuntimeException) {
                release()
                SignCaptureResult.Failure("The on-device sign models could not process this capture.")
            } finally {
                if (cancelled) release()
            }
        }

        fun cancel() {
            cancelled = true
            if (!released) Thread({
                synchronized(this) { release() }
            }, "GuideSignRelease").start()
        }

        private fun release() {
            if (released) return
            released = true
            detector?.close()
            detector = null
            frames.clear()
        }
    }
}
