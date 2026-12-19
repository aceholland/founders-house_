package org.guideagent.assistant

import android.app.Service
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.IBinder
import android.os.Looper
import com.google.mediapipe.tasks.text.textembedder.TextEmbedder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.sqrt

/** MediaPipe's text and vision JNI libraries register different graphs on the same Java native methods. */
class TextModelService : Service() {
    private val lock = Any()
    private var model: TextEmbedder? = null
    private val binder = object : ITextModel.Stub() {
        override fun encode(text: String): FloatArray = synchronized(lock) {
            require(text.length in 1..512)
            val encoder = model ?: TextEmbedder.createFromFile(applicationContext, "universal_sentence_encoder.tflite")
                .also { model = it }
            encoder.embed(text).embeddingResult().embeddings().first().floatEmbedding()
        }
    }

    override fun onBind(intent: Intent): IBinder = binder
    override fun onDestroy() {
        synchronized(lock) {
            model?.close()
            model = null
        }
        super.onDestroy()
    }
}

/** Same-app, on-device IPC. Call from a worker and release the binding at the end of inference. */
internal class LocalTextModel private constructor(private val context: Context) : AutoCloseable {
    private val connected = CountDownLatch(1)
    @Volatile private var model: ITextModel? = null
    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName, service: IBinder) {
            model = ITextModel.Stub.asInterface(service)
            connected.countDown()
        }
        override fun onServiceDisconnected(name: ComponentName) { model = null }
        override fun onNullBinding(name: ComponentName) { connected.countDown() }
        override fun onBindingDied(name: ComponentName) {
            model = null
            connected.countDown()
        }
    }

    fun encode(text: String): FloatArray = checkNotNull(model) { "Offline language service unavailable." }.encode(text.take(512))

    override fun close() { context.unbindService(connection) }

    companion object {
        fun open(context: Context): LocalTextModel {
            check(Looper.myLooper() != Looper.getMainLooper())
            val app = context.applicationContext
            val client = LocalTextModel(app)
            check(app.bindService(Intent(app, TextModelService::class.java), client.connection, Context.BIND_AUTO_CREATE)) {
                "Could not bind the offline language service."
            }
            try {
                check(client.connected.await(12, TimeUnit.SECONDS) && client.model != null) { "Offline language service timed out." }
                return client
            } catch (failure: Throwable) {
                client.close()
                throw failure
            }
        }
    }
}

internal fun textVectorCosine(a: FloatArray, b: FloatArray): Double {
    if (a.isEmpty() || a.size != b.size) return Double.NEGATIVE_INFINITY
    var dot = 0.0
    var normA = 0.0
    var normB = 0.0
    for (i in a.indices) {
        val x = a[i].toDouble()
        val y = b[i].toDouble()
        dot += x * y
        normA += x * x
        normB += y * y
    }
    return if (normA > 0 && normB > 0) dot / sqrt(normA * normB) else Double.NEGATIVE_INFINITY
}
