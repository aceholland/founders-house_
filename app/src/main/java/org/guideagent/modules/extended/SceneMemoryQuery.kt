package org.guideagent.modules.extended

import org.guideagent.assistant.AssistantCommands

internal fun sceneMemoryQuery(request: String?): String? {
    val text = request?.let(AssistantCommands::normalize) ?: return null
    val prefix = listOf("where did i leave ", "where did i last see ").firstOrNull { text.startsWith(it) }
        ?: return null
    var query = text.removePrefix(prefix)
    if (query.substringBefore(' ') in setOf("my", "the", "a", "an")) {
        query = query.substringAfter(' ', "")
    }
    return query.take(120).takeIf { it.isNotBlank() }
}

internal fun requestsSceneDescription(request: String?): Boolean {
    val text = request?.let(AssistantCommands::normalize) ?: return false
    return text in setOf("describe surroundings", "describe scene", "describe the scene",
        "remember this scene", "remember surroundings", "आस पास बताओ")
}
