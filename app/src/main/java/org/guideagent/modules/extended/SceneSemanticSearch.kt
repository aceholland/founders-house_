package org.guideagent.modules.extended

import android.content.Context
import android.os.Handler
import android.os.Looper
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.text.textembedder.TextEmbedder
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

internal data class SceneSemanticScore(val sighting: SavedSighting, val similarity: Double)

internal fun rankRelatedSightings(scores: List<SceneSemanticScore>): List<SavedSighting> =
    scores.filter { it.similarity.isFinite() && it.similarity >= 0.60 }
        .sortedWith(compareByDescending<SceneSemanticScore> { it.similarity }
            .thenByDescending { it.sighting.capturedAt })
        .take(10).map { it.sighting }

/** Semantic candidate lookup over user-confirmed text. Embeddings are computed in RAM. */
internal class SceneSemanticSearch(context: Context) {
    private val appContext = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val generation = AtomicInteger()
    private var worker: ExecutorService? = null

    fun search(query: String, candidates: List<SavedSighting>, complete: (Result<List<SavedSighting>>) -> Unit) {
        val token = generation.incrementAndGet()
        val executor = worker ?: Executors.newSingleThreadExecutor().also { worker = it }
        executor.execute {
            if (generation.get() != token) return@execute
            val result = runCatching {
                val encoder = TextEmbedder.createFromOptions(appContext,
                    TextEmbedder.TextEmbedderOptions.builder()
                        .setBaseOptions(BaseOptions.builder().setModelAssetPath("universal_sentence_encoder.tflite").build())
                        .build())
                try {
                    val queryVector = encoder.embed(query.take(240)).embeddingResult().embeddings().first()
                    val scores = mutableListOf<SceneSemanticScore>()
                    for (candidate in candidates) {
                        if (generation.get() != token) return@execute
                        val text = candidate.snapshot?.objects?.map { it.label }?.distinct()?.joinToString(", ")
                            ?: candidate.summary
                        val fields = listOf(candidate.place, candidate.note, text).filter { it.isNotBlank() }
                        val score = fields.maxOf { field ->
                            val encoded = encoder.embed(field.take(240)).embeddingResult().embeddings().first()
                            TextEmbedder.cosineSimilarity(queryVector, encoded)
                        }
                        scores.add(SceneSemanticScore(candidate, score))
                    }
                    rankRelatedSightings(scores)
                } finally {
                    encoder.close()
                }
            }
            main.post { if (generation.get() == token) complete(result) }
        }
    }

    fun cancel() { generation.incrementAndGet() }

    fun close() {
        cancel()
        worker?.shutdownNow()
        worker = null
    }
}
