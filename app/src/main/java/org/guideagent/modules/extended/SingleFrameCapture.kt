package org.guideagent.modules.extended

import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import org.guideagent.ui.ToolActivity
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean

/** Runs an explicit, cancellable snapshot on the camera worker and releases the camera on completion. */
internal class SingleFrameCapture<T>(
    private val host: ToolActivity,
    private val onBusy: (Boolean) -> Unit,
    private val onResult: (Result<T>) -> Unit,
    private val analyze: (Bitmap) -> T,
    private val discard: (T) -> Unit = {}
) {
    private val main = Handler(Looper.getMainLooper())
    private var active: AtomicBoolean? = null
    private var timeout: Runnable? = null

    val running: Boolean get() = active != null

    init { host.addCleanup(::cancel) }

    fun start(front: Boolean, maxSide: Int = 640) {
        cancel()
        val attempt = AtomicBoolean(true)
        active = attempt
        onBusy(true)
        val deadline = Runnable { complete(attempt, Result.failure(TimeoutException())) }
        timeout = deadline
        main.postDelayed(deadline, 20_000L)
        try {
            var nextFrameAt = Long.MAX_VALUE
            host.startCamera(front = front, maxSide = maxSide, onFailure = { error ->
                complete(attempt, Result.failure(IllegalStateException(error)))
            }, onFrame = { bitmap, now ->
                // Allow initial camera exposure a few frames to settle.
                if (nextFrameAt == Long.MAX_VALUE) nextFrameAt = now + 350L
                if (now >= nextFrameAt && attempt.compareAndSet(true, false)) {
                    val result = try {
                        Result.success(analyze(bitmap))
                    } catch (error: Exception) {
                        Result.failure(error)
                    }
                    host.runOnUiThread { complete(attempt, result) }
                }
            })
        } catch (error: Exception) {
            complete(attempt, Result.failure(error))
        }
    }

    fun cancel() {
        val attempt = active ?: return
        attempt.set(false)
        active = null
        timeout?.let(main::removeCallbacks)
        timeout = null
        host.stopCamera()
        onBusy(false)
    }

    private fun complete(attempt: AtomicBoolean, result: Result<T>) {
        if (active !== attempt) {
            result.getOrNull()?.let(discard)
            return
        }
        cancel()
        onResult(result)
    }
}
