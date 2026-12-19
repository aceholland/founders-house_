package org.guideagent.modules.guide

import android.content.Context
import android.graphics.Bitmap
import android.os.SystemClock
import android.util.Log
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean

/** At most one transient depth frame in flight. Slow model work never blocks the camera loop. */
internal class GuidelineDepthWorker(private val context: Context) : AutoCloseable {
    private val executor = Executors.newSingleThreadExecutor { work -> Thread(work, "GuideAgentDepth") }
    private val closed = AtomicBoolean(false)
    private val busy = AtomicBoolean(false)
    @Volatile private var model: GuidelineDepthModel? = null
    @Volatile private var unavailable = false
    @Volatile private var nextDepthAt = 0L
    @Volatile var status = "object detector · depth model warming up"
        private set

    fun start(bitmap: Bitmap, started: Long): Future<InverseDepthMap?>? {
        if (closed.get() || unavailable || started < nextDepthAt || !busy.compareAndSet(false, true)) return null
        val copy = bitmap.copy(Bitmap.Config.ARGB_8888, false)
        if (copy == null) {
            busy.set(false)
            return null
        }
        return try {
            executor.submit<InverseDepthMap?> {
                try {
                    if (closed.get()) return@submit null
                    val active = model ?: GuidelineDepthModel(context).also { model = it }
                    if (closed.get()) return@submit null
                    val estimate = active.estimate(copy)
                    if (status != "relative depth model active") {
                        status = if (estimate == null) "object detector · depth prediction unresolved"
                        else "object detector · relative depth available when timely"
                    }
                    estimate
                } catch (failure: Throwable) {
                    if (failure !is Exception && failure !is LinkageError) throw failure
                    if (!closed.get()) {
                        Log.w("GuideDepth", "Relative depth inference unavailable.", failure)
                        unavailable = true
                        status = "object detector · depth model unavailable"
                    }
                    null
                } finally {
                    copy.recycle()
                    nextDepthAt = SystemClock.elapsedRealtime() + 500L
                    busy.set(false)
                }
            }
        } catch (_: RejectedExecutionException) {
            copy.recycle()
            busy.set(false)
            null
        }
    }

    /** Wait briefly for only this frame's prediction. Never apply a result from a different frame. */
    fun currentEstimate(task: Future<InverseDepthMap?>?, started: Long): InverseDepthMap? {
        if (task == null || closed.get()) return null
        val remaining = (275L - (SystemClock.elapsedRealtime() - started)).coerceIn(0L, 120L)
        val estimate = try {
            if (task.isDone) task.get() else if (remaining > 0) task.get(remaining, TimeUnit.MILLISECONDS) else null
        } catch (_: TimeoutException) { null }
        catch (_: Exception) { null }
        if (estimate == null || SystemClock.elapsedRealtime() - started > 500L) return null
        status = "relative depth model active"
        return estimate
    }

    override fun close() {
        if (!closed.compareAndSet(false, true)) return
        model?.cancel()
        executor.execute { model?.close(); model = null }
        executor.shutdown()
    }
}
