package org.guideagent.assistant

import org.guideagent.core.Mode
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.Executor

class AssistantBackendTest {
    private class MemoryStore : AssistantMessageStore {
        val messages = mutableListOf<AssistantMessage>()
        var fail = false
        override fun recent() = messages.toList()
        override fun append(message: AssistantMessage) {
            check(!fail)
            messages.add(message)
            if (messages.size > RECENT_MESSAGE_LIMIT) messages.removeAt(0)
        }
        override fun clear() = messages.clear()
    }

    private val direct = Executor { it.run() }

    @Test fun everyInputSourceUsesTheSameRouterAndRelatedReply() {
        val store = MemoryStore()
        val backend = AssistantBackend(store, { true }, direct)
        for (source in RequestSource.entries) {
            val request = backend.receive("  Check obstacles ahead  ", source)
            assertEquals(AssistantCommand.UseTool(Mode.GUIDE), request?.command)
            backend.reply("Guide mode")
            val pair = store.messages.takeLast(2)
            assertEquals(source, pair[0].source)
            assertEquals(MessageRole.USER, pair[0].role)
            assertEquals(MessageRole.ASSISTANT, pair[1].role)
            assertEquals(pair[0].requestId, pair[1].requestId)
            assertNotNull(pair[0].requestId)
        }
        assertNull(backend.receive("   ", RequestSource.TEXT))
        assertEquals(store.messages, AssistantBackend(store, { true }, direct).recentMessages())
    }

    @Test fun disabledHistoryKeepsSessionMessagesAndClearRemovesStoredRows() {
        val store = MemoryStore()
        var enabled = true
        val backend = AssistantBackend(store, { enabled }, direct)
        backend.receive("Listen for sounds", RequestSource.TEXT)
        backend.reply("Sound mode")
        enabled = false
        backend.receive("Stop everything", RequestSource.TACTILE)
        backend.reply("Paused")
        assertEquals(2, store.messages.size)
        assertEquals(4, backend.recentMessages().size)

        backend.clearHistory { assertTrue(it) }
        assertTrue(store.messages.isEmpty())
        assertTrue(backend.recentMessages().isEmpty())
    }

    @Test fun storageFailureDoesNotPreventARequestOrStoppingAssistance() {
        val store = MemoryStore().apply { fail = true }
        val backend = AssistantBackend(store, { true }, direct)
        assertEquals(AssistantCommand.Stop, backend.receive("Stop everything", RequestSource.TACTILE)?.command)
        assertFalse(backend.storageAvailable)
        backend.reply("Paused")
        assertEquals(2, backend.recentMessages().size)
    }

    @Test fun visibleConversationStaysBounded() {
        val store = MemoryStore()
        val backend = AssistantBackend(store, { true }, direct)
        repeat(RECENT_MESSAGE_LIMIT + 3) { backend.receive("Request $it", RequestSource.TEXT) }
        assertEquals(RECENT_MESSAGE_LIMIT, backend.recentMessages().size)
        assertEquals(backend.recentMessages(), store.messages)
        assertEquals("Request 3", backend.recentMessages().first().text)
    }
}
