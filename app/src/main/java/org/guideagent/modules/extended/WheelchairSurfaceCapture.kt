package org.guideagent.modules.extended

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import java.nio.FloatBuffer
import kotlin.math.abs

internal data class SurfaceSuggestion(val kind: RouteReportKind, val centreMs: Long)

internal fun surfaceSuggestion(probabilities: FloatArray, verticalRms: Float, time: Long): SurfaceSuggestion? {
    if (probabilities.size != 3 || probabilities.any { !it.isFinite() || it !in 0f..1f } ||
        abs(probabilities.sum() - 1f) > 0.02f || !verticalRms.isFinite() || verticalRms < 0.10f) return null
    val ranked = probabilities.indices.sortedByDescending { probabilities[it] }
    val top = ranked.first()
    if (top == 0 || probabilities[top] < 0.70f || probabilities[top] - probabilities[ranked[1]] < 0.18f) return null
    return SurfaceSuggestion(if (top == 1) RouteReportKind.ROUGH_SURFACE else RouteReportKind.BUMP, time)
}

/** One explicit foreground observation. No sensor samples are retained after a two-second window. */
internal class WheelchairSurfaceCapture(private val context: Context, private val result: (SurfaceSuggestion?, String) -> Unit) {
    private val sensors = context.getSystemService(SensorManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private var active: Session? = null
    val running get() = active != null

    fun start() {
        stop()
        val acc = sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        val gyro = sensors.getDefaultSensor(Sensor.TYPE_GYROSCOPE)
        if (acc == null || gyro == null) {
            result(null, "This observation needs both an accelerometer and a gyroscope. You can enter a report manually.")
            return
        }
        val session = Session()
        active = session
        session.worker.post {
            if (session.closed) return@post
            try {
                val env = OrtEnvironment.getEnvironment()
                val bytes = context.assets.open("curbcut_roughness.onnx").use { it.readBytes() }
                session.model = OrtSession.SessionOptions().use { options ->
                    options.setIntraOpNumThreads(1)
                    env.createSession(bytes, options)
                }
                if (!sensors.registerListener(session, gyro, 20_000, session.worker) ||
                    !sensors.registerListener(session, acc, 20_000, session.worker)) {
                    session.finish(null, "Motion sensors could not be started.")
                }
            } catch (_: Exception) {
                session.finish(null, "The offline surface model could not be opened.")
            }
        }
        main.postDelayed(session.timeout, 15_000)
    }

    fun stop() {
        val session = active ?: return
        active = null
        session.closed = true
        main.removeCallbacks(session.timeout)
        session.worker.post {
            sensors.unregisterListener(session)
            session.model?.close()
            session.thread.quitSafely()
        }
    }

    private inner class Session : SensorEventListener {
        val thread = HandlerThread("GuideAgent-surface").apply { start() }
        val worker = Handler(thread.looper)
        @Volatile var closed = false
        var model: OrtSession? = null
        val timeout = Runnable { if (active === this) finish(null,
            "Observation complete. No distinct rough patch or bump was identified. You can report what you observed.") }
        private var gyroTime = Long.MIN_VALUE
        private val rotation = FloatArray(3)
        private val history = mutableListOf<FloatArray>()
        private var pending: Pair<Long, FloatArray>? = null
        private val windows = MotionWindows({ history.clear(); pending = null }, ::classify)

        override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit

        override fun onSensorChanged(event: SensorEvent) {
            if (closed) return
            val time = event.timestamp / 1_000_000L
            val axes = event.values
            if (event.sensor.type == Sensor.TYPE_GYROSCOPE) {
                gyroTime = time
                axes.copyInto(rotation, endIndex = 3)
            } else if (gyroTime != Long.MIN_VALUE && abs(time - gyroTime) <= 40L) {
                try {
                    windows.add(time, MotionAxes(axes[0].toDouble(), axes[1].toDouble(), axes[2].toDouble(),
                        rotation[0].toDouble(), rotation[1].toDouble(), rotation[2].toDouble()))
                } catch (_: Exception) {
                    finish(null, "Surface observation stopped because the motion model was unavailable.")
                }
            }
        }

        private fun classify(midpoint: Long, samples: List<MotionAxes>) {
            val current = SurfaceFeatures.base(samples)
            val previous = pending
            pending = midpoint to current
            if (previous == null) return
            val features = SurfaceFeatures.assemble(previous.second, history, current)
            val env = OrtEnvironment.getEnvironment()
            val session = model ?: return
            val probabilities = OnnxTensor.createTensor(env, FloatBuffer.wrap(features), longArrayOf(1, 36)).use { tensor ->
                session.run(mapOf("X" to tensor), setOf("probabilities")).use { output ->
                    ((output[0].value as Array<*>)[0] as FloatArray)
                }
            }
            history += previous.second
            if (history.size > 20) history.removeAt(0)
            val candidate = surfaceSuggestion(probabilities, previous.second[0], previous.first) ?: return
            finish(candidate, "The chair motion suggests a possible ${if (candidate.kind == RouteReportKind.BUMP) "bump" else "rough surface"}.")
        }

        fun finish(candidate: SurfaceSuggestion?, message: String) {
            main.post {
                if (active !== this) return@post
                stop()
                result(candidate, message)
            }
        }
    }
}
