/*
 * MediaPipe text embedder setup adapted from the upstream Android example.
 * Copyright 2026 The MediaPipe Authors. Licensed under Apache-2.0.
 */
package org.guideagent.assistant

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.Process
import com.google.mediapipe.tasks.components.containers.Embedding
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.text.textembedder.TextEmbedder
import org.guideagent.core.Mode
import java.util.concurrent.Executors

/** Language similarity produces a suggestion; the caller requires confirmation to start a sensor. */
class SemanticModeMatcher(context: Context) {
    private val appContext = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private var generation = 0
    private var closed = false
    private var embedder: TextEmbedder? = null // worker-owned
    private var examples: Map<Mode, List<Embedding>>? = null

    fun suggest(request: String, result: (Mode?) -> Unit) {
        if (closed) return
        val token = ++generation
        worker.execute {
            Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
            val mode = runCatching { match(request) }.getOrNull()
            main.post { if (!closed && token == generation) result(mode) }
        }
    }

    fun cancel() { generation++ }

    fun close() {
        if (closed) return
        closed = true
        generation++
        worker.execute {
            runCatching { embedder?.close() }
            embedder = null
            examples = null
        }
        worker.shutdown()
    }

    private fun match(request: String): Mode? {
        val encoder = embedder ?: TextEmbedder.createFromOptions(appContext,
            TextEmbedder.TextEmbedderOptions.builder()
                .setBaseOptions(BaseOptions.builder()
                    .setModelAssetPath("universal_sentence_encoder.tflite").build())
                .build()).also { embedder = it }
        val referenceEmbeddings = examples ?: prototypes.mapValues { (_, phrases) ->
            phrases.map { encode(encoder, it) }
        }.also { examples = it }
        val query = encode(encoder, request.take(240))
        val scores = referenceEmbeddings.mapValues { (_, references) ->
            references.maxOf { TextEmbedder.cosineSimilarity(query, it) }
        }
        return chooseSuggestedMode(scores)
    }

    private fun encode(encoder: TextEmbedder, text: String): Embedding =
        encoder.embed(text).embeddingResult().embeddings().first()

    companion object {
        private val prototypes = mapOf(
            Mode.GUIDE to listOf("Help me avoid obstacles while walking", "Tell me what objects are in front of me", "Warn me when something is close to me"),
            Mode.SOUND to listOf("Listen for warning sounds around me", "Alert me to a vehicle horn or siren", "Let me know when somebody knocks or rings the doorbell"),
            Mode.CONTROL to listOf("Help me use my phone without touching it", "Move a cursor with my head", "Control the screen using facial gestures")
        )
    }
}

/** Conservative initial similarity and separation thresholds. No uncertain match changes mode. */
fun chooseSuggestedMode(scores: Map<Mode, Double>): Mode? {
    val ranked = scores.entries.filter { it.key != Mode.IDLE && it.value.isFinite() }
        .sortedByDescending { it.value }
    val first = ranked.firstOrNull() ?: return null
    val second = ranked.getOrNull(1) ?: return null
    return first.key.takeIf { first.value >= 0.60 && first.value - second.value >= 0.08 }
}
