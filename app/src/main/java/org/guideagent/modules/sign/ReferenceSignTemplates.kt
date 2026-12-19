package org.guideagent.modules.sign

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.DataInputStream
import java.security.MessageDigest
import kotlin.math.abs
import kotlin.math.sqrt

internal data class ReferenceSignTemplate(val label: String, val examples: List<SignClip>)
internal enum class SignRecognitionSource { PERSONAL, INCLUDE }
internal data class VocabularySignMatch(val label: String, val source: SignRecognitionSource, val distance: Float)

/** Reference assets use isolated authentic examples, with no user capture data. */
internal object ReferenceSignTemplates {
    fun load(context: Context): List<ReferenceSignTemplate> = runCatching {
        val path = "sign_reference/"
        val bytes = context.assets.open(path + "reference_templates.bin").use { it.readBytes() }
        val metadata = context.assets.open(path + "reference_templates_manifest.json").bufferedReader()
            .use { JSONObject(it.readText()) }
        require(metadata.getString("format") == "GSR1")
        require(metadata.getString("feature_schema") == "guide_sign_normalized_v1")
        require(metadata.getString("mediapipe_version") == "0.10.21")
        require(metadata.getInt("sample_phase") == 0)
        val models = metadata.getJSONObject("model_sha256")
        require(models.getString("hand_landmarker.task") ==
            "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1")
        require(models.getString("pose_landmarker_lite.task") ==
            "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a")
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
            .joinToString("") { "%02x".format(it) }
        require(digest == metadata.getString("reference_templates_sha256"))
        val decoded = requireNotNull(decodeReferenceTemplates(bytes))
        val entries = metadata.getJSONArray("entries")
        val reports = (0 until entries.length()).map { entries.getJSONObject(it) }
        val expected = reports
            .filter { it.getInt("template_count") > 0 }
            .groupBy { signLabelKey(it.getString("label")) }
            .mapValues { (_, sources) -> sources.sumOf { it.getInt("template_count") } }
        require(decoded.associate { signLabelKey(it.label) to it.examples.size } == expected)
        val sourceManifest = context.assets.open(path + "manifest.json").bufferedReader()
            .use { JSONArray(it.readText()) }
        val sources = (0 until sourceManifest.length()).map { sourceManifest.getJSONObject(it) }
            .associateBy { it.getString("file") }
        require(reports.all { report ->
            val source = sources[report.getString("source_video")]
            source != null && source.getString("sha256") == report.getString("source_video_sha256") &&
                signLabelKey(source.getString("label")) == signLabelKey(report.getString("label"))
        })
        val availableVideos = ReferenceSignLibrary.load(context).map { signLabelKey(it.label) }.toSet()
        require(decoded.all { signLabelKey(it.label) in availableVideos })
        decoded
    }.getOrDefault(emptyList())
}

/** Bounded binary format GSR1, followed by individually labelled template payloads. */
internal fun decodeReferenceTemplates(bytes: ByteArray): List<ReferenceSignTemplate>? = runCatching {
    require(bytes.size in 12..2_000_000)
    DataInputStream(ByteArrayInputStream(bytes)).use { input ->
        require(input.readInt() == 0x47535231)
        val count = input.readInt()
        require(count in 1..100)
        val templates = List(count) {
            val labelLength = input.readInt()
            require(labelLength in 1..SIGN_MAX_LABEL * 4)
            val label = ByteArray(labelLength).also(input::readFully).toString(Charsets.UTF_8)
            require(validSignLabel(label))
            val payloadLength = input.readInt()
            require(payloadLength in 12..200_000 && payloadLength <= input.available())
            val payload = ByteArray(payloadLength).also(input::readFully)
            ReferenceSignTemplate(label, requireNotNull(decodeSignTemplates(payload, minimumExamples = 1)))
        }
        require(input.available() == 0)
        require(templates.map { signLabelKey(it.label) }.distinct().size == templates.size)
        templates
    }
}.getOrNull()

/**
 * Reference clips come from another camera, signer or tracking session.
 * Compare shared hand shapes and wrists, while limiting the penalty for
 * temporarily occluded hands and approximate model-relative depth.
 */
internal fun referenceClipDistance(first: SignClip, second: SignClip): Float {
    if (!first.valid() || !second.valid()) return Float.POSITIVE_INFINITY
    val size = SIGN_FRAME_COUNT
    var previous = FloatArray(size + 1) { Float.POSITIVE_INFINITY }
    var current = FloatArray(size + 1)
    var previousSteps = IntArray(size + 1)
    var currentSteps = IntArray(size + 1)
    previous[0] = 0f
    for (i in 1..size) {
        current.fill(Float.POSITIVE_INFINITY)
        currentSteps.fill(0)
        for (j in maxOf(1, i - 9)..minOf(size, i + 9)) {
            var cost = previous[j - 1]
            var steps = previousSteps[j - 1]
            val up = previous[j] + 0.015f
            if (up < cost) {
                cost = up
                steps = previousSteps[j]
            }
            val left = current[j - 1] + 0.015f
            if (left < cost) {
                cost = left
                steps = currentSteps[j - 1]
            }
            current[j] = cost + referenceFrameDistance(first.frames[i - 1], second.frames[j - 1])
            currentSteps[j] = steps + 1
        }
        val costsSwap = previous
        previous = current
        current = costsSwap
        val stepsSwap = previousSteps
        previousSteps = currentSteps
        currentSteps = stepsSwap
    }
    val leftDifference = abs(first.frames.count { it.left != null } - second.frames.count { it.left != null })
    val rightDifference = abs(first.frames.count { it.right != null } - second.frames.count { it.right != null })
    val presence = (leftDifference + rightDifference) / (2f * size)
    return previous[size] / previousSteps[size].coerceAtLeast(1) + 0.15f * presence
}

private fun referenceFrameDistance(a: SignFrame, b: SignFrame): Float {
    fun squaredDistance(first: SignPoint, second: SignPoint): Float {
        val x = first.x - second.x
        val y = first.y - second.y
        val z = first.z - second.z
        return x * x + y * y + 0.25f * z * z
    }
    var handCost = 0f
    var handCount = 0
    var sharedHands = 0
    fun compareHand(first: SignHand?, second: SignHand?) {
        if (first == null && second == null) return
        handCount++
        if (first == null || second == null) {
            handCost += 0.40f
            return
        }
        sharedHands++
        var shapeSquared = 0f
        for (index in first.shape.indices) shapeSquared += squaredDistance(first.shape[index], second.shape[index])
        handCost += 0.65f * sqrt(shapeSquared / SIGN_HAND_JOINTS) +
            0.35f * sqrt(squaredDistance(first.wrist, second.wrist))
    }
    compareHand(a.left, b.left)
    compareHand(a.right, b.right)
    val hand = if (sharedHands == 0) 0.85f else handCost / handCount
    var bodySquared = 0f
    var sharedBody = 0
    for (index in a.pose.indices) {
        val first = a.pose[index] ?: continue
        val second = b.pose[index] ?: continue
        bodySquared += squaredDistance(first, second)
        sharedBody++
    }
    return 0.88f * hand + 0.12f * sqrt(bodySquared / sharedBody.coerceAtLeast(1))
}

/** Personal matches preserve their original confirmation and take priority. */
internal fun matchSignVocabulary(
    clip: SignClip,
    personal: List<LearnedSign>,
    references: List<ReferenceSignTemplate>
): VocabularySignMatch? {
    if (!clip.valid()) return null
    val rankedPersonal = rankLearnedSigns(clip, personal)
    acceptLearnedSign(rankedPersonal)?.let {
        return VocabularySignMatch(it.sign.label, SignRecognitionSource.PERSONAL, it.distance)
    }
    data class Candidate(val template: ReferenceSignTemplate, val distance: Float)
    val ranked = references.mapNotNull { reference ->
        if (reference.examples.isEmpty() || reference.examples.size > SIGN_MAX_EXAMPLES) return@mapNotNull null
        Candidate(reference, reference.examples.minOf { referenceClipDistance(clip, it) })
    }.sortedBy { it.distance }
    val winner = ranked.firstOrNull() ?: return null
    if (winner.distance > 0.32f) return null
    val key = signLabelKey(winner.template.label)
    val otherReference = ranked.firstOrNull { signLabelKey(it.template.label) != key }?.distance
    val otherPersonal = personal.filter { signLabelKey(it.label) != key }
        .flatMap { it.examples }.minOfOrNull { referenceClipDistance(clip, it) }
    val competitor = listOfNotNull(otherReference, otherPersonal).minOrNull()
    if (competitor == null) {
        if (winner.distance > 0.22f) return null
    } else if (competitor - winner.distance < 0.09f || winner.distance > competitor * 0.72f) return null
    return VocabularySignMatch(winner.template.label, SignRecognitionSource.INCLUDE, winner.distance)
}
