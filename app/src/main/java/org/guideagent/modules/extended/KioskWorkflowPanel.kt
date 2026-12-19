package org.guideagent.modules.extended

import android.app.AlertDialog
import android.content.Intent
import android.os.SystemClock
import android.view.View
import org.guideagent.core.AdditionalTool
import org.guideagent.ui.ToolActivity

internal class KioskWorkflowPanel(
    private val host: ToolActivity,
    private val payment: KioskPaymentForm,
    private val capture: () -> Unit,
    private val cancelCapture: () -> Unit
) {
    private val ui = host.ui
    private var goal: KioskGoal? = null
    val active: Boolean get() = goal != null
    private var requestedLabel: String? = null
    private var paymentOffer: PaymentReview? = null
    private var offerDeadline = 0L
    private val choices = ui.column()
    private val session = ui.column().apply { visibility = View.GONE }
    private val heading = ui.label("", 22, ui.primary, true)
    private val guidance = ui.label("", 19, ui.primary).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val nextLabel = textField(host, "Label on the next screen")
    private val continueButton = ui.button("Open form", true, ::continueInApp)
    private val useDetails = ui.button("Review payment details from scan", false, ::reviewOffer).apply { visibility = View.GONE }
    val view = ui.card().apply {
        addView(ui.label("Guided kiosk tasks", 23, ui.primary, true))
        addView(ui.label("Point the camera at the kiosk and choose a task. Guide Agent reads one screen at a time.", 17, ui.primary))
        for (option in KioskGoal.entries) {
            choices.addView(ui.button("Find ${option.title.lowercase()} on kiosk", false) { start(option) })
        }
        addView(choices)
        session.addView(heading)
        session.addView(guidance)
        session.addView(ui.button("Read this kiosk screen again", false, capture))
        session.addView(nextLabel)
        session.addView(ui.button("Find label on new screen", false) { captureLabel(nextLabel.text.toString()) })
        session.addView(ui.button("Dictate next label and scan", false) {
            host.listenTranscript { text -> nextLabel.setText(text); captureLabel(text) }
        })
        session.addView(useDetails)
        session.addView(continueButton)
        session.addView(ui.button("End guided kiosk task", false) {
            cancelCapture()
            clearReading()
            requestedLabel = null
            goal = null
            nextLabel.text.clear()
            heading.text = ""
            choices.visibility = View.VISIBLE
            session.visibility = View.GONE
            host.status("Kiosk task ended.")
        })
        addView(session)
    }

    private fun start(selected: KioskGoal) {
        goal = selected
        requestedLabel = null
        heading.text = selected.title
        continueButton.text = when (selected) {
            KioskGoal.HOSPITAL -> "Open hospital registration form on this phone"
            KioskGoal.CLIENT -> "Open client registration form on this phone"
            KioskGoal.PAYMENT -> "Open payment review on this phone"
        }
        choices.visibility = View.GONE
        session.visibility = View.VISIBLE
        capture()
    }

    private fun captureLabel(text: String) {
        val label = text.trim()
        if (label.isEmpty() || label.length > 80) {
            host.status("Enter or dictate a label of up to 80 characters.")
            return
        }
        requestedLabel = label
        capture()
    }

    fun clearReading() {
        paymentOffer = null
        offerDeadline = 0L
        useDetails.visibility = View.GONE
        guidance.text = ""
    }

    fun onReading(lines: List<OcrLine>, fromCamera: Boolean): Boolean {
        val active = goal ?: return false
        clearReading()
        val label = requestedLabel
        val match = if (label == null) findKioskEntry(active, lines) else findKioskTarget(label, lines)
        val source = if (fromCamera) "captured screen" else "selected image"
        val message = when (match) {
            is KioskTarget.Located -> {
                val location = ocrPosition(match.line.x, match.line.y)
                "The $source shows “${match.line.text}”, $location. Verify the control on the kiosk. After the screen changes, enter or dictate the next label."
            }
            is KioskTarget.Ambiguous -> "Several labels match. Enter the precise wording on the kiosk and scan again."
            KioskTarget.Uncertain -> "The label is unclear. Steady the camera and read the screen again."
            KioskTarget.Missing -> "Could not find ${label ?: active.title.lowercase()} on the $source. Enter the label shown or continue on this phone."
        }
        if (active == KioskGoal.PAYMENT && fromCamera) {
            paymentOffer = paymentFromKiosk(lines)
            if (paymentOffer != null) {
                offerDeadline = SystemClock.elapsedRealtime() + 30_000L
                useDetails.visibility = View.VISIBLE
            }
        }
        guidance.text = if (paymentOffer == null) message else "$message A recipient, UPI ID and rupee amount are available for review."
        host.result(guidance.text.toString())
        host.bringIntoView(guidance)
        return true
    }

    private fun continueInApp() {
        when (goal) {
            KioskGoal.HOSPITAL, KioskGoal.CLIENT -> {
                val tool = if (goal == KioskGoal.HOSPITAL) AdditionalTool.HOSPITAL_REGISTRATION else AdditionalTool.CLIENT_REGISTRATION
                host.startActivity(Intent(host, ToolActivity::class.java).putExtra(ToolActivity.EXTRA_TOOL, tool.name))
            }
            KioskGoal.PAYMENT -> {
                cancelCapture()
                clearReading()
                payment.open(null)
            }
            null -> Unit
        }
    }

    private fun reviewOffer() {
        val proposal = paymentOffer ?: return
        fun fresh() = paymentOffer === proposal && SystemClock.elapsedRealtime() < offerDeadline
        fun expired() {
            clearReading()
            host.status("The kiosk scan expired. Read the current payment screen again.")
        }
        if (!fresh()) { expired(); return }
        val summary = "Recipient ${proposal.name}\nUPI ID ${proposal.address}\nAmount ${proposal.amount} rupees"
        AlertDialog.Builder(host).setTitle("Copy these details to payment review?")
            .setMessage("$summary\n\nCompare with the kiosk and the intended recipient before continuing.")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Use in review") { _, _ ->
                if (!fresh()) expired() else {
                    clearReading()
                    payment.open(proposal)
                }
            }.show()
    }
}
