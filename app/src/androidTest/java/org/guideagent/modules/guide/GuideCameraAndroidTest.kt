package org.guideagent.modules.guide

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.TextView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.guideagent.core.AgentRuntime
import org.guideagent.ui.MainActivity
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class GuideCameraAndroidTest {
    @Test fun guideCardProcessesACameraFrameAndStopsFromTheHomeScreen() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("runGuideCamera") == "true")
        assumeTrue(Build.HARDWARE.contains("ranchu") || Build.HARDWARE.contains("goldfish"))
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        assertEquals("Grant CAMERA on the dedicated emulator before running this check.",
            PackageManager.PERMISSION_GRANTED, context.checkSelfPermission(Manifest.permission.CAMERA))
        val store = AgentRuntime.get(context).store
        val acceptedBefore = store.introductionAccepted
        val personalizedBefore = store.personalizationCompleted
        try {
            ActivityScenario.launch(MainActivity::class.java).use { screen ->
                screen.onActivity { home ->
                    home.button("I understand — continue")?.performClick()
                    home.button("Use all tools with current settings")?.performClick()
                    requireNotNull(home.button("Modes & settings")).performClick()
                    requireNotNull(home.button("Guide. Obstacles and distance")).performClick()
                }

                // These labels are published only after the detector has processed a camera image.
                val frameStatus = Regex("""^(?:Camera-only Guide · \d+ ms|Guide · \d+ processed fps · \d+ ms) ·""")
                val until = SystemClock.elapsedRealtime() + 60_000L
                var processed: String? = null
                while (processed == null && SystemClock.elapsedRealtime() < until) {
                    screen.onActivity { home ->
                        val labels = home.widgets().filterIsInstance<TextView>().filter { it.isShown }
                            .map { it.text.toString() }.toList()
                        if (labels.any { it.startsWith("Mode: Guide") }) {
                            processed = labels.firstNotNullOfOrNull { frameStatus.find(it)?.value }
                        }
                    }
                    if (processed == null) SystemClock.sleep(200)
                }
                assertNotNull("Guide did not show a processed-frame status within 60 seconds.", processed)
                Log.i("GuideCameraTest", "Observed frame: $processed")
                screen.onActivity { home ->
                    requireNotNull(home.button("Stop")).performClick()
                    val labels = home.widgets().filterIsInstance<TextView>().filter { it.isShown }
                        .map { it.text.toString() }.toList()
                    assertTrue("The mode indicator should report paused.", "Mode: Paused" in labels)
                    assertTrue("The sensor status should confirm stop.", "Paused. Camera and microphone off." in labels)
                }
            }
        } finally {
            if (store.introductionAccepted != acceptedBefore) store.introductionAccepted = acceptedBefore
            if (store.personalizationCompleted != personalizedBefore) store.personalizationCompleted = personalizedBefore
        }
    }

    private fun MainActivity.widgets(root: View = window.decorView): Sequence<View> = sequence {
        yield(root)
        if (root is ViewGroup) for (index in 0 until root.childCount) yieldAll(widgets(root.getChildAt(index)))
    }

    private fun MainActivity.button(label: String): Button? = widgets().filterIsInstance<Button>()
        .firstOrNull { it.isShown && (it.text.toString() == label || it.contentDescription?.toString() == label) }
}
