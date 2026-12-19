package org.guideagent.modules.extended

import android.app.Activity
import android.app.Instrumentation
import android.app.UiAutomation
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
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
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import org.guideagent.core.AdditionalTool
import org.guideagent.ui.ToolActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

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
                    tapDialogChoice(tool.title)
                    // The directory and destination are instances of the same class. A
                    // delayed onResume from the previous Back must not count as navigation.
                    val deadline = SystemClock.elapsedRealtime() + 12_000
                    var opened: ToolActivity? = null
                    while (opened == null && SystemClock.elapsedRealtime() < deadline) {
                        instrumentation.runOnMainSync {
                            opened = ActivityLifecycleMonitorRegistry.getInstance()
                                .getActivitiesInStage(Stage.RESUMED)
                                .filterIsInstance<ToolActivity>()
                                .firstOrNull { !it.isFinishing && it.intent.getStringExtra(ToolActivity.EXTRA_TOOL) != AdditionalTool.HUB.name }
                        }
                        if (opened == null) SystemClock.sleep(80)
                    }
                    val screen = requireNotNull(opened) { "The directory did not open " + tool.title }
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

    @Test fun importedTextCanBeExpandedAndSearchedWithoutOpeningTheCamera() {
        val file = File.createTempFile("reading-", ".txt", instrumentation.targetContext.cacheDir)
        val passage = (1..12).joinToString("\n") { "The garden has $it birds." }
        file.writeText(passage)
        val picker = instrumentation.addMonitor(IntentFilter(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            addDataType("text/plain")
        }, Instrumentation.ActivityResult(Activity.RESULT_OK, Intent().setData(Uri.fromFile(file))), true)
        try {
            open(AdditionalTool.READ).use { screen ->
                screen.onActivity { it.button("Open a local text document").performClick() }
                screen.awaitVisible { it.hasLabel("Read full result") }
                screen.onActivity { host ->
                    host.button("Read full result").performClick()
                    assertTrue(host.hasLabel("Shorten result"))
                    assertTrue(host.hasLabel(passage))
                    host.button("Shorten result").performClick()
                    host.button("Show study tools").performClick()
                    host.button("Read key passages").performClick()
                }
                screen.awaitVisible { host -> host.widgets().filterIsInstance<TextView>()
                    .any { it.isShown && it.text.startsWith("Passage ") && it.text.contains("birds.") } }
                assertEquals(1, picker.hits)
            }
        } finally {
            instrumentation.removeMonitor(picker)
            file.delete()
        }
    }

    @Test fun optionalSectionsExpandAndReturnToThePrimaryAction() {
        for ((tool, section, detail) in listOf(
            Triple(AdditionalTool.COMMUNICATE, "sign training", "Teach a sign phrase"),
            Triple(AdditionalTool.SOUND_TRAINER, "personal sound training", "Teach a personal sound"),
            Triple(AdditionalTool.SOCIAL, "known people", "Known people"),
            Triple(AdditionalTool.SCENE, "scene memory", "Saved sightings"),
            Triple(AdditionalTool.SIGNS, "personal phrase videos", "Personal phrase videos"),
            Triple(AdditionalTool.ROUTE, "local reports and wheelchair motion", "Local accessibility reports")
        )) open(tool).use { screen ->
            screen.onActivity { host ->
                assertFalse(host.hasLabel(detail))
                host.button("Show $section").performClick()
                assertTrue(host.hasLabel(detail))
                host.button("Hide $section").performClick()
                assertFalse(host.hasLabel(detail))
            }
        }
    }

    @Test fun switchingBetweenKioskAndPaymentShowsOnlyTheSelectedTask() {
        open(AdditionalTool.KIOSK).use { screen ->
            screen.onActivity { host ->
                assertTrue(host.hasLabel("Read screen now"))
                assertFalse(host.hasLabel("Payment review"))
                host.button("Switch to payment review").performClick()
                assertFalse(host.hasLabel("Read screen now"))
                assertTrue(host.hasLabel("Payment review"))
                host.button("Practise reviewing payment").performClick()
                assertTrue(host.hasLabel("Enter a valid UPI ID, recipient name and positive rupee amount."))
                host.button("Switch to kiosk scanner").performClick()
                assertTrue(host.hasLabel("Read screen now"))
                assertFalse(host.hasLabel("Payment review"))
            }
        }
    }

    @Test fun aSpokenStoryRequestStartsPlaybackOnceAndCanBePaused() {
        ActivityScenario.launch<ToolActivity>(Intent(instrumentation.targetContext, ToolActivity::class.java)
            .putExtra(ToolActivity.EXTRA_TOOL, AdditionalTool.STORIES.name)
            .putExtra(ToolActivity.EXTRA_REQUEST, "Tell me a story")
            .putExtra(ToolActivity.EXTRA_VOICE_REQUEST, true)).use { screen ->
            screen.awaitVisible { it.hasLabel("Pause story") }
            screen.onActivity {
                it.button("Pause story").performClick()
                assertTrue(it.hasLabel("Play story"))
            }
            screen.recreate()
            screen.onActivity { assertFalse(it.hasLabel("Pause story")) }
        }
    }

    @Test fun explicitSpokenSceneRequestUsesTheEmulatorCameraAndReturnsToIdle() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("runGuideCamera") == "true")
        assumeTrue(Build.HARDWARE.contains("ranchu") || Build.HARDWARE.contains("goldfish"))
        ActivityScenario.launch<ToolActivity>(Intent(instrumentation.targetContext, ToolActivity::class.java)
            .putExtra(ToolActivity.EXTRA_TOOL, AdditionalTool.SCENE.name)
            .putExtra(ToolActivity.EXTRA_REQUEST, "Describe surroundings")
            .putExtra(ToolActivity.EXTRA_VOICE_REQUEST, true)).use { screen ->
            screen.awaitVisible(30_000) { host -> host.widgets().filterIsInstance<TextView>()
                .any { it.isShown && it.text.startsWith("Rear camera snapshot.") } }
            screen.onActivity {
                assertTrue(it.hasLabel("Describe current scene"))
                assertTrue(it.hasLabel("Ask about this scene"))
                it.button("What is closest?").performClick()
            }
            screen.recreate()
            screen.onActivity { assertFalse(it.hasLabel("Cancel scene capture")) }
        }
    }

    private fun ActivityScenario<ToolActivity>.awaitVisible(timeoutMs: Long = 8000, ready: (ToolActivity) -> Boolean) {
        val until = SystemClock.elapsedRealtime() + timeoutMs
        while (SystemClock.elapsedRealtime() < until) {
            var visible = false
            onActivity { visible = ready(it) }
            if (visible) return
            SystemClock.sleep(100)
        }
        error("Expected tool response did not appear in $timeoutMs ms")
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
