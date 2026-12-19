package org.guideagent.assistant

import java.util.UUID
import java.util.concurrent.Executor
import java.util.concurrent.Executors

internal const val RECENT_MESSAGE_LIMIT = 32

internal enum class RequestSource { TEXT, VOICE, SUGGESTION, TACTILE, GESTURE }
internal enum class MessageRole { USER, ASSISTANT }

internal data class AssistantMessage(
    val role: MessageRole,
    val text: String,
    val requestId: String?,
    val source: RequestSource?,
    val createdAt: Long
)

internal data class AssistantRequest(val text: String, val command: AssistantCommand)

internal interface AssistantMessageStore {
    fun recent(): List<AssistantMessage>
    fun append(message: AssistantMessage)
    fun clear()
}

/** Local request entry point. The UI routes its interpreted commands to the existing sensor tools. */
internal class AssistantBackend(
    private val store: AssistantMessageStore,
    private val historyEnabled: () -> Boolean,
    private val databaseExecutor: Executor = Executors.newSingleThreadExecutor { work ->
        Thread(work, "GuideAgent-history").apply { isDaemon = true }
    }
) {
    @Volatile var storageAvailable = true
        private set
    @Volatile var storageListener: ((Boolean) -> Unit)? = null

    private val messages = ArrayDeque<AssistantMessage>()
    private var requestId: String? = null
    private var saveCurrentRequest = false

    init {
        try {
            messages.addAll(store.recent().takeLast(RECENT_MESSAGE_LIMIT))
        } catch (_: RuntimeException) {
            storageAvailable = false
        }
    }

    fun receive(raw: String, source: RequestSource): AssistantRequest? {
        val text = raw.trim().take(240)
        if (text.isBlank()) return null

        requestId = UUID.randomUUID().toString()
        saveCurrentRequest = historyEnabled()
        remember(AssistantMessage(MessageRole.USER, text, requestId, source, System.currentTimeMillis()),
            saveCurrentRequest)
        return AssistantRequest(text, AssistantCommands.parse(text))
    }

    fun reply(text: String) {
        val persist = historyEnabled() && (requestId == null || saveCurrentRequest)
        remember(AssistantMessage(MessageRole.ASSISTANT, text, requestId, null,
            System.currentTimeMillis()), persist)
    }

    fun endRequest() {
        requestId = null
        saveCurrentRequest = false
    }

    fun recentMessages(): List<AssistantMessage> = messages.toList()

    fun clearHistory(completed: (Boolean) -> Unit) {
        messages.clear()
        endRequest()
        databaseExecutor.execute {
            val cleared = write { store.clear() }
            completed(cleared)
        }
    }

    private fun remember(message: AssistantMessage, persist: Boolean) {
        if (messages.size >= RECENT_MESSAGE_LIMIT) messages.removeFirst()
        messages.addLast(message)
        if (persist) databaseExecutor.execute { write { store.append(message) } }
    }

    // An unavailable history database must not prevent the user from starting or stopping a tool.
    private fun write(operation: () -> Unit): Boolean {
        val success = try {
            operation()
            true
        } catch (_: RuntimeException) {
            false
        }
        if (storageAvailable != success) {
            storageAvailable = success
            storageListener?.invoke(success)
        }
        return success
    }
}
