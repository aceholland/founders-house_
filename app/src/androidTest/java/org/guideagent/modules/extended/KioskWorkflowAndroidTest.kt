package org.guideagent.modules.extended

import android.Manifest
import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.net.Uri
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.Spinner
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
import java.io.FileInputStream

@RunWith(AndroidJUnit4::class)
class KioskWorkflowAndroidTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext

    private fun controls(view: View): Sequence<View> = sequence {
        yield(view)
        if (view is ViewGroup) for (i in 0 until view.childCount) yieldAll(controls(view.getChildAt(i)))
    }

    private fun Activity.button(text: String) =
        controls(window.decorView).filterIsInstance<Button>().first { it.text.toString() == text }

    private fun open(request: String) = ActivityScenario.launch<ToolActivity>(Intent(context, ToolActivity::class.java)
        .putExtra(ToolActivity.EXTRA_TOOL, AdditionalTool.KIOSK.name).putExtra(ToolActivity.EXTRA_REQUEST, request))

    @Test fun generatedHospitalKioskImageLocatesPatientRegistrationAndOpensHospitalForm() {
        val file = File.createTempFile("fictional-kiosk-", ".png", context.cacheDir)
        val image = Bitmap.createBitmap(1400, 900, Bitmap.Config.ARGB_8888)
        try {
            val surface = Canvas(image)
            surface.drawColor(Color.WHITE)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.BLACK
                typeface = Typeface.create("sans-serif", Typeface.NORMAL)
                textSize = 50f
            }
            surface.drawText("Fictional hospital", 65f, 140f, paint)
            surface.drawText("Patient registration", 840f, 450f, paint)
            surface.drawText("Information desk", 65f, 740f, paint)
            file.outputStream().use { check(image.compress(Bitmap.CompressFormat.PNG, 100, it)) }
        } finally { image.recycle() }
        val picker = instrumentation.addMonitor(IntentFilter(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            addDataType("image/*")
        }, Instrumentation.ActivityResult(Activity.RESULT_OK, Intent().setData(Uri.fromFile(file))), true)
        try {
            if (context.checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                instrumentation.uiAutomation.executeShellCommand("pm grant ${context.packageName} android.permission.CAMERA").use {
                    FileInputStream(it.fileDescriptor).readBytes()
                }
                assertEquals(PackageManager.PERMISSION_GRANTED, context.checkSelfPermission(Manifest.permission.CAMERA))
            }
            open("kiosk help").use { screen ->
                screen.onActivity { host ->
                    controls(host.window.decorView).filterIsInstance<Spinner>()
                        .first { it.contentDescription == "OCR language" }.setSelection(0)
                    host.button("Find hospital check-in on kiosk").performClick()
                    // Replace the pending live capture with the selected test image before the first frame is read.
                    host.button("Read a selected image").performClick()
                }
                var located = false
                val deadline = SystemClock.elapsedRealtime() + 30_000
                while (!located && SystemClock.elapsedRealtime() < deadline) {
                    screen.onActivity { host ->
                        located = controls(host.window.decorView).filterIsInstance<TextView>().any {
                            val text = it.text.toString()
                            it.isShown && text.contains("selected image shows") && text.contains("Patient registration", true) &&
                                text.contains("middle right")
                        }
                    }
                    if (!located) SystemClock.sleep(100)
                }
                assertEquals(1, picker.hits)
                assertTrue("The OCR result should locate the generated registration label in the middle right", located)
                val opened = instrumentation.addMonitor(ToolActivity::class.java.name, null, false)
                try {
                    screen.onActivity { it.button("Open hospital registration form on this phone").performClick() }
                    val registration = requireNotNull(instrumentation.waitForMonitorWithTimeout(opened, 8000)) {
                        "Expected the registration activity"
                    }
                    instrumentation.runOnMainSync {
                        try {
                            assertEquals(AdditionalTool.HOSPITAL_REGISTRATION.name, registration.intent.getStringExtra(ToolActivity.EXTRA_TOOL))
                            assertTrue(controls(registration.window.decorView).filterIsInstance<EditText>().any { it.isShown })
                        } finally { registration.finish() }
                    }
                } finally { instrumentation.removeMonitor(opened) }
            }
        } finally {
            instrumentation.removeMonitor(picker)
            file.delete()
        }
    }

    @Test fun fictionalPaymentCanBeReviewedAndEditingInvalidatesTheOldSummary() {
        open("prepare payment").use { screen ->
            screen.onActivity { host ->
                fun field(label: String) = controls(host.window.decorView).filterIsInstance<EditText>()
                    .first { it.contentDescription == label }
                field("Recipient UPI ID").setText("fictional@demo")
                field("Recipient name").setText("Fictional Desk")
                val amount = field("Amount in rupees").apply { setText("32.50") }
                host.button("Practise reviewing payment").performClick()
                val summary = controls(host.window.decorView).filterIsInstance<TextView>().first {
                    it.text.startsWith("Practice payment review.")
                }
                assertTrue(summary.isShown)
                assertTrue(summary.text.contains("Fictional Desk") && summary.text.contains("fictional@demo"))
                assertTrue(summary.text.contains("32.50 rupees"))
                amount.setText("42")
                assertEquals(View.GONE, summary.visibility)
                host.button("Practise reviewing payment").performClick()
                assertTrue(summary.isShown && summary.text.contains("42.00 rupees"))
                assertFalse(summary.text.contains("32.50"))
            }
        }
    }
}
