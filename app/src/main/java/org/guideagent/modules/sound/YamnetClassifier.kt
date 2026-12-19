package org.guideagent.modules.sound

import android.content.Context
import org.tensorflow.lite.Interpreter
import java.io.FileInputStream
import java.nio.channels.FileChannel

/** The published audio graph accepts one window of mono 16 kHz floats and emits 521 AudioSet scores. */
internal class YamnetClassifier(context: Context) : AutoCloseable {
    private val labels = context.assets.open("yamnet_label_list.txt").bufferedReader().use { it.readLines() }
        .also { require(it.size == 521) }
    private val model = context.assets.openFd("yamnet.tflite").use { asset ->
        FileInputStream(asset.fileDescriptor).channel.use { channel ->
            val mapped = channel.map(FileChannel.MapMode.READ_ONLY, asset.startOffset, asset.declaredLength)
            Interpreter(mapped, Interpreter.Options().setNumThreads(2))
        }
    }
    private val output = arrayOf(FloatArray(labels.size))

    fun scores(samples: FloatArray): Map<String, Float> {
        require(samples.size == SAMPLES)
        model.run(samples, output)
        return buildMap(labels.size) {
            for (i in labels.indices) put(labels[i], maxOf(get(labels[i]) ?: 0f, output[0][i]))
        }
    }

    override fun close() = model.close()

    companion object { const val SAMPLES = 15_600 }
}
