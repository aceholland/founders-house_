package org.guideagent.core

/** Offline alert phrases for the English and Hindi demo locales. */
fun localizeAlert(event: FeedbackEvent, language: String): String {
    if (!language.startsWith("hi")) return event.message
    val direction = mapOf("left" to "बाईं ओर", "right" to "दाईं ओर", "ahead" to "सामने")
    val static = mapOf(
        "SIREN" to "पास में सायरन",
        "HORN" to "पास में गाड़ी का हॉर्न",
        "ALARM" to "अलार्म बज रहा है",
        "DOORBELL" to "दरवाज़े की घंटी",
        "KNOCK" to "दरवाज़े पर दस्तक",
        "drop-off" to "रुकिए, सामने संभावित गड्ढा या ढलान",
        "depth-unavailable" to "दूरी पता नहीं चल रही। अपनी छड़ी का उपयोग करें।",
        "guide-unavailable" to "गाइड उपलब्ध नहीं है। अपनी छड़ी का उपयोग करें।",
        "sound-unavailable" to "आवाज़ की निगरानी उपलब्ध नहीं है।",
        "guide-error" to "गाइड बंद हो गया है। अपनी छड़ी का उपयोग करें।"
    )
    static[event.key]?.let { return it }
    if (event.key == "collision") {
        val side = direction.entries.firstOrNull { event.message.endsWith(it.key) }?.value ?: "सामने"
        return "रुकिए, $side बाधा"
    }
    if (event.key.startsWith("obstacle-")) {
        val parts = event.message.split(", ")
        if (parts.size == 3) {
            val label = when (parts[0].lowercase()) {
                "chair" -> "कुर्सी"
                "person" -> "व्यक्ति"
                "bicycle" -> "साइकिल"
                "car" -> "गाड़ी"
                "bus" -> "बस"
                "motorcycle" -> "मोटरसाइकिल"
                "bench" -> "बेंच"
                "dog" -> "कुत्ता"
                "bottle" -> "बोतल"
                "pole" -> "खंभा"
                else -> "बाधा"
            }
            val metres = parts[2].substringBefore(' ')
            return "$label, ${direction[parts[1]] ?: "सामने"}, $metres मीटर"
        }
    }
    return event.message
}

