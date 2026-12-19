package org.guideagent.modules.registrationhandoff

import android.app.Activity
import android.app.PendingIntent
import android.app.assist.AssistStructure
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.SystemClock
import android.service.autofill.AutofillService
import android.service.autofill.Dataset
import android.service.autofill.FillCallback
import android.service.autofill.FillRequest
import android.service.autofill.FillResponse
import android.service.autofill.SaveCallback
import android.service.autofill.SaveRequest
import android.text.InputType
import android.view.View
import android.view.autofill.AutofillId
import android.view.autofill.AutofillManager
import android.view.autofill.AutofillValue
import android.widget.RemoteViews
import java.util.UUID

@Suppress("DEPRECATION") // API 26 dataset presentation is available on every supported device.
class RegistrationAutofillService : AutofillService() {
    override fun onFillRequest(request: FillRequest, cancellationSignal: CancellationSignal, callback: FillCallback) {
        val response = runCatching {
            val now = SystemClock.elapsedRealtime()
            val pendingPackage = RegistrationHandoff.grant.activePackage(now) ?: return@runCatching null
            val structure = request.fillContexts.lastOrNull()?.structure ?: return@runCatching null
            val component = structure.activityComponent ?: return@runCatching null
            if (pendingPackage != component.packageName || cancellationSignal.isCanceled) return@runCatching null
            if (credentialOrPaymentIdentifier(component.shortClassName.substringAfterLast('.'))) return@runCatching null
            val target = providerIdentity(pendingPackage) ?: return@runCatching null
            val offer = RegistrationHandoff.grant.offer(target, now) ?: return@runCatching null
            val ids = eligibleIds(structure, offer.fields)
            if (ids.isEmpty()) return@runCatching null
            val label = "Guide Agent · Fill " + ids.keys.joinToString { it.label }
            val dataset = Dataset.Builder(presentation(this, label))
            val action = Intent(this, ApplyRegistrationActivity::class.java)
                .setData(Uri.fromParts("guide-registration", UUID.randomUUID().toString(), null))
                .putExtra("grant", offer.token).putExtra("target", pendingPackage)
            for ((field, id) in ids) {
                action.putExtra(field.name, id)
                dataset.setValue(id, null as AutofillValue?)
            }
            val sender = PendingIntent.getActivity(this, 0, action,
                PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE)
            dataset.setAuthentication(sender.intentSender)
            FillResponse.Builder().addDataset(dataset.build()).build()
        }.getOrNull()
        if (!cancellationSignal.isCanceled) callback.onSuccess(response)
    }

    override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) { callback.onSuccess() }

    private fun eligibleIds(structure: AssistStructure, allowed: Set<ContactField>): Map<ContactField, AutofillId> {
        if (structure.windowNodeCount !in 1..12) return emptyMap()
        val nodes = ArrayDeque<AssistStructure.ViewNode>()
        repeat(structure.windowNodeCount) { nodes.add(structure.getWindowNodeAt(it).rootViewNode) }
        val matches = mutableMapOf<ContactField, MutableList<AutofillId>>()
        var focused: AutofillId? = null
        var visited = 0
        while (nodes.isNotEmpty()) {
            val node = nodes.removeFirst()
            if (++visited + nodes.size + node.childCount > 2500) return emptyMap()
            if (node.visibility != View.VISIBLE || !node.isEnabled) continue
            val viewClass = node.className.orEmpty()
            if (viewClass.contains("WebView", ignoreCase = true) || node.webDomain != null || node.htmlInfo != null) return emptyMap()
            repeat(node.childCount) { nodes.add(node.getChildAt(it)) }
            if (node.autofillType != View.AUTOFILL_TYPE_TEXT) continue
            val hints = node.autofillHints?.toList().orEmpty()
            val identity = node.idEntry.orEmpty()
            val placeholder = node.hint.orEmpty()
            if (passwordInput(node.inputType) || credentialOrPaymentIdentifier(identity) || credentialOrPaymentIdentifier(placeholder) ||
                hints.any(::credentialOrPaymentIdentifier)) return emptyMap()
            if (!viewClass.endsWith("EditText") || sensitiveFieldIdentifier(identity) || sensitiveFieldIdentifier(placeholder)) continue
            val kind = contactField(hints)?.takeIf { it in allowed } ?: continue
            val id = node.autofillId ?: continue
            matches.getOrPut(kind) { mutableListOf() }.add(id)
            if (node.isFocused) focused = id
        }
        // A unique full-name field gives a contact-form anchor. Duplicate recipient fields are ambiguous.
        if (matches[ContactField.NAME]?.size != 1 || matches.values.any { it.size != 1 }) return emptyMap()
        val ids = matches.mapValues { it.value.single() }
        return if (focused in ids.values) ids else emptyMap()
    }
}

internal fun passwordInput(inputType: Int): Boolean {
    val variation = inputType and InputType.TYPE_MASK_VARIATION
    return when (inputType and InputType.TYPE_MASK_CLASS) {
        InputType.TYPE_CLASS_TEXT -> variation == InputType.TYPE_TEXT_VARIATION_PASSWORD ||
            variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD || variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD
        InputType.TYPE_CLASS_NUMBER -> variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD
        else -> false
    }
}

private fun presentation(context: Context, message: String) =
    RemoteViews(context.packageName, android.R.layout.simple_list_item_1).apply {
        setTextViewText(android.R.id.text1, message)
    }

/** Only Android's immutable pending intent from the locked suggestion can open this non-exported activity. */
@Suppress("DEPRECATION")
class ApplyRegistrationActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setResult(RESULT_CANCELED)
        val pkg = intent.getStringExtra("target")
        val token = intent.getStringExtra("grant")
        if (pkg != null && token != null) {
            val target = providerIdentity(pkg)
            val values = target?.let { RegistrationHandoff.grant.redeem(token, it, SystemClock.elapsedRealtime()) }
            if (values != null) {
                val result = Dataset.Builder(presentation(this, "Reviewed registration details"))
                var filled = false
                for ((field, value) in values) {
                    val id = intent.getParcelableExtra<AutofillId>(field.name) ?: continue
                    result.setValue(id, AutofillValue.forText(value))
                    filled = true
                }
                if (filled) {
                    val answer = Intent().putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, result.build())
                    if (Build.VERSION.SDK_INT >= 31) {
                        answer.putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT_EPHEMERAL_DATASET, true)
                    }
                    setResult(RESULT_OK, answer)
                }
            }
        }
        finish()
    }
}
