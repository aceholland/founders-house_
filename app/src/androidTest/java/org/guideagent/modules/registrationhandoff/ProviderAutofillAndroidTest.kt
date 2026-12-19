package org.guideagent.modules.registrationhandoff

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.UiAutomation
import android.graphics.Rect
import android.os.Build
import android.os.SystemClock
import android.view.accessibility.AccessibilityNodeInfo
import android.view.autofill.AutofillManager
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ProviderAutofillAndroidTest {
    @Test fun aRealFrameworkSelectionFillsTheReviewedFieldsOfTheExternalPracticeForm() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("runProviderAutofill") == "true")
        assumeTrue(Build.HARDWARE.contains("ranchu") || Build.HARDWARE.contains("goldfish"))
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        assertTrue("Select Guide Agent as the temporary test emulator autofill service",
            context.getSystemService(AutofillManager::class.java).hasEnabledAutofillServices())
        val pkg = instrumentation.context.packageName
        val target = requireNotNull(context.providerIdentity(pkg))
        val now = SystemClock.elapsedRealtime()
        val values = mapOf(ContactField.NAME to "Demo Robin", ContactField.EMAIL to "robin@example.invalid",
            ContactField.PHONE to "5550105")
        assertTrue(RegistrationHandoff.grant.arm(target, values, now, now + 120_000))
        val automation = instrumentation.uiAutomation
        val oldFlags = automation.serviceInfo.flags
        automation.serviceInfo = automation.serviceInfo.apply {
            flags = flags or AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
        }
        try {
            val component = "$pkg/org.guideagent.modules.registrationhandoff.RegistrationFixtureActivity"
            automation.shell("am start -W -n $component")
            val suggestion = automation.waitFor("Guide Agent · Fill") ?: run {
                val request = requireNotNull(automation.waitFor("Request practice autofill")) { "Practice form unavailable" }
                automation.tap(request)
                requireNotNull(automation.waitFor("Guide Agent · Fill")) { "Android did not display the locked dataset" }
            }
            automation.tap(suggestion)
            for (value in values.values) {
                assertNotNull("The provider form should contain the synthetic $value", automation.waitFor(value))
            }
            assertNull(RegistrationHandoff.grant.offer(target, SystemClock.elapsedRealtime()))
        } finally {
            RegistrationHandoff.cancel()
            automation.shell("input keyevent KEYCODE_BACK")
            automation.serviceInfo = automation.serviceInfo.apply { flags = oldFlags }
        }
    }

    private fun UiAutomation.waitFor(label: String): AccessibilityNodeInfo? {
        val until = SystemClock.elapsedRealtime() + 6500
        while (SystemClock.elapsedRealtime() < until) {
            for (window in windows) {
                val found = window.root?.findAccessibilityNodeInfosByText(label)
                    ?.firstOrNull { it.isVisibleToUser && it.text?.toString()?.contains(label) == true }
                if (found != null) return found
            }
            SystemClock.sleep(120)
        }
        return null
    }

    private fun UiAutomation.tap(node: AccessibilityNodeInfo) {
        val bounds = Rect()
        node.getBoundsInScreen(bounds)
        check(!bounds.isEmpty)
        shell("input tap ${bounds.centerX()} ${bounds.centerY()}")
    }

    private fun UiAutomation.shell(command: String) {
        val descriptor = executeShellCommand(command)
        android.os.ParcelFileDescriptor.AutoCloseInputStream(descriptor).use { it.readBytes() }
    }
}
