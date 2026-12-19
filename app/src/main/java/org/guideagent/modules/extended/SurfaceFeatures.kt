/* Curbcut, copyright 2026 Ayaan Gupta, MIT. Kotlin port of its 50 Hz IMU features.
 * See assets/licenses/Curbcut-MIT.txt. Model input order must match the published ONNX graph.
 */
package org.guideagent.modules.extended

import kotlin.math.*

internal data class MotionAxes(val ax: Double, val ay: Double, val az: Double,
                               val gx: Double, val gy: Double, val gz: Double) {
    fun finite() = ax.isFinite() && ay.isFinite() && az.isFinite() && gx.isFinite() && gy.isFinite() && gz.isFinite()

    fun interpolate(b: MotionAxes, f: Double) = MotionAxes(ax + f * (b.ax - ax), ay + f * (b.ay - ay),
        az + f * (b.az - az), gx + f * (b.gx - gx), gy + f * (b.gy - gy), gz + f * (b.gz - gz))
}

internal object SurfaceFeatures {
    const val COUNT = 100
    private const val EPS = 1e-9
    private val cosines = DoubleArray(COUNT) { cos(2.0 * PI * it / COUNT) }
    private val sines = DoubleArray(COUNT) { sin(2.0 * PI * it / COUNT) }
    private val hann = DoubleArray(COUNT) { 0.5 - 0.5 * cosines[it] }
    private val hannEnergy = hann.sumOf { it * it }
    private val bands = listOf(1..5, 6..15, 16..29, 30..50)
    private val contextIndices = listOf(0, 2, 6, 18, 10, 11)

    fun base(samples: List<MotionAxes>): FloatArray {
        require(samples.size == COUNT && samples.all { it.finite() })
        val mx = samples.sumOf { it.ax } / COUNT
        val my = samples.sumOf { it.ay } / COUNT
        val mz = samples.sumOf { it.az } / COUNT
        val gravity = sqrt(mx*mx + my*my + mz*mz)
        val ux = mx / (gravity + EPS)
        val uy = my / (gravity + EPS)
        val uz = mz / (gravity + EPS)
        var horizontal = 0.0
        val v = DoubleArray(COUNT) { i ->
            val s = samples[i]
            val along = s.ax * ux + s.ay * uy + s.az * uz
            horizontal += (s.ax - along*ux).pow(2) + (s.ay - along*uy).pow(2) + (s.az - along*uz).pow(2)
            along - gravity
        }
        val squares = v.map { it * it }
        val energy = squares.sum()
        val rms = sqrt(energy / COUNT)
        val peak = v.maxOf { abs(it) }
        val jerk = (1 until COUNT).map { (v[it] - v[it-1]) * 50 }
        val power = DoubleArray(51)
        for (k in 1..50) {
            var real = 0.0
            var imaginary = 0.0
            for (i in v.indices) {
                val index = k * i % COUNT
                real += v[i] * hann[i] * cosines[index]
                imaginary -= v[i] * hann[i] * sines[index]
            }
            power[k] = (real * real + imaginary * imaginary) / hannEnergy
        }
        val band = bands.map { bins -> bins.sumOf { power[it] } }
        val gx = samples.sumOf { it.gx } / COUNT
        val gy = samples.sumOf { it.gy } / COUNT
        val gz = samples.sumOf { it.gz } / COUNT
        val rotation = samples.map { (it.gx-gx).pow(2) + (it.gy-gy).pow(2) + (it.gz-gz).pow(2) }
        val blocks = squares.chunked(10).map { sqrt(it.average()) }.sorted()
        val regularity = (15..40).maxOf { lag ->
            var cross = 0.0
            var a = 0.0
            var b = 0.0
            for (i in 0 until COUNT-lag) {
                cross += v[i] * v[i+lag]
                a += squares[i]
                b += squares[i+lag]
            }
            cross / (sqrt(a*b) + EPS)
        }
        return listOf(rms, v.max() - v.min(), peak, peak / (rms + EPS),
            squares.sumOf { it*it } / COUNT / ((energy/COUNT).pow(2) + EPS), sqrt(horizontal / COUNT),
            sqrt(jerk.sumOf { it*it } / jerk.size), jerk.maxOf { abs(it) },
            *band.map { log10(it + 1e-6) }.toTypedArray(), (band[2] + band[3]) / (band.sum() + EPS),
            (1..50).maxBy { power[it] } * 0.5, (1..50).sumOf { it * 0.5 * power[it] } / (power.sum() + EPS),
            sqrt(rotation.average()), sqrt(rotation.max()), (1 until COUNT).count { (v[it] >= 0) != (v[it-1] >= 0) }.toDouble()/COUNT,
            blocks.last() / (blocks[4] + 0.05), squares.sortedDescending().take(5).sum() / (energy + EPS),
            regularity).map { it.toFloat() }.toFloatArray()
    }

    fun assemble(base: FloatArray, history: List<FloatArray>, next: FloatArray?): FloatArray {
        fun hf(row: FloatArray) = log10(10.0.pow(row[10].toDouble()) + 10.0.pow(row[11].toDouble()))
        val recent = history.takeLast(20)
        fun median(f: (FloatArray) -> Double): Double {
            val ordered = recent.map(f).sorted()
            return (ordered[(ordered.size - 1) / 2] + ordered[ordered.size / 2]) / 2
        }
        val relative = if (recent.size < 3) floatArrayOf(1f, 1f, 0f) else floatArrayOf(
            (base[0]/(median { it[0].toDouble() } + 1e-6)).toFloat(),
            (base[6]/(median { it[6].toDouble() } + 1e-6)).toFloat(), (hf(base) - median(::hf)).toFloat())
        val previous = recent.lastOrNull() ?: base
        val following = next ?: base
        return base + relative + contextIndices.map { previous[it] }.toFloatArray() +
            contextIndices.map { following[it] }.toFloatArray()
    }
}

/** Real timestamps drive the 50 Hz grid. Missing or invalid samples break the classification context. */
internal class MotionWindows(private val onGap: () -> Unit,
                             private val onWindow: (midpointMs: Long, samples: List<MotionAxes>) -> Unit) {
    private var previous: MotionAxes? = null
    private var previousMs = 0L
    private var nextMs = 0L
    private val samples = ArrayList<MotionAxes>(SurfaceFeatures.COUNT)

    fun add(time: Long, value: MotionAxes) {
        if (previous != null && time <= previousMs) return
        if (!value.finite() || previous != null && time - previousMs > 100) {
            previous = null
            samples.clear()
            onGap()
        }
        if (!value.finite()) return
        val prior = previous
        if (prior == null) nextMs = time
        else while (nextMs <= time) {
            samples.add(prior.interpolate(value, (nextMs - previousMs).toDouble() / (time - previousMs)))
            if (samples.size == SurfaceFeatures.COUNT) {
                onWindow(nextMs - 990L, samples)
                samples.clear()
            }
            nextMs += 20L
        }
        previous = value
        previousMs = time
    }
}
