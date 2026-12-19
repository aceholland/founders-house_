package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test

class ToolVoiceActionsTest {
    @Test fun onlyExplicitLocalCommandsCanRun() {
        val actions = ToolVoiceActions()
        assertFalse(actions.hasActions)
        var count = 0
        actions.register("capture", "read this", "यह पढ़ो") { count++ }
        assertTrue(actions.hasActions)
        assertEquals("Say capture, repeat, back.", actions.prompt())
        assertTrue(actions.dispatch("Guide Agent, please read this."))
        assertTrue(actions.dispatch("यह पढ़ो"))
        assertTrue(actions.dispatch("CAPTURE"))
        assertFalse(actions.dispatch("Please do not capture."))
        assertFalse(actions.dispatch("Capture and pay"))
        assertFalse(actions.dispatch("Authorize payment"))
        assertFalse(actions.dispatch("yes"))
        assertEquals(3, count)
    }
}
