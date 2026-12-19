package org.guideagent.modules.extended

import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.text.InputType
import android.view.View
import android.widget.LinearLayout
import org.guideagent.core.AdditionalTool
import org.guideagent.core.Priority
import org.guideagent.core.TrustedContact
import org.guideagent.ui.ToolActivity

internal fun buildTrustedContactPanel(host: ToolActivity): LinearLayout {
    val ui = host.ui
    val store = host.runtime.trustedContact
    val root = ui.column()
    val current = ui.label("", 20, ui.primary, heading = true)
    val contact = runCatching { store.load() }.getOrNull()
    val name = textField(host, "Contact name").apply { setText(contact?.name.orEmpty()) }
    val phone = textField(host, "Phone number, including country code if needed").apply {
        inputType = InputType.TYPE_CLASS_PHONE
        setText(contact?.phone.orEmpty())
    }
    val actions = ui.column().apply {
        addView(ui.button("Prepare a help call", true) { prepareContactHandoff(host, message = false) })
        addView(ui.button("Prepare a help message", false) { prepareContactHandoff(host, message = true) })
        addView(ui.label("Confirm the call or send the draft in your phone app. Both need a connection.", 17, ui.secondary))
    }
    val remove = ui.button("Remove trusted contact", false) {}
    fun refresh(saved: TrustedContact?) {
        current.text = saved?.let { "Trusted contact: ${it.name}" } ?: "No trusted contact saved."
        remove.visibility = if (saved == null) View.GONE else View.VISIBLE
        actions.visibility = remove.visibility
    }
    refresh(contact)
    val settings = ui.card(ui.roseLight)
    settings.addView(name)
    settings.addView(ui.button("Dictate contact name", false) {
        host.listenTranscript { name.setText(it) }
    })
    settings.addView(phone)
    settings.addView(ui.button("Dictate phone number", false) {
        host.listenTranscript { transcript ->
            val number = spokenValue(RegistrationField.PHONE, transcript)
            if (TrustedContact.parse("Contact", number) == null) {
                host.status("Say 7 to 15 digits one at a time or enter the number.")
            } else {
                phone.setText(number)
                host.status("Check the number before saving.")
                host.bringIntoView(phone)
            }
        }
    })
    settings.addView(ui.button("Save trusted contact", true) {
        val updated = TrustedContact.parse(name.text.toString(), phone.text.toString())
        if (updated == null) {
            host.status("Enter a name and a valid phone number of 7 to 15 digits.")
            return@button
        }
        if (runCatching { store.save(updated) }.isSuccess) {
            refresh(updated)
            host.status("Trusted contact saved locally.")
            host.bringIntoView(current)
        } else host.status("Could not save the trusted contact.")
    })
    remove.setOnClickListener {
        AlertDialog.Builder(host).setTitle("Remove the saved contact?")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Remove") { _, _ ->
                if (runCatching { store.clear() }.isSuccess) {
                    name.setText("")
                    phone.setText("")
                    refresh(null)
                    host.status("Trusted contact removed.")
                } else host.status("Could not remove the trusted contact.")
            }.show()
    }
    settings.addView(remove)
    root.addView(current)
    root.addView(actions)
    ui.addBlock(root, settings)
    return root
}

internal fun prepareContactHandoff(host: ToolActivity, message: Boolean, fromVoice: Boolean = false) {
    if (host.runtime.feedback.current?.priority == Priority.DANGER) {
        host.status("The current hazard alert has priority.")
        return
    }
    val contact = runCatching { host.runtime.trustedContact.load() }.getOrNull()
    if (contact == null) {
        if (fromVoice) {
            host.launchVerifiedWorkflow(AdditionalTool.CONTACT, "open trusted contact")
        } else host.status("Save a trusted contact before preparing a call or message.")
        return
    }
    val intent = if (message) {
        Intent(Intent.ACTION_SENDTO, Uri.fromParts("smsto", contact.phone, null))
            .putExtra("sms_body", "I could use some assistance. Please contact me.")
    } else {
        Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", contact.phone, null))
    }
    try {
        host.startActivity(intent)
    } catch (_: ActivityNotFoundException) {
        host.status("No compatible phone or messaging app is available.")
    }
}
