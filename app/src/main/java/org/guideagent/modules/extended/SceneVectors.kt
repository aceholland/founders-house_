package org.guideagent.modules.extended

import java.nio.ByteBuffer
import java.nio.ByteOrder

internal object SceneVectors {
    const val MODEL = "use-89ad3c74175dd8ca-summary-v1"
    private const val MAX_DIMENSIONS = 4096

    fun encode(vector: FloatArray): ByteArray? {
        if (vector.size !in 1..MAX_DIMENSIONS || vector.any { !it.isFinite() }) return null
        val bytes = ByteBuffer.allocate(vector.size * Float.SIZE_BYTES).order(ByteOrder.LITTLE_ENDIAN)
        bytes.asFloatBuffer().put(vector)
        return bytes.array()
    }

    fun decode(data: ByteArray): FloatArray? {
        if (data.isEmpty() || data.size % Float.SIZE_BYTES != 0 || data.size > MAX_DIMENSIONS * Float.SIZE_BYTES) return null
        val result = FloatArray(data.size / Float.SIZE_BYTES)
        ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(result)
        return result.takeIf { values -> values.all { it.isFinite() } }
    }

}
