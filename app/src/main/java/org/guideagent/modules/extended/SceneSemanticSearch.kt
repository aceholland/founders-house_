package org.guideagent.modules.extended

import android.content.Context
import android.os.Handler
import android.os.Looper
import org.guideagent.assistant.LocalTextModel
import org.guideagent.assistant.textVectorCosine
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

private fun LocalTextModel.vectorFor(text: String): FloatArray = encode(text.take(240))

internal data class SceneSemanticScore(val sighting: SavedSighting, val similarity: Double)

internal fun rankRelatedSightings(scores: List<SceneSemanticScore>): List<SavedSighting> =
    scores.filter { it.similarity.isFinite() && it.similarity >= 0.60 }
        .sortedWith(compareByDescending<SceneSemanticScore> { it.similarity }
            .thenByDescending { it.sighting.capturedAt })
        .take(10).map { it.sighting }

/** Index only confirmed descriptions. A legacy sighting can acquire its vector on the next search. */
internal class SceneSemanticSearch(context: Context, private val storageName: String = "scene_memory") {
    private val appContext = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val generation = AtomicInteger()
    private var worker: ExecutorService? = null

    private fun executor() = worker ?: Executors.newSingleThreadExecutor().also { worker = it }

    private fun encoder() = LocalTextModel.open(appContext)

    fun indexSaved(id: Long, summary: String) {
        executor().execute {
            runCatching {
                SceneMemoryStore(appContext, storageName).use { store ->
                    if (store.enabled) encoder().use { model ->
                        store.storeVector(id, model.vectorFor(summary))
                    }
                }
            }
        }
    }

    fun search(query: String, candidates: List<SavedSighting>, complete: (Result<List<SavedSighting>>) -> Unit) {
        val token = generation.incrementAndGet()
        executor().execute {
            if (generation.get() != token) return@execute
            val result = runCatching {
                encoder().use { model ->
                    SceneMemoryStore(appContext, storageName).use { store ->
                        val queryVector = model.vectorFor(query)
                        val scores = mutableListOf<SceneSemanticScore>()
                        for (candidate in candidates) {
                            if (generation.get() != token) return@execute
                            val text = candidate.snapshot?.objects?.map { it.label }?.distinct()?.joinToString(", ")
                                ?: candidate.summary
                            val fields = listOf(candidate.place, candidate.note, text).filter { it.isNotBlank() }.distinct()
                            val summaryVector = store.vector(candidate.id) ?: model.vectorFor(candidate.summary).also {
                                store.storeVector(candidate.id, it)
                            }
                            var score = textVectorCosine(queryVector, summaryVector)
                            for (field in fields.filter { it != candidate.summary }) {
                                score = maxOf(score, textVectorCosine(queryVector, model.vectorFor(field)))
                            }
                            scores.add(SceneSemanticScore(candidate, score))
                        }
                        rankRelatedSightings(scores)
                    }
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
