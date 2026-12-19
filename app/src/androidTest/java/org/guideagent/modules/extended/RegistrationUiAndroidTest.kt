package org.guideagent.modules.extended

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.guideagent.core.AdditionalTool
import org.guideagent.ui.ToolActivity
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class RegistrationUiAndroidTest {
    private fun controls(view: View): Sequence<View> = sequence {
        yield(view)
        if (view is ViewGroup) for (i in 0 until view.childCount) yieldAll(controls(view.getChildAt(i)))
    }

    @Test fun hospitalFormReviewsEditsAndWritesOnlyOnPickerConfirmation() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val ctx = instrumentation.targetContext
        val intent = Intent(ctx, ToolActivity::class.java)
            .putExtra(ToolActivity.EXTRA_TOOL, AdditionalTool.HOSPITAL_REGISTRATION.name)
        val file = File.createTempFile("fictional-registration-", ".txt", ctx.cacheDir)
        // Android supplies a picker result pointing to test-owned storage. No provider receives this draft.
        val filter = IntentFilter(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            addDataType("text/plain")
        }
        val result = Instrumentation.ActivityResult(Activity.RESULT_OK, Intent().setData(Uri.fromFile(file)))
        val monitor = instrumentation.addMonitor(filter, result, true)
        try {
            ActivityScenario.launch<ToolActivity>(intent).use { screen ->
                screen.onActivity { host ->
                    fun button(label: String) = controls(host.window.decorView).filterIsInstance<Button>()
                        .first { it.text.toString() == label }
                    fun answer(text: String, next: String) {
                        controls(host.window.decorView).filterIsInstance<EditText>().single().setText(text)
                        assertTrue(button(next).performClick())
                    }
                    answer("Fictional clinic", "Continue")
                    answer("Example Patient", "Continue")
                    button("Skip Department").performClick()
                    button("Skip Callback number").performClick()
                    button("Skip Email address").performClick()
                    button("Edit Patient name").performClick()
                    answer("Fictional Patient", "Review answers")
                    assertTrue(controls(host.window.decorView).filterIsInstance<TextView>()
                        .any { it.text.toString() == "Patient name: Fictional Patient" })
                    assertEquals(0L, file.length())
                    button("Save reviewed copy").performClick()
                }
                var saved = false
                val deadline = SystemClock.elapsedRealtime() + 8_000
                while (!saved && SystemClock.elapsedRealtime() < deadline) {
                    screen.onActivity { host ->
                        saved = controls(host.window.decorView).filterIsInstance<Button>()
                            .any { it.text == "Reviewed copy saved" && !it.isEnabled }
                    }
                    if (!saved) SystemClock.sleep(100)
                }
                assertTrue("The reviewed local copy should finish once", saved)
                assertEquals(1, monitor.hits)
                val text = file.readText()
                assertTrue(text.contains("Patient name: Fictional Patient"))
                assertTrue(text.contains("Hospital or clinic: Fictional clinic"))
                assertFalse(text.contains("Example Patient"))
            }
        } finally {
            instrumentation.removeMonitor(monitor)
            file.delete()
        }
    }
}
