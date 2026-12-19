package org.guideagent.modules.extended

import android.content.Intent
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.TextView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.guideagent.core.AdditionalTool
import org.guideagent.ui.ToolActivity
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class OfflineDemoUiTest {
    private fun views(view: View): Sequence<View> = sequence {
        yield(view)
        if (view is ViewGroup) for (i in 0 until view.childCount) yieldAll(views(view.getChildAt(i)))
    }
    private fun open(tool: AdditionalTool): ActivityScenario<ToolActivity> {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        return ActivityScenario.launch(Intent(ctx, ToolActivity::class.java).putExtra(ToolActivity.EXTRA_TOOL, tool.name))
    }

    @Test fun classroomExampleActuallyPlaysTheLessonAndMatchingSignerVideo() {
        open(AdditionalTool.SIGNS).use { screen ->
            screen.onActivity { host ->
                val button = views(host.window.decorView).filterIsInstance<Button>().first { it.text == "Open classroom practice video" }
                button.requestFocusFromTouch()
                button.performClick()
            }
            val until = SystemClock.elapsedRealtime() + 18_000
            var played = false
            while (!played && SystemClock.elapsedRealtime() < until) {
                screen.onActivity { host ->
                    val players = views(host.window.decorView).filterIsInstance<LocalMediaView>().filter { it.ready }.toList()
                    played = players.any { it.durationMs in 19_500..20_500 && it.positionMs > 100 } &&
                        players.any { it.durationMs in 300..12_000 && it.positionMs > 0 }
                }
                if (!played) SystemClock.sleep(150)
            }
            assertTrue("Expected the bundled lesson and a signed vocabulary clip to both decode and advance", played)
        }
    }

    @Test fun routeScreenOpensBundledMapAndDisplaysAttribution() {
        open(AdditionalTool.ROUTE).use { screen ->
            val until = SystemClock.elapsedRealtime() + 8_000
            var opened = false
            while (!opened && SystemClock.elapsedRealtime() < until) {
                screen.onActivity { host ->
                    val widgets = views(host.window.decorView).filterIsInstance<TextView>().toList()
                    opened = widgets.any { it.text.contains("Map © OpenStreetMap contributors") }
                    if (!opened) widgets.filterIsInstance<Button>().first { it.text == "Open Bengaluru practice map" }
                        .takeIf { it.isEnabled }?.performClick()
                }
                if (!opened) SystemClock.sleep(200)
            }
            assertTrue("Offline map should open through the route planner", opened)
        }
    }
}
