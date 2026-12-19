package org.guideagent.modules.registrationhandoff

import android.app.Activity
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.view.autofill.AutofillManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView

/** A standalone synthetic provider in the separate instrumentation APK. It uses only the Android SDK. */
class RegistrationFixtureActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val panel = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        panel.addView(TextView(this).apply { text = "Practice provider registration" })
        fun input(label: String, autofillHint: String, type: Int) = EditText(this).apply {
            id = View.generateViewId()
            hint = label
            inputType = type
            setAutofillHints(autofillHint)
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_YES
            panel.addView(this)
        }
        val name = input("Registration name", View.AUTOFILL_HINT_NAME, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PERSON_NAME)
        input("Registration email", View.AUTOFILL_HINT_EMAIL_ADDRESS, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS)
        input("Registration phone", View.AUTOFILL_HINT_PHONE, InputType.TYPE_CLASS_PHONE)
        panel.addView(Button(this).apply {
            text = "Request practice autofill"
            setOnClickListener {
                name.requestFocus()
                getSystemService(AutofillManager::class.java).requestAutofill(name)
            }
        })
        setContentView(panel)
        name.requestFocus()
        name.postDelayed({ getSystemService(AutofillManager::class.java).requestAutofill(name) }, 1000)
    }
}
