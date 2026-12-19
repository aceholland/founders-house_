package org.guideagent.modules.extended

import org.guideagent.assistant.AssistantCommands
import org.guideagent.modules.guide.Direction
import org.guideagent.modules.guide.SceneObservation
import org.guideagent.modules.guide.SceneSnapshot
import java.util.Locale

/** Contextual questions over observed facts from a current frame and an explicitly selected prior sighting. */
internal class SceneDialogue {
    private var subject: String? = null

    fun reset() { subject = null }

    fun answer(question: String, current: SceneSnapshot?, earlier: SceneSnapshot?): String {
        val request = AssistantCommands.normalize(question).removePrefix("and ")
        if (request.isBlank()) return "Ask about an object, its direction, distance, count or a revisit."
        if (request.contains("what changed") || request.contains("what has changed") || request.contains("what is different") ||
            request.contains("compare the scene") || request in setOf("changes", "compare revisit")) {
            if (current == null || earlier == null) return "Capture a scene and choose an earlier saved sighting for comparison."
            return compareSceneSnapshots(earlier, current).description()
        }
        val previous = listOf("before", "earlier", "previous", "last time", "last visit").any { containsPhrase(request, it) } ||
            request.startsWith("where was ") || request.startsWith("how far was ") || request.startsWith("what was ")
        val snapshot = if (previous) earlier else current
        if (snapshot == null) return if (previous) "Choose an earlier saved sighting first."
            else "Capture a scene before asking about its objects."

        val labels = (current?.objects.orEmpty() + earlier?.objects.orEmpty())
            .map { it.label.lowercase(Locale.ROOT) }.distinct()
            .sortedByDescending { it.length }
        val mentioned = labels.filter { label -> aliases(label).any { containsPhrase(request, it) } }
        val reference = mentioned.firstOrNull() ?: subject?.takeIf {
            listOf("it", "them", "that one", "this one", "they").any { word -> containsPhrase(request, word) } ||
                request in setOf("how far", "how many", "where", "distance")
        }
        if (mentioned.size == 1) subject = mentioned.single()
        val direction = Direction.entries.firstOrNull { containsPhrase(request, it.spoken) }
            ?: Direction.AHEAD.takeIf { containsPhrase(request, "in front") }
        val objects = snapshot.objects.filter { seen ->
            (reference == null || seen.label.equals(reference, ignoreCase = true)) &&
                (direction == null || seen.direction == direction)
        }
        val frame = if (previous) "the earlier saved view" else "the captured view"
        val directionPhrase = direction?.let { if (it == Direction.AHEAD) " ahead" else " on the ${it.spoken}" }.orEmpty()

        return when {
            previous && listOf("closer", "farther", "further", "distance changed").any { containsPhrase(request, it) } ->
                compareDistance(reference, current, earlier)
            request.contains("closest") || request.contains("nearest") ->
                nearest(snapshot, objects, frame)
            request.startsWith("how many") || request.startsWith("count ") || request.contains("number of") -> {
                val generic = reference != null || direction != null ||
                    listOf("objects", "things", "detections", "in the scene", "do you see").any { containsPhrase(request, it) }
                if (!generic) unrecognizedQuestion(request, frame)
                else if (reference == null) "${objects.size} object detections in $frame$directionPhrase."
                else "${objects.size} ${reference} detections in $frame$directionPhrase."
            }
            request.startsWith("how far") || request.startsWith("distance") || request.contains("distance to") ->
                if (reference == null) unrecognizedQuestion(request, frame) else describeMatches(snapshot, objects, reference, frame)
            request.startsWith("where") || request.contains("which direction") ||
                request.startsWith("is there") || request.startsWith("are there") ->
                if (reference == null) unrecognizedQuestion(request, frame) else describeMatches(snapshot, objects, reference, frame)
            direction != null && request.startsWith("what") ->
                if (objects.isEmpty()) "No objects were recognized$directionPhrase in $frame."
                else describeMatches(snapshot, objects, reference, frame)
            request in setOf("describe", "describe the scene", "describe current scene", "what do you see", "what was there") ||
                request.contains("describe the earlier") -> "Description of $frame.\n${snapshot.description()}"
            else -> "Ask where an object is, how far it is, how many were recognized, what was closest or what changed."
        }
    }

    private fun describeMatches(snapshot: SceneSnapshot, objects: List<SceneObservation>, reference: String?, frame: String): String {
        if (objects.isEmpty()) return "${reference?.replaceFirstChar { it.uppercase() } ?: "The requested object"} was not recognized in $frame."
        return buildString {
            append("In $frame.")
            for (seen in objects) {
                append("\n${seen.label.replaceFirstChar { it.uppercase() }}, ${seen.direction.spoken}")
                val distance = snapshot.metricDistance(seen)
                append(if (distance == null) ", distance unavailable." else ", ${sceneDistancePhrase(distance)}.")
            }
        }
    }

    private fun nearest(snapshot: SceneSnapshot, objects: List<SceneObservation>, frame: String): String {
        val measured = objects.mapNotNull { seen -> snapshot.metricDistance(seen)?.let { seen to it } }
        val first = measured.minByOrNull { it.second }
            ?: return "No object distance is available in $frame. The nearest object cannot be determined."
        subject = first.first.label.lowercase(Locale.ROOT)
        val scope = if (measured.size == snapshot.objects.size) "The closest measured object"
            else "Among the detections with depth, the closest measured object"
        return "$scope in $frame was ${first.first.label}, ${first.first.direction.spoken}, ${sceneDistancePhrase(first.second)}."
    }

    private fun compareDistance(reference: String?, current: SceneSnapshot?, earlier: SceneSnapshot?): String {
        if (reference == null) return unknownObject()
        if (current == null || earlier == null) return "Capture a scene and choose an earlier saved sighting."
        val old = earlier.objects.filter { it.label.equals(reference, ignoreCase = true) }
        val now = current.objects.filter { it.label.equals(reference, ignoreCase = true) }
        if (old.size != 1 || now.size != 1) return "There is no unambiguous single $reference detection in both views to compare."
        val before = earlier.metricDistance(old.single())
        val after = current.metricDistance(now.single())
        if (before == null || after == null) return "Metric distance for $reference is unavailable in one or both views."
        return "${reference.replaceFirstChar { it.uppercase() }} was estimated at ${sceneDistancePhrase(before)} earlier and ${sceneDistancePhrase(after)} in the current frame. These are camera-relative estimates."
    }

    private fun unknownObject() = "Name a recognized object from the scene description so I can answer about it."

    private fun unrecognizedQuestion(request: String, frame: String): String {
        val phrase = Regex("^(?:where (?:is|are|was|were)|how far (?:is|are|was|were)|how many|is there|are there|count) (.+)$")
            .matchEntire(request)?.groupValues?.get(1) ?: return unknownObject()
        var name = phrase.replace(Regex(" (?:are there|were there|do you see|before|earlier|in this frame)$"), "")
        if (name.substringBefore(' ') in setOf("my", "the", "a", "an")) name = name.substringAfter(' ', "")
        if (name.isBlank() || name in setOf("it", "them", "that one", "this one", "they")) return unknownObject()
        return "No matching object was recognized for $name in $frame."
    }

    private fun containsPhrase(text: String, phrase: String): Boolean = " $phrase " in " $text "

    private fun aliases(label: String): List<String> {
        val lastWord = label.substringAfterLast(' ')
        val base = label.removeSuffix(lastWord)
        val plural = when {
            lastWord == "person" -> "people"
            lastWord.endsWith("y") && lastWord.length > 1 && lastWord[lastWord.lastIndex - 1] !in "aeiou" ->
                lastWord.dropLast(1) + "ies"
            listOf("sh", "ch", "x", "ss").any { lastWord.endsWith(it) } -> lastWord + "es"
            lastWord.endsWith("s") -> lastWord
            else -> lastWord + "s"
        }
        val alternate = when (label) {
            "person" -> listOf("persons")
            "couch" -> listOf("sofa", "sofas")
            "tv" -> listOf("television", "televisions")
            "bicycle" -> listOf("bike", "bikes")
            "cell phone" -> listOf("mobile phone", "phone", "phones")
            else -> emptyList()
        }
        return listOf(label, base + plural) + alternate
    }
}
