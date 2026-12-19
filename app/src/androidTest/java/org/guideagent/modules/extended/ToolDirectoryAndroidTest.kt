package org.guideagent.modules.extended

import android.app.Activity
import android.app.UiAutomation
import android.content.Intent
import android.graphics.Rect
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.guideagent.core.AdditionalTool
import org.guideagent.ui.ToolActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ToolDirectoryAndroidTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    @Test fun eachDirectoryChoiceOpensTheNamedToolAndReturnsToItsGroup() {
        val groups = mapOf(
            "Reading and surroundings" to listOf(AdditionalTool.READ, AdditionalTool.SCENE,
                AdditionalTool.SOCIAL, AdditionalTool.BRAILLE),
            "Hearing and communication" to listOf(AdditionalTool.COMMUNICATE, AdditionalTool.SIGNS,
                AdditionalTool.STORIES, AdditionalTool.SOUND_TRAINER),
            "Routes and contacts" to listOf(AdditionalTool.ROUTE, AdditionalTool.CONTACT),
            "Forms, payments and voice workflows" to listOf(AdditionalTool.KIOSK, AdditionalTool.HOSPITAL_REGISTRATION,
                AdditionalTool.CLIENT_REGISTRATION, AdditionalTool.VOICE_WORKFLOW)
        )
        assertEquals(AdditionalTool.entries.toSet() - AdditionalTool.HUB, groups.values.flatten().toSet())
        open(AdditionalTool.HUB).use { hub ->
            for ((group, choices) in groups) {
                for (tool in choices) {
                    hub.onActivity { it.button(group).performClick() }
                    val launched = instrumentation.addMonitor(ToolActivity::class.java.name, null, false)
                    try {
                        tapDialogChoice(tool.title)
                        val screen = requireNotNull(instrumentation.waitForMonitorWithTimeout(launched, 10_000)) {
                            "The directory did not open " + tool.title
                        }
                        instrumentation.waitForIdleSync()
                        instrumentation.runOnMainSync {
                            try {
                                assertEquals(tool.name, screen.intent.getStringExtra(ToolActivity.EXTRA_TOOL))
                                assertTrue("Missing tool heading: " + tool.title, screen.hasLabel(tool.title))
                                assertTrue("No tool actions: " + tool.title, screen.widgets()
                                    .filterIsInstance<Button>().any { it.isShown && it.text != "Back" })
                                screen.button("Back").performClick()
                            } finally {
                                if (!screen.isFinishing) screen.finish()
                            }
                        }
                        instrumentation.waitForIdleSync()
                    } finally {
                        instrumentation.removeMonitor(launched)
                    }
                }
                hub.onActivity { assertTrue(it.button(group).isShown) }
            }
        }
    }

    @Test fun typedBrailleAdvancesToTheNextCellWithTheCorrectDotLabels() {
        open(AdditionalTool.BRAILLE).use { scenario ->
            scenario.onActivity { screen ->
                screen.widgets().filterIsInstance<Spinner>().single().setSelection(0)
                screen.widgets().filterIsInstance<EditText>().single().setText("ab")
                screen.button("Load typed text").performClick()
                assertTrue(screen.hasLabel("Cell 1 of 2"))
                assertTrue(screen.widgets().any { it.contentDescription == "Dot 1, raised" })
                assertTrue(screen.widgets().any { it.contentDescription == "Dot 2, empty" })
                screen.button("Next cell").performClick()
                assertTrue(screen.hasLabel("Cell 2 of 2"))
                assertTrue(screen.widgets().any { it.contentDescription == "Dot 2, raised" })
                assertFalse(screen.button("Next cell").isEnabled)
            }
        }
    }

    @Test fun clientRegistrationRetainsTheSyntheticAnswerWhenReturningFromQuestionTwo() {
        open(AdditionalTool.CLIENT_REGISTRATION).use { scenario ->
            scenario.onActivity { screen ->
                assertTrue(screen.hasLabel("Client or organization"))
                screen.widgets().filterIsInstance<EditText>().single().setText("Practice organization")
                screen.button("Continue").performClick()
                assertTrue(screen.hasLabel("Full name"))
                screen.button("Back without changes").performClick()
                assertEquals("Practice organization", screen.widgets().filterIsInstance<EditText>().single().text.toString())
            }
        }
    }

    @Test fun repeatingAReadingActionKeepsItsResponseVisibleAfterScrolling() {
        open(AdditionalTool.READ).use { scenario ->
            repeat(2) {
                scenario.onActivity { screen ->
                    screen.widgets().filterIsInstance<ScrollView>().first().scrollTo(0, 0)
                }
                instrumentation.waitForIdleSync()
                scenario.onActivity { screen ->
                    val read = screen.button("Read text aloud")
                    read.requestRectangleOnScreen(Rect(0, 0, read.width, read.height), true)
                    assertTrue("Read action is reachable", read.getGlobalVisibleRect(Rect()))
                    read.performClick()
                }
                instrumentation.waitForIdleSync()
                scenario.onActivity { screen ->
                    assertTrue("The same empty-reading result should be visible on each tap",
                        screen.widgets().filterIsInstance<TextView>().any {
                            it.isShown && it.text == "Capture or enter text first." && it.getGlobalVisibleRect(Rect())
                        })
                }
            }
        }
    }

    private fun open(tool: AdditionalTool): ActivityScenario<ToolActivity> =
        ActivityScenario.launch(Intent(instrumentation.targetContext, ToolActivity::class.java)
            .putExtra(ToolActivity.EXTRA_TOOL, tool.name))

    private fun Activity.widgets(root: View = window.decorView): Sequence<View> = sequence {
        yield(root)
        if (root is ViewGroup) for (index in 0 until root.childCount) yieldAll(widgets(root.getChildAt(index)))
    }

    private fun Activity.button(label: String): Button =
        widgets().filterIsInstance<Button>().first { it.isShown && it.text == label }

    private fun Activity.hasLabel(label: String): Boolean =
        widgets().filterIsInstance<TextView>().any { it.isShown && it.text == label }

    private fun tapDialogChoice(label: String) {
        val automation = instrumentation.getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES)
        val deadline = SystemClock.elapsedRealtime() + 5_000
        while (SystemClock.elapsedRealtime() < deadline) {
            val row = automation.rootInActiveWindow?.findAccessibilityNodeInfosByText(label)
                ?.firstOrNull { it.isVisibleToUser && it.text?.toString() == label }
            if (row != null) {
                val bounds = Rect().also(row::getBoundsInScreen)
                if (!bounds.isEmpty) {
                    val down = SystemClock.uptimeMillis()
                    for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
                        val event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action,
                            bounds.exactCenterX(), bounds.exactCenterY(), 0)
                        try {
                            event.source = InputDevice.SOURCE_TOUCHSCREEN
                            assertTrue("Could not tap " + label, automation.injectInputEvent(event, true))
                        } finally {
                            event.recycle()
                        }
                    }
                    return
                }
            }
            SystemClock.sleep(100)
        }
        error("Missing directory item: " + label)
    }
}
