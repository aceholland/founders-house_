package org.guideagent.modules.guide

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/** Range/range-rate Kalman filter for uniquely associated detections with direct metric depth. */
internal class ClosingObstacleTracker {
    private data class Track(val box: GuideDetection, val time: Long, val first: Long, val count: Int,
                             val range: Double, val rate: Double, val p00: Double, val p01: Double, val p11: Double)
    private var tracks = emptyList<Track>()
    fun reset() { tracks = emptyList() }

    fun update(objects: List<Pair<GuideDetection, Float>>, now: Long): List<Float?> {
        if (tracks.any { now <= it.time || now - it.time > 550 }) reset()
        val matches = objects.map { (box, z) ->
            tracks.filter { track ->
                val seconds = (now - track.time) / 1000.0
                track.box.label == box.label && overlap(track.box, box) >= 0.30f &&
                    abs(z - track.range - seconds * track.rate) <= 0.28 + 4.0 * seconds
            }
        }
        val counts = matches.flatten().groupingBy { it }.eachCount()
        tracks = objects.mapIndexed { index, (box, z) ->
            val old = matches[index].singleOrNull()?.takeIf { counts[it] == 1 }
            if (old == null) Track(box, now, now, 1, z.toDouble(), 0.0, 0.08, 0.0, 4.0)
            else {
                val dt = (now - old.time) / 1000.0
                val dt2 = dt*dt
                val process = 1.6
                val a = old.p00 + 2*dt*old.p01 + dt2*old.p11 + process*dt2*dt2/4
                val b = old.p01 + dt*old.p11 + process*dt2*dt/2
                val c = old.p11 + process*dt2
                val noise = 0.06 + 0.035*z
                val k0 = a / (a + noise*noise)
                val k1 = b / (a + noise*noise)
                val predicted = old.range + dt*old.rate
                val error = z - predicted
                Track(box, now, old.first, old.count + 1, predicted + k0*error, old.rate + k1*error,
                    (1-k0)*a, (1-k0)*b, max(0.0, c - k1*b))
            }
        }
        return tracks.map {
            val closing = -it.rate - 2*sqrt(it.p11)
            if (it.count >= 4 && now - it.first >= 350 && closing > 0.40 && it.range > 0)
                (it.range/closing).toFloat() else null
        }
    }

    private fun overlap(a: GuideDetection, b: GuideDetection): Float {
        val w = (min(a.right, b.right) - max(a.left, b.left)).coerceAtLeast(0f)
        val h = (min(a.bottom, b.bottom) - max(a.top, b.top)).coerceAtLeast(0f)
        return w*h / (a.area + b.area - w*h).coerceAtLeast(0.0001f)
    }
}
