package org.guideagent.modules.sign

import android.content.Context
import org.json.JSONArray

internal data class ReferenceSign(val label: String, val assetPath: String, val durationMs: Int,
                                  val documentUri: String? = null) {
    val sourceTitle get() = if (documentUri == null) "INCLUDE reference" else "Personal phrase video"
}

/** Bundled, labelled reference video entries from the original INCLUDE dataset. */
internal object ReferenceSignLibrary {
    const val CREDIT = "INCLUDE sign reference videos · Sridhar, Ganesan, Kumar and Khapra (2020) · CC BY 4.0"

    private val hindiLabels = mapOf(
        "hello" to listOf("नमस्ते"), "good morning" to listOf("सुप्रभात"),
        "thank you" to listOf("धन्यवाद"), "good night" to listOf("शुभ रात्रि"),
        "dog" to listOf("कुत्ता"), "cat" to listOf("बिल्ली"), "bird" to listOf("पक्षी"),
        "fish" to listOf("मछली"), "mother" to listOf("माँ", "मां"), "father" to listOf("पिता"),
        "friend" to listOf("दोस्त", "मित्र"), "teacher" to listOf("शिक्षक"),
        "school" to listOf("स्कूल", "विद्यालय"), "hospital" to listOf("अस्पताल"),
        "doctor" to listOf("डॉक्टर"), "medicine" to listOf("दवा"), "patient" to listOf("मरीज", "मरीज़"),
        "sick" to listOf("बीमार"), "healthy" to listOf("स्वस्थ"), "weak" to listOf("कमजोर", "कमज़ोर"),
        "cold" to listOf("ठंडा"), "hot" to listOf("गर्म"), "bathroom" to listOf("बाथरूम"),
        "family" to listOf("परिवार"), "exercise" to listOf("व्यायाम")
    )

    /** Exact caption vocabulary aliases for the same isolated reference concepts. */
    fun captionIndex(signs: List<ReferenceSign>): Map<String, ReferenceSign> = buildMap {
        for (sign in signs) put(signLabelKey(sign.label), sign)
        for (sign in signs) {
            for (alias in hindiLabels[signLabelKey(sign.label)].orEmpty()) {
                putIfAbsent(signLabelKey(alias), sign)
            }
        }
    }

    fun load(context: Context): List<ReferenceSign> = runCatching {
        val source = context.assets.open("sign_reference/manifest.json").bufferedReader().use { it.readText() }
        val array = JSONArray(source)
        (0 until array.length()).map { index ->
            val item = array.getJSONObject(index)
            val label = item.getString("label")
            val file = item.getString("file")
            require(validSignLabel(label) && file.matches(Regex("[a-z_]+\\.mp4")))
            ReferenceSign(label, "sign_reference/$file", item.optInt("duration_ms", 3_000).coerceIn(500, 12_000))
        }.distinctBy { signLabelKey(it.label) }
    }.getOrDefault(emptyList())
}
