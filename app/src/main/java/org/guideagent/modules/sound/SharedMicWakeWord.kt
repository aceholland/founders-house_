package org.guideagent.modules.sound

import android.content.Context
import android.os.SystemClock
import org.guideagent.modules.extended.VoiceModels
import org.json.JSONObject
import org.vosk.Model
import org.vosk.Recognizer
import java.util.concurrent.ArrayBlockingQueue

/** Consumes new PCM hops from Sound's existing mic. Detector inference never waits for speech decoding. */
internal class SharedMicWakeWord(context: Context, phrase: NamePhrase, private val ready: () -> Unit,
                                 private val notifyMatch: () -> Unit, private val unavailable: () -> Unit) : AutoCloseable {
    private data class Chunk(val sequence: Long, val samples: ShortArray)
    private val chunks = ArrayBlockingQueue<Chunk>(3)
    private var sequence = 0L
    @Volatile private var closed = false
    @Volatile private var listening = false
    private val worker = Thread({
        try {
            val path = VoiceModels.speechPath(context) { !closed }
            Model(path.absolutePath).use { model ->
                Recognizer(model, 16_000f).use { recognizer ->
                    recognizer.setWords(true)
                    if (closed) return@Thread
                    listening = true
                    ready()
                    var previous = -1L
                    var lastMatch: Long? = null
                    while (!closed) {
                        val chunk = chunks.take()
                        try {
                            if (previous != -1L && previous + 1 != chunk.sequence) recognizer.reset()
                            previous = chunk.sequence
                            if (!recognizer.acceptWaveForm(chunk.samples, chunk.samples.size)) continue
                            val result = JSONObject(recognizer.result).optJSONArray("result") ?: continue
                            val words = (0 until result.length()).map { i ->
                                val word = result.getJSONObject(i)
                                word.optString("word") to word.optDouble("conf", 0.0)
                            }
                            val now = SystemClock.elapsedRealtime()
                            if (phrase.matchesConfidentWords(words) && (lastMatch == null || now-lastMatch >= 10_000)) {
                                lastMatch = now
                                if (!closed) notifyMatch()
                            }
                        } finally { chunk.samples.fill(0) }
                    }
                }
            }
        } catch (_: Exception) {
            if (!closed) unavailable()
        } catch (_: LinkageError) {
            if (!closed) unavailable()
        } finally {
            synchronized(this) { listening = false; discardAudio() }
        }
    }, "GuideAgent-wake-word").apply { start() }

    @Synchronized fun offer(pcm: ShortArray) {
        if (!listening || closed) return
        if (chunks.remainingCapacity() == 0) discardAudio()
        chunks.offer(Chunk(++sequence, pcm.copyOf()))
    }

    private fun discardAudio() { while (true) (chunks.poll() ?: break).samples.fill(0) }
    @Synchronized override fun close() { closed = true; discardAudio(); worker.interrupt() }
}
