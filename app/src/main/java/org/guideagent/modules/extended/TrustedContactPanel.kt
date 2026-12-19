package org.guideagent.modules.extended

import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.text.InputType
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
    fun refresh(saved: TrustedContact?) {
        current.text = saved?.let { "Trusted contact: ${it.name}" } ?: "No trusted contact saved."
    }
    refresh(contact)
    val settings = ui.card(ui.roseLight)
    settings.addView(current)
    settings.addView(name)
    settings.addView(ui.button("Dictate contact name", false) {
        host.listenTranscript { name.setText(it) }
    })
    settings.addView(phone)
    settings.addView(ui.button("Save trusted contact", true) {
        val updated = TrustedContact.parse(name.text.toString(), phone.text.toString())
        if (updated == null) {
            host.status("Enter a name and a valid phone number of 7 to 15 digits.")
            return@button
        }
        if (runCatching { store.save(updated) }.isSuccess) {
            refresh(updated)
            host.status("Trusted contact saved locally.")
        } else host.status("Could not save the trusted contact.")
    })
    settings.addView(ui.button("Remove trusted contact", false) {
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
    })
    ui.addBlock(root, settings)
    root.addView(ui.button("Prepare a help call", true) { prepareContactHandoff(host, message = false) })
    root.addView(ui.button("Prepare a help message", false) { prepareContactHandoff(host, message = true) })
    root.addView(ui.label("Your phone or messaging app opens with the saved contact. You confirm the call or send the draft there. Calls and messages need a suitable connection.", 17, ui.secondary))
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
