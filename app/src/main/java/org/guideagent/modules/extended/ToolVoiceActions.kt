package org.guideagent.modules.extended

import org.guideagent.assistant.AssistantCommands

/** Exact local commands only. Never dispatch arbitrary view clicks or pending confirmations. */
internal class ToolVoiceActions {
    private val actions = linkedMapOf<String, () -> Unit>()
    private val examples = mutableListOf<String>()
    val hasActions: Boolean get() = examples.isNotEmpty()

    fun register(label: String, vararg alternatives: String, action: () -> Unit) {
        examples += label
        for (phrase in listOf(label) + alternatives) {
            val key = AssistantCommands.normalize(phrase)
            require(key.isNotBlank() && key !in actions)
            actions[key] = action
        }
    }

    fun prompt() = "Say " + (examples + listOf("repeat", "back")).joinToString(", ") + "."

    fun dispatch(text: String): Boolean {
        val command = actions[AssistantCommands.normalize(text)] ?: return false
        command()
        return true
    }
}
