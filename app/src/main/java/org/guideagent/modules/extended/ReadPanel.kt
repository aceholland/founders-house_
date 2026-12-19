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
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.Spinner
import org.guideagent.ui.ToolActivity
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

internal fun buildReadPanel(host: ToolActivity): LinearLayout = buildTextScanner(host, false)

internal fun buildKioskPanel(host: ToolActivity): LinearLayout = host.ui.column().apply {
    val payment = buildPaymentPanel(host)
    val request = host.intent.getStringExtra(ToolActivity.EXTRA_REQUEST).orEmpty()
    val paymentFirst = Regex("""(?:\bpay(?:ment)?\b|भुगतान)""", RegexOption.IGNORE_CASE).containsMatchIn(request)
    val switch = host.ui.button("", false) {}
    lateinit var scanner: LinearLayout
    fun showPayment(show: Boolean, userAction: Boolean) {
        if (userAction) {
            host.stopListening()
            host.runtime.cancelAssistantSpeech()
            host.clearResult()
            host.status("")
            host.bringIntoView(switch)
        }
        switch.text = if (show) "Switch to kiosk scanner" else "Switch to payment review"
        scanner.visibility = if (show) View.GONE else View.VISIBLE
        payment.view.visibility = if (show) View.VISIBLE else View.GONE
    }
    val form = KioskPaymentForm(payment.view) { proposal ->
        showPayment(true, true)
        payment.open(proposal)
    }
    scanner = buildTextScanner(host, true, form)
    switch.setOnClickListener {
        if (host.cameraRunning()) {
            host.status("Stop the camera before switching tasks.")
        } else showPayment(payment.view.visibility != View.VISIBLE, true)
    }
    addView(switch)
    addView(scanner)
    addView(payment.view)
    showPayment(paymentFirst, false)
}

private data class OcrRequest(val language: String, val advanced: Boolean, val singleLine: Boolean)

private fun buildTextScanner(host: ToolActivity, kiosk: Boolean, payment: KioskPaymentForm? = null): LinearLayout {
    val ui = host.ui
    val root = ui.column()
    val preview = ImageView(host).apply {
        visibility = View.GONE
        scaleType = ImageView.ScaleType.FIT_CENTER
        background = ui.surface(ui.neutral, ui.border)
        contentDescription = "Live camera preview in memory"
    }
    root.addView(preview, LinearLayout.LayoutParams(-1, ui.dp(220)))
    val languageNames = listOf("English", "Hindi", "English and Hindi", "Tamil", "Telugu")
    val codes = listOf("eng", "hin", "eng+hin", "tam", "tel")
    val language = Spinner(host).apply {
        adapter = ArrayAdapter(host, android.R.layout.simple_spinner_dropdown_item, languageNames)
        minimumHeight = ui.dp(56)
        contentDescription = "OCR language"
        setSelection(when (host.runtime.profile.language.substringBefore('-')) {
            "hi" -> 2
            "ta" -> 3
            "te" -> 4
            else -> 0
        })
    }
    val advanced = ui.checkBox(if (kiosk) "Use advanced OCR (experimental)"
        else "Advanced OCR for handwriting and print (experimental)",
        host.intent.getStringExtra(ToolActivity.EXTRA_REQUEST)?.contains("handwriting", ignoreCase = true) == true)
    val singleLine = ui.checkBox("Single isolated line (advanced OCR)", false)
    val modelDescription = ui.label("", 16, ui.secondary).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    val recognitionOptions = ui.column().apply {
        addView(ui.label("Reading language", 19, ui.primary, true))
        addView(language)
        addView(advanced)
        addView(modelDescription)
        addView(singleLine)
    }

    fun request(): OcrRequest {
        val code = codes[language.selectedItemPosition.coerceIn(codes.indices)]
        val useAdvanced = advanced.isChecked || PaddleLanguage.required(code)
        return OcrRequest(code, useAdvanced, useAdvanced && singleLine.isChecked)
    }
    fun updateModelControls() {
        val selected = request()
        advanced.visibility = if (PaddleLanguage.required(selected.language)) View.GONE else View.VISIBLE
        singleLine.visibility = if (selected.advanced) View.VISIBLE else View.GONE
        if (selected.advanced) {
            val model = PaddleLanguage.forLanguage(selected.language)
            val mixed = if (selected.language == "eng+hin") " Switch to English for mainly English text." else ""
            modelDescription.text = "Experimental offline PaddleOCR ${model.title} recognizer. Select Single isolated line if detection misses one horizontal text line.$mixed"
        } else modelDescription.text = "Offline Tesseract printed text reader."
    }
    language.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
        override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) = updateModelControls()
        override fun onNothingSelected(parent: AdapterView<*>?) = Unit
    }
    advanced.setOnCheckedChangeListener { _, _ -> updateModelControls() }
    updateModelControls()
    val extracted = textField(host, "Recognized text. You can edit it.", multiline = true)
    val confidence = ui.label("Capture a page or screen to read it.", 17, ui.secondary)
    val generation = AtomicInteger()
    val capture = AtomicBoolean(false)
    val requestedReading = AtomicReference(request())
    val previewButton = ui.button("Start camera", false) {}
    var running = false
    fun setRunning(value: Boolean) {
        running = value
        previewButton.text = if (value) "Stop camera" else "Start camera"
    }
    var kioskLines = emptyList<OcrLine>()
    var kioskReadAt = 0L
    var clearKioskTarget = {}
    var guided: KioskWorkflowPanel? = null
    val corrections = OcrCorrections(host)
    val reader = OfflineTextReader(host)

    fun displayReading(reading: Result<OcrReading>, readingLanguage: String, fromCamera: Boolean) {
        reading.fold({ value ->
            if (kiosk) {
                kioskLines = value.lines
                kioskReadAt = SystemClock.elapsedRealtime()
            }
            val text = if (kiosk) value.text else corrections.apply(value.text)
            extracted.setText(text)
            confidence.text = if (value.engine == "Tesseract") host.getString(org.guideagent.R.string.ocr_confidence, value.confidence)
                else "${value.engine} model confidence ${value.confidence}%"
            val message = if (text.isBlank()) value.note ?: "No readable text found. Adjust the camera and try again."
                else if (kiosk) {
                    val positioned = value.lines.filter { it.confidence >= 35f }.joinToString("\n") {
                        "${ocrPosition(it.x, it.y)}: ${it.text}"
                    }
                    if (positioned.isBlank()) text else positioned
                } else text
            val speechLanguage = if (text.isNotBlank()) ocrSpeechLanguage(readingLanguage, text) else null
            if (guided?.onReading(value.lines, fromCamera) != true) host.result(message, speechLanguage = speechLanguage)
            if (text.isNotBlank()) {
                val notes = listOfNotNull(value.note,
                    "Low confidence. Verify the recognized text before relying on it.".takeIf { value.confidence < 55 })
                if (notes.isNotEmpty()) {
                    val note = notes.joinToString(" ")
                    confidence.append("\n$note")
                    host.status(note)
                }
            }
            if (!kiosk || guided?.active != true) host.revealResult()
        }, {
            host.status("Text recognition failed. Try a smaller capture or another reading model.")
        })
    }

    fun startCamera(captureImmediately: Boolean = false) {
        host.withPermission(Manifest.permission.CAMERA) {
            kioskLines = emptyList()
            kioskReadAt = 0L
            clearKioskTarget()
            guided?.clearReading()
            val token = generation.incrementAndGet()
            setRunning(true)
            requestedReading.set(request())
            capture.set(captureImmediately)
            val readyAt = SystemClock.uptimeMillis() + 900L
            host.runtime.cancelAssistantSpeech()
            host.clearResult()
            host.startCamera(front = false, maxSide = 1440, intervalMs = 250, preview = preview,
                onFailure = { capture.set(false); setRunning(false) }) frame@{ bitmap, now ->
                if (generation.get() != token || now < readyAt || !capture.compareAndSet(true, false)) return@frame
                val selected = requestedReading.get()
                host.status("Reading on-device…")
                val reading = runCatching {
                    reader.read(bitmap, selected.language, selected.advanced, selected.singleLine) { generation.get() == token }
                }
                host.runOnUiThread {
                    if (generation.get() != token || host.isFinishing) return@runOnUiThread
                    setRunning(false)
                    host.stopCamera()
                    displayReading(reading, selected.language, fromCamera = true)
                }
            }
            host.status(if (captureImmediately) "Hold still while the camera captures text."
                else "Point at the text, then tap Capture.")
            if (!captureImmediately) host.bringIntoView(preview)
        }
    }

    if (payment != null) {
        guided = KioskWorkflowPanel(host, payment, capture = { startCamera(captureImmediately = true) },
            cancelCapture = {
                generation.incrementAndGet()
                capture.set(false)
                setRunning(false)
                host.stopCamera()
                kioskLines = emptyList()
                kioskReadAt = 0L
                clearKioskTarget()
                host.clearResult()
                extracted.text.clear()
                confidence.text = "Capture a screen to read it."
            }).also { root.addView(it.view, 0) }
    }

    fun readNow() {
        if (!root.isShown) return
        if (!running || !host.cameraRunning()) startCamera(captureImmediately = true)
        else {
            requestedReading.set(request())
            capture.set(true)
            host.status("Capturing the next camera frame.")
        }
    }
    root.addView(ui.button(if (kiosk) "Read screen now" else "Capture and read", true, ::readNow))
    if (kiosk) host.onVoiceLaunch("read kiosk", "read kiosk screen") { root.post { readNow() } }
    else {
        host.onVoiceLaunch("read this", "read text", "read handwriting", "read notes", "read this sign",
            "scan document", "read document", "read printed text", "यह पढ़ो") { root.post { readNow() } }
        host.voiceAction("capture", "capture and read", "read this", "यह पढ़ो", action = ::readNow)
        host.voiceAction("read aloud", "read text aloud") {
            val text = extracted.text.toString().trim()
            if (text.isBlank()) host.result("Capture or enter text first.")
            else host.speak(text, ocrSpeechLanguage(request().language, text))
        }
    }
    previewButton.setOnClickListener {
        capture.set(false)
        if (running) {
            generation.incrementAndGet()
            setRunning(false)
            host.stopCamera()
            host.status("Camera stopped.")
        } else startCamera()
    }
    root.addView(previewButton)
    root.addView(ui.button("Read a selected image", false) {
        kioskLines = emptyList()
        kioskReadAt = 0L
        clearKioskTarget()
        guided?.clearReading()
        generation.incrementAndGet()
        capture.set(false)
        setRunning(false)
        host.stopCamera()
        host.pickDocument("image/*") { uri ->
            val token = generation.incrementAndGet()
            val selected = request()
            host.runtime.cancelAssistantSpeech()
            host.clearResult()
            host.status("Reading the local image…")
            Thread({
                val reading = runCatching {
                    val image = loadOcrImage(host, uri)
                    try { reader.read(image, selected.language, selected.advanced, selected.singleLine) { generation.get() == token } }
                    finally { image.recycle() }
                }
                host.runOnUiThread {
                    if (generation.get() == token && !host.isFinishing && !host.isDestroyed)
                        displayReading(reading, selected.language, fromCamera = false)
                }
            }, "GuideImageOCR").start()
        }
    })
    host.addOptions(root, "recognition settings", recognitionOptions)
    root.addView(confidence)
    root.addView(extracted)
    root.addView(ui.button("Read text aloud", false) {
        val text = extracted.text.toString().trim()
        if (text.isBlank()) host.status("Capture or enter text first.")
        else host.speak(text, ocrSpeechLanguage(request().language, text))
    })
    root.addView(ui.button("Correct by voice", false) {
        generation.incrementAndGet()
        capture.set(false)
        setRunning(false)
        host.stopCamera()
        host.listenTranscript { text ->
            extracted.setText(text)
            host.clearResult()
            host.status("Text updated. Check the new wording.")
            host.bringIntoView(extracted)
        }
    })
    if (kiosk) {
        val targetCard = ui.card(ui.roseLight)
        targetCard.addView(ui.label("Find a screen label", 22, ui.primary, true))
        targetCard.addView(ui.label("Read the kiosk screen, then enter or dictate the exact text of the desired control. Guide Agent describes its position in the captured view.", 17, ui.primary))
        val target = textField(host, "Label to find (for example Pay or Confirm)")
        targetCard.addView(target)
        val result = ui.label("", 19, ui.primary).apply {
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        clearKioskTarget = { result.text = "" }
        fun locate() {
            val message = if (kioskReadAt == 0L || SystemClock.elapsedRealtime() - kioskReadAt > 30_000L)
                "Read the current kiosk screen again. Screen labels can move."
            else when (val found = findKioskTarget(target.text.toString(), kioskLines)) {
                is KioskTarget.Located -> {
                    val position = ocrPosition(found.line.x, found.line.y)
                    if (found.exact) "Label ${found.line.text}, $position of the captured view. Confirm the control before touching the kiosk."
                    else "Text line containing ${target.text}, $position of the captured view. Verify the exact control."
                }
                is KioskTarget.Ambiguous -> "Several matches. Try a more specific label. " +
                    found.lines.joinToString(". ") { "${it.text}, ${ocrPosition(it.x, it.y)}" }
                KioskTarget.Uncertain -> "The label recognition is uncertain. Adjust the camera and capture again."
                KioskTarget.Missing -> "The requested label was not detected. Check the spelling or capture the current screen."
            }
            result.text = message
            host.speak(message)
        }
        targetCard.addView(ui.button("Dictate label to find", false) {
            host.listenTranscript { transcript -> target.setText(transcript); locate() }
        })
        targetCard.addView(ui.button("Locate label in last reading", true, ::locate))
        targetCard.addView(result)
        host.addOptions(root, "label finder", targetCard)
        host.addCleanup {
            kioskLines = emptyList()
            kioskReadAt = 0L
            result.text = ""
            guided?.clearReading()
            host.clearResult()
            extracted.text.clear()
            confidence.text = "Capture a screen to read it."
        }
    }
    if (!kiosk) {
        root.addView(ui.button("Open a local text document", false) {
            host.stopCamera()
            generation.incrementAndGet()
            capture.set(false)
            setRunning(false)
            host.pickDocument("text/plain") { uri ->
                runCatching { readLocalText(host, uri, MAX_READING * 4).also {
                    require(it.length <= MAX_READING && it.isNotBlank()) { "Choose text up to 16,000 characters." }
                } }.onSuccess {
                    extracted.setText(it)
                    confidence.text = ""
                    host.result(it, speechLanguage = ocrSpeechLanguage(request().language, it))
                    host.revealResult()
                }
                    .onFailure { host.status("Choose a local UTF-8 text document of up to 16,000 characters.") }
            }
        })
        host.addOptions(root, "study tools", readingCompanion(host, extracted) { request().language })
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
        host.addOptions(root, "saved corrections", correctionCard)
    }
    host.addCleanup {
        generation.incrementAndGet()
        capture.set(false)
        setRunning(false)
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

internal class KioskPaymentForm(val view: LinearLayout, val open: (PaymentReview?) -> Unit)

private fun buildPaymentPanel(host: ToolActivity): KioskPaymentForm {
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
            val number = PaymentReview.dictatedAmount(text)
            if (number != null) {
                amount.setText(number)
                host.speak("Review amount: $number rupees")
            } else {
                amount.text.clear()
                host.status("Say each digit separately, for example one two point five zero, or type the amount.")
            }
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
        host.bringIntoView(practiceSummary)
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
    return KioskPaymentForm(root) { proposal ->
        if (proposal != null) {
            address.setText(proposal.address)
            name.setText(proposal.name)
            amount.setText(proposal.amount)
        }
        address.requestFocus()
        address.post { address.requestRectangleOnScreen(android.graphics.Rect(0, 0, address.width, address.height), true) }
        host.status("Review the recipient name, UPI ID and amount, then choose practice or a verified payment handoff.")
    }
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
