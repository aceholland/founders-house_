package org.guideagent.modules.extended

import android.Manifest
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.SystemClock
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.Spinner
import org.guideagent.ui.ToolActivity
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

internal fun buildReadPanel(host: ToolActivity): LinearLayout = buildTextScanner(host, false)

internal fun buildKioskPanel(host: ToolActivity): LinearLayout = host.ui.column().apply {
    addView(buildTextScanner(host, true))
    addView(buildPaymentPanel(host))
}

private fun buildTextScanner(host: ToolActivity, kiosk: Boolean): LinearLayout {
    val ui = host.ui
    val root = ui.column()
    val preview = ImageView(host).apply {
        scaleType = ImageView.ScaleType.FIT_CENTER
        background = ui.surface(ui.neutral, ui.border)
        contentDescription = "Live camera preview in memory"
    }
    root.addView(preview, LinearLayout.LayoutParams(-1, ui.dp(220)))
    root.addView(ui.label("Reading language", 19, ui.primary, true))
    val languageNames = listOf("English", "Hindi", "English and Hindi")
    val codes = listOf("eng", "hin", "eng+hin")
    val language = Spinner(host).apply {
        adapter = ArrayAdapter(host, android.R.layout.simple_spinner_dropdown_item, languageNames)
        minimumHeight = ui.dp(56)
        contentDescription = "OCR language"
        setSelection(if (host.runtime.profile.language.startsWith("hi")) 2 else 0)
    }
    root.addView(language)
    val handwriting = ui.checkBox("Handwritten notes (experimental)", false)
    if (!kiosk) root.addView(handwriting)
    val extracted = textField(host, "Recognized text. You can edit it.", multiline = true)
    val confidence = ui.label("Capture a page or screen to read it.", 17, ui.secondary)
    val generation = AtomicInteger()
    val capture = AtomicBoolean(false)
    var running = false
    val corrections = OcrCorrections(host)
    val reader = OfflineTextReader(host)

    fun displayReading(reading: Result<OcrReading>) {
        reading.fold({ value ->
            val text = if (kiosk) value.text else corrections.apply(value.text)
            extracted.setText(text)
            confidence.text = host.getString(org.guideagent.R.string.ocr_confidence, value.confidence)
            val message = if (text.isBlank()) "No readable text found. Adjust the camera and try again."
                else if (kiosk) {
                    val positioned = value.lines.filter { it.confidence >= 35f }.joinToString("\n") {
                        "${ocrPosition(it.x, it.y)}: ${it.text}"
                    }
                    if (positioned.isBlank()) text else positioned
                } else text
            host.result(message)
            if (value.confidence < 55 && text.isNotBlank()) {
                host.status("Low confidence. Verify the recognized text before relying on it.")
            }
        }, {
            host.status("Text recognition failed. Try another capture or check available storage.")
        })
    }

    fun startCamera(captureImmediately: Boolean = false) {
        host.withPermission(Manifest.permission.CAMERA) {
            val token = generation.incrementAndGet()
            running = true
            capture.set(captureImmediately)
            val readyAt = SystemClock.uptimeMillis() + 900L
            val selectedLanguage = codes[language.selectedItemPosition.coerceIn(codes.indices)]
            val isHandwritten = handwriting.isChecked
            host.clearResult()
            host.status("Point the rear camera towards the text, then capture.")
            host.startCamera(front = false, maxSide = 1440, intervalMs = 250, preview = preview) frame@{ bitmap, now ->
                if (generation.get() != token || now < readyAt || !capture.compareAndSet(true, false)) return@frame
                host.status("Reading on-device…")
                val reading = runCatching { reader.read(bitmap, selectedLanguage, isHandwritten) }
                host.runOnUiThread {
                    if (generation.get() != token || host.isFinishing) return@runOnUiThread
                    running = false
                    host.stopCamera()
                    displayReading(reading)
                }
            }
        }
    }

    root.addView(ui.button("Start camera", true) {
        capture.set(false)
        startCamera()
    })
    root.addView(ui.button(if (kiosk) "Read screen now" else "Capture and read", true) {
        if (!running || !host.cameraRunning()) startCamera(captureImmediately = true)
        else {
            capture.set(true)
            host.status("Capturing the next camera frame.")
        }
    })
    root.addView(ui.button("Stop camera", false) {
        generation.incrementAndGet()
        capture.set(false)
        running = false
        host.stopCamera()
        host.status("Camera stopped.")
    })
    root.addView(ui.button("Read a selected image", false) {
        generation.incrementAndGet()
        capture.set(false)
        running = false
        host.stopCamera()
        host.pickDocument("image/*") { uri ->
            val token = generation.incrementAndGet()
            val selectedLanguage = codes[language.selectedItemPosition.coerceIn(codes.indices)]
            val isHandwritten = handwriting.isChecked
            host.clearResult()
            host.status("Reading the local image…")
            Thread({
                val reading = runCatching {
                    val image = loadOcrImage(host, uri)
                    try { reader.read(image, selectedLanguage, isHandwritten) }
                    finally { image.recycle() }
                }
                host.runOnUiThread {
                    if (generation.get() == token && !host.isFinishing && !host.isDestroyed) displayReading(reading)
                }
            }, "GuideImageOCR").start()
        }
    })
    root.addView(confidence)
    root.addView(extracted)
    root.addView(ui.button("Read text aloud", false) {
        val text = extracted.text.toString().trim()
        if (text.isBlank()) host.status("Capture or enter text first.") else host.speak(text)
    })
    root.addView(ui.button("Correct by voice", false) {
        generation.incrementAndGet()
        capture.set(false)
        running = false
        host.listenTranscript { text -> extracted.setText(text) }
    })
    if (!kiosk) {
        root.addView(ui.button("Save edited text to assistant history", false) {
            val text = extracted.text.toString().trim()
            if (text.isBlank()) host.status("There is no text to save.")
            else host.result(text, speak = false, saveToHistory = true)
        })
        val correctionCard = ui.card(ui.roseLight)
        correctionCard.addView(ui.label("Remember a correction", 21, ui.primary, true))
        correctionCard.addView(ui.label("Save a text substitution for a repeated OCR error.", 16, ui.secondary))
        val mistaken = textField(host, "Misread word or phrase")
        val corrected = textField(host, "Correct word or phrase")
        correctionCard.addView(mistaken)
        correctionCard.addView(corrected)
        correctionCard.addView(ui.button("Save correction", true) {
            if (corrections.save(mistaken.text.toString(), corrected.text.toString())) {
                extracted.setText(corrections.apply(extracted.text.toString()))
                host.status("Correction saved locally.")
            } else host.status("Enter a correction of 80 characters or fewer.")
        })
        correctionCard.addView(ui.button("Clear saved corrections", false) {
            AlertDialog.Builder(host).setMessage("Delete the saved word corrections?")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Clear") { _, _ -> corrections.clear(); host.status("Corrections cleared.") }
                .show()
        })
        ui.addBlock(root, correctionCard)
    }
    host.addCleanup {
        generation.incrementAndGet()
        capture.set(false)
        running = false
    }
    return root
}

private fun loadOcrImage(host: ToolActivity, uri: Uri): Bitmap {
    val resolver = host.contentResolver
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    check(bounds.outWidth > 0 && bounds.outHeight > 0) { "Invalid image." }
    var sampleSize = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / sampleSize > 1800) sampleSize *= 2
    val options = BitmapFactory.Options().apply {
        inSampleSize = sampleSize
        inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    val bitmap = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
        ?: error("Image could not be read.")
    val orientation = runCatching {
        resolver.openInputStream(uri)?.use {
            ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
        }
    }.getOrNull()
    val transform = Matrix()
    when (orientation) {
        ExifInterface.ORIENTATION_ROTATE_90 -> transform.postRotate(90f)
        ExifInterface.ORIENTATION_ROTATE_180 -> transform.postRotate(180f)
        ExifInterface.ORIENTATION_ROTATE_270 -> transform.postRotate(270f)
        ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> transform.postScale(-1f, 1f)
        ExifInterface.ORIENTATION_FLIP_VERTICAL -> transform.postScale(1f, -1f)
        ExifInterface.ORIENTATION_TRANSPOSE -> { transform.postRotate(90f); transform.postScale(-1f, 1f) }
        ExifInterface.ORIENTATION_TRANSVERSE -> { transform.postRotate(270f); transform.postScale(-1f, 1f) }
    }
    if (transform.isIdentity) return bitmap
    val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, transform, true)
    if (rotated !== bitmap) bitmap.recycle()
    return rotated
}

private fun buildPaymentPanel(host: ToolActivity): LinearLayout {
    val ui = host.ui
    val root = ui.card(ui.gold)
    root.addView(ui.label("Payment review", 23, ui.primary, true))
    root.addView(ui.label("Enter or dictate the recipient and amount. Review the exact details. The real payment handoff requires a fresh voice-workflow match and Android device authentication. Your UPI payment app authorizes the actual payment.", 17, ui.primary))
    val address = textField(host, "Recipient UPI ID")
    val name = textField(host, "Recipient name")
    val amount = textField(host, "Amount in rupees").apply {
        inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
    }
    root.addView(address)
    root.addView(ui.button("Dictate recipient UPI ID", false) {
        host.listenTranscript { text ->
            val normalized = text.lowercase(java.util.Locale.ROOT)
                .replace(" at ", "@").replace(" dot ", ".").replace(" underscore ", "_")
                .replace(" ", "")
            address.setText(normalized)
            host.speak("Review recipient UPI ID: $normalized")
        }
    })
    root.addView(name)
    root.addView(ui.button("Dictate recipient name", false) {
        host.listenTranscript { text -> name.setText(text); host.speak("Recipient name: $text") }
    })
    root.addView(amount)
    root.addView(ui.button("Dictate rupee amount", false) {
        host.listenTranscript { text ->
            val number = text.lowercase(java.util.Locale.ROOT).replace(",", "")
                .replace("rupees", "").replace("rupee", "").trim()
            if (Regex("[0-9]{1,9}(\\.[0-9]{1,2})?").matches(number)) {
                amount.setText(number)
                host.speak("Review amount: $number rupees")
            } else host.status("Say the amount as digits, or edit the amount field.")
        }
    })

    fun review(): PaymentReview? {
        val payment = PaymentReview.parse(address.text.toString(), name.text.toString(), amount.text.toString())
        if (payment == null) host.status("Enter a valid UPI ID, recipient name and positive rupee amount.")
        return payment
    }

    fun summary(payment: PaymentReview) =
        "Recipient: ${payment.name}\nUPI ID: ${payment.address}\nAmount: ${payment.amount} rupees."

    val practiceSummary = ui.label("", 20, ui.primary).apply {
        visibility = View.GONE
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        background = ui.surface(ui.panel, ui.border)
        setPadding(ui.dp(12), ui.dp(10), ui.dp(12), ui.dp(10))
    }
    val clearPractice = object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
        override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
            practiceSummary.visibility = View.GONE
            practiceSummary.text = ""
        }
        override fun afterTextChanged(s: Editable?) = Unit
    }
    listOf(address, name, amount).forEach { it.addTextChangedListener(clearPractice) }
    root.addView(ui.button("Practise reviewing payment", true) {
        val payment = review() ?: return@button
        val confirmation = "Practice payment review.\n${summary(payment)}"
        practiceSummary.text = confirmation
        practiceSummary.visibility = View.VISIBLE
        host.status("Practice review ready. No payment app was opened.")
        host.speak(confirmation)
    })
    root.addView(practiceSummary)
    root.addView(ui.button("Review and open UPI app", false) {
        val payment = review() ?: return@button
        val message = summary(payment)
        host.speak("Review these details. $message")
        AlertDialog.Builder(host)
            .setTitle("Review payment details")
            .setMessage("$message\nComplete and verify any transaction in your payment app.")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Verify and open UPI app") { _, _ ->
                val grantDeadline = VoiceWorkflowAccess.consumePaymentPreparation()
                if (grantDeadline == null) {
                    host.status("Start the kiosk workflow with a fresh enrolled-voice match in Voice workflows.")
                    host.startActivity(Intent(host, ToolActivity::class.java)
                        .putExtra(ToolActivity.EXTRA_TOOL, org.guideagent.core.AdditionalTool.VOICE_WORKFLOW.name)
                        .putExtra(ToolActivity.EXTRA_RETURN_TO_PAYMENT, true))
                    return@setPositiveButton
                }
                host.authenticateDevice("Confirm UPI handoff") {
                    if (SystemClock.elapsedRealtime() >= grantDeadline) {
                        host.status("The voice match expired. Prepare a fresh voice request before opening a payment app.")
                        return@authenticateDevice
                    }
                    val uri = Uri.Builder().scheme("upi").authority("pay")
                        .appendQueryParameter("pa", payment.address)
                        .appendQueryParameter("pn", payment.name)
                        .appendQueryParameter("am", payment.amount)
                        .appendQueryParameter("cu", "INR").build()
                    try {
                        host.startActivity(Intent.createChooser(Intent(Intent.ACTION_VIEW, uri), "Choose UPI app"))
                        host.status("Review the details and verify the result in your payment app.")
                    } catch (_: ActivityNotFoundException) {
                        host.status("No compatible UPI payment app was found.")
                    }
                }
            }.show()
    })
    root.addView(ui.button("Open voice workflows", false) {
        host.startActivity(Intent(host, ToolActivity::class.java)
            .putExtra(ToolActivity.EXTRA_TOOL, org.guideagent.core.AdditionalTool.VOICE_WORKFLOW.name)
            .putExtra(ToolActivity.EXTRA_RETURN_TO_PAYMENT, true))
    })
    root.addView(ui.button("Get help from a trusted contact", false, host::openTrustedContact))
    return root
}

internal fun textField(host: ToolActivity, label: String, multiline: Boolean = false) = EditText(host).apply {
    hint = label
    setHintTextColor(host.ui.secondary)
    setTextColor(host.ui.primary)
    textSize = 18f
    inputType = InputType.TYPE_CLASS_TEXT or (if (multiline) InputType.TYPE_TEXT_FLAG_MULTI_LINE else 0)
    imeOptions = EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
    isSaveEnabled = false
    minHeight = host.ui.dp(if (multiline) 100 else 56)
    setPadding(host.ui.dp(14), host.ui.dp(12), host.ui.dp(14), host.ui.dp(12))
    background = host.ui.surface(host.ui.panel, host.ui.border, radius = 18)
    contentDescription = label
    layoutParams = LinearLayout.LayoutParams(-1, -2).apply {
        topMargin = host.ui.dp(5)
        bottomMargin = host.ui.dp(5)
    }
}
