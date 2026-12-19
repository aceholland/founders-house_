package org.guideagent.modules.sound

import android.content.Context
import org.guideagent.core.Priority
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import java.util.UUID

/** App-private, versioned storage for intentionally enrolled feature vectors. */
internal class LearnedSoundStore(context: Context) {
    private val preferences = context.applicationContext.getSharedPreferences(
        "guide_agent_learned_sounds", Context.MODE_PRIVATE)

    /** A null return identifies unreadable data, rather than silently replacing it. */
    fun load(): List<LearnedSound>? = synchronized(lock) { read() }

    /** A null return confirms success. Other returns are user-facing failure messages. */
    fun save(label: String, warning: Boolean, examples: List<SoundFeature>): String? = synchronized(lock) {
        val cleanedLabel = label.trim()
        if (cleanedLabel.isEmpty() || cleanedLabel.length > MAX_SOUND_LABEL_LENGTH) {
            return@synchronized "Enter a sound label of up to $MAX_SOUND_LABEL_LENGTH characters."
        }
        if (examples.size != SOUND_EXAMPLE_COUNT || examples.indices.any { index ->
                !compatibleSoundExample(examples.take(index), examples[index])
            }) return@synchronized "Capture three consistent examples of the same sound."
        val existing = read() ?: return@synchronized "Saved sounds could not be read on this phone."
        if (existing.size >= MAX_LEARNED_SOUNDS) {
            return@synchronized "Delete a saved sound before adding another. The limit is $MAX_LEARNED_SOUNDS."
        }
        if (existing.any { it.label.equals(cleanedLabel, ignoreCase = true) }) {
            return@synchronized "A sound with that label is already saved. Choose a different label or delete the old sound."
        }
        val newSound = LearnedSound(UUID.randomUUID().toString(), cleanedLabel,
            if (warning) Priority.WARNING else Priority.INFO, examples.toList())
        val proposed = existing + newSound
        val matcher = CustomSoundMatcher(proposed)
        if (proposed.any { sound -> sound.examples.any { matcher.match(it)?.sound?.id != sound.id } }) {
            return@synchronized "These examples are too similar to another saved sound. Try a more distinct sound."
        }
        if (write(proposed)) null else "The sound could not be saved. Try again."
    }

    fun delete(id: String): Boolean = synchronized(lock) {
        val existing = read() ?: return@synchronized false
        if (existing.none { it.id == id }) return@synchronized true
        write(existing.filterNot { it.id == id })
    }

    fun clearUnreadable(): Boolean = synchronized(lock) {
        if (read() != null) return@synchronized false
        runCatching { preferences.edit().remove(KEY).commit() }.getOrDefault(false)
    }

    private fun read(): List<LearnedSound>? = runCatching {
        val raw = preferences.getString(KEY, null) ?: return@runCatching emptyList()
        val document = JSONObject(raw)
        require(document.getInt("version") == 1)
        val sounds = document.getJSONArray("sounds")
        require(sounds.length() <= MAX_LEARNED_SOUNDS)
        val decoded = (0 until sounds.length()).map { index ->
            val item = sounds.getJSONObject(index)
            val id = item.getString("id")
            require(id.length == 36 && UUID.fromString(id).toString() == id)
            val label = item.getString("label")
            require(label.isNotBlank() && label.length <= MAX_SOUND_LABEL_LENGTH)
            val priority = Priority.valueOf(item.getString("priority"))
            require(priority == Priority.INFO || priority == Priority.WARNING)
            val samples = item.getJSONArray("examples")
            require(samples.length() == SOUND_EXAMPLE_COUNT)
            val examples = (0 until samples.length()).map { sampleIndex ->
                val example = samples.getJSONObject(sampleIndex)
                val scoreList = example.getJSONObject("scores")
                val scores = scoreList.keys().asSequence()
                    .associateWith { key -> scoreList.getDouble(key).toFloat() }
                val bands = example.getJSONArray("spectrum")
                requireNotNull(SoundFeature.restore(scores,
                    (0 until bands.length()).map { bands.getDouble(it).toFloat() }))
            }
            require(examples.indices.all { compatibleSoundExample(examples.take(it), examples[it]) })
            LearnedSound(id, label, priority, examples)
        }
        require(decoded.map { it.id }.distinct().size == decoded.size)
        require(decoded.map { it.label.lowercase(Locale.ROOT) }.distinct().size == decoded.size)
        decoded
    }.getOrNull()

    private fun write(sounds: List<LearnedSound>): Boolean = runCatching {
        val array = JSONArray()
        sounds.forEach { sound ->
            val examples = JSONArray()
            sound.examples.forEach { feature ->
                val scores = JSONObject()
                feature.scores.forEach { (label, weight) -> scores.put(label, weight.toDouble()) }
                val spectrum = JSONArray()
                feature.spectrum.forEach { spectrum.put(it.toDouble()) }
                examples.put(JSONObject().put("scores", scores).put("spectrum", spectrum))
            }
            array.put(JSONObject().put("id", sound.id).put("label", sound.label)
                .put("priority", sound.priority.name).put("examples", examples))
        }
        val document = JSONObject().put("version", 1).put("sounds", array)
        preferences.edit().putString(KEY, document.toString()).commit()
    }.getOrDefault(false)

    companion object {
        private val lock = Any()
        private const val KEY = "sound_features"
    }
}
