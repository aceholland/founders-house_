package org.guideagent.ui

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.KeyguardManager
import android.content.Intent
import android.content.ActivityNotFoundException
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Rect
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.AlarmClock
import android.provider.Settings
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewTreeObserver
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.guideagent.assistant.OfflineVoiceInput
import org.guideagent.assistant.AssistantCommands
import org.guideagent.assistant.RequestSource
import org.guideagent.assistant.VoiceOutcome
import org.guideagent.core.AdditionalTool
import org.guideagent.core.AgentRuntime
import org.guideagent.core.AssistanceNeed
import org.guideagent.core.AssistantInput
import org.guideagent.core.FeedbackEvent
import org.guideagent.core.Mode
import org.guideagent.core.Priority
import org.guideagent.core.localizeAlert
import org.guideagent.modules.extended.buildBraillePanel
import org.guideagent.modules.extended.buildCommunicationPanel
import org.guideagent.modules.extended.buildKioskPanel
import org.guideagent.modules.extended.buildReadPanel
import org.guideagent.modules.extended.buildRegistrationPanel
import org.guideagent.modules.extended.buildRoutePanel
import org.guideagent.modules.extended.buildScenePanel
import org.guideagent.modules.extended.buildSignPlaybackPanel
import org.guideagent.modules.extended.buildStoryPanel
import org.guideagent.modules.extended.buildSocialPanel
import org.guideagent.modules.extended.buildSoundPanel
import org.guideagent.modules.extended.buildVoiceWorkflowPanel
import org.guideagent.modules.extended.buildTrustedContactPanel
import org.guideagent.modules.extended.prepareContactHandoff
import org.guideagent.modules.extended.ToolVoiceActions
import org.guideagent.modules.control.ControlService

/** One explicit, lifecycle-bound additional tool. All use the same profile and feedback engine. */
class ToolActivity : Activity() {
    internal val ui by lazy { GuideUi(this) }
    internal val runtime by lazy { AgentRuntime.get(this) }
    internal val activity: Activity get() = this
    private val main = Handler(Looper.getMainLooper())
    private val voice by lazy { OfflineVoiceInput(this) }
    private var interviewFailure: ((String) -> Unit)? = null
    private var promptTimeout: Runnable? = null
    private var interviewTurn = 0L
    private lateinit var statusView: TextView
    private lateinit var resultView: TextView
    private lateinit var alertView: TextView
    private lateinit var responseButton: Button
    private lateinit var expandResult: Button
    private lateinit var voiceButton: Button
    private val voiceActions = ToolVoiceActions()
    private var prepareVoiceAction: (() -> Unit)? = null
    private var launchRequest: String? = null
    private var onFirstResume: (() -> Unit)? = null
    private lateinit var scroll: ScrollView
    private var resumed = false
    private var camera: ToolCamera? = null
    private var previewView: ImageView? = null
    @Volatile private var cameraToken = 0
    private val cleanups = mutableListOf<() -> Unit>()
    private var permissionAction: (() -> Unit)? = null
    private var permissionPending = false
    private var requiredPermission: String? = null
    private var documentResult: ((Uri) -> Unit)? = null
    private var documentCancelled: (() -> Unit)? = null
    private var documentReady: (() -> Unit)? = null
    private var registrationVerified: ((Long) -> Unit)? = null
    private var registrationDeadline: Long? = null
    private var deviceAuthAction: (() -> Unit)? = null
    private var authenticatedAction: (() -> Unit)? = null
    private var authCancellation: CancellationSignal? = null
    private var recentPreview = 0L
    private val feedbackListener: (FeedbackEvent?) -> Unit = { event ->
        if (event?.priority == Priority.WARNING || event?.priority == Priority.DANGER) {
            interviewFailure?.invoke("The interview paused for a sensor alert.")
        }
        if (::alertView.isInitialized) {
            alertView.visibility = if (event == null) View.GONE else View.VISIBLE
            if (event != null) {
                val urgent = event.priority == Priority.DANGER
                val color = if (urgent) ui.danger else ui.warning
                alertView.background = ui.surface(if (urgent) ui.dangerFill else ui.warningFill, color)
                alertView.setTextColor(color)
                alertView.text = if (runtime.profile.largeText) localizeAlert(event, runtime.profile.language)
                    else getString(org.guideagent.R.string.tool_sensor_alert)
                alertView.accessibilityLiveRegion = if (urgent) View.ACCESSIBILITY_LIVE_REGION_ASSERTIVE
                    else View.ACCESSIBILITY_LIVE_REGION_POLITE
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val tool = AdditionalTool.entries.firstOrNull { it.name == intent.getStringExtra(EXTRA_TOOL) }
            ?: AdditionalTool.HUB
        if (savedInstanceState == null && intent.getBooleanExtra(EXTRA_VOICE_REQUEST, false)) {
            launchRequest = intent.getStringExtra(EXTRA_REQUEST)?.let(AssistantCommands::normalize)
        }
        val root = ui.column().apply {
            setBackgroundColor(ui.background)
            setPadding(ui.dp(16), ui.dp(12), ui.dp(16), ui.dp(12))
        }
        val bar = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        bar.addView(ui.textButton("Back") { finish() }, LinearLayout.LayoutParams(-2, -2))
        responseButton = ui.button("", false) {
            bringIntoView(statusView)
        }.apply {
            visibility = View.GONE
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            textSize = 16f
        }
        bar.addView(responseButton, LinearLayout.LayoutParams(0, -2, 1f))
        voiceButton = ui.textButton("Voice action") { requestVoiceAction() }.apply {
            visibility = View.GONE
        }
        bar.addView(voiceButton, LinearLayout.LayoutParams(-2, -2))
        root.addView(bar)
        alertView = ui.label("", 22, ui.danger, true).apply {
            visibility = View.GONE
            setPadding(ui.dp(12), ui.dp(9), ui.dp(12), ui.dp(9))
        }
        root.addView(alertView)
        statusView = ui.label("", 17, ui.secondary).apply {
            visibility = View.GONE
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        resultView = ui.label("", 20, ui.primary).apply {
            background = ui.surface(ui.panel, ui.divider)
            setPadding(ui.dp(12), ui.dp(10), ui.dp(12), ui.dp(10))
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            visibility = View.GONE
            maxLines = 8
            ellipsize = TextUtils.TruncateAt.END
        }
        expandResult = ui.textButton("Read full result") {
            val expand = resultView.maxLines == 8
            resultView.maxLines = if (expand) Int.MAX_VALUE else 8
            expandResult.text = if (expand) "Shorten result" else "Read full result"
            bringIntoView(resultView)
        }.apply { visibility = View.GONE }
        scroll = ScrollView(this).apply {
            isFillViewport = true
            val contents = ui.column()
            contents.addView(ui.label(tool.title, 28, ui.primary, true))
            contents.addView(statusView)
            contents.addView(resultView)
            contents.addView(expandResult)
            contents.addView(when (tool) {
                AdditionalTool.HUB -> toolHub()
                AdditionalTool.VOICE_WORKFLOW -> buildVoiceWorkflowPanel(this@ToolActivity)
                AdditionalTool.READ -> buildReadPanel(this@ToolActivity)
                AdditionalTool.COMMUNICATE -> buildCommunicationPanel(this@ToolActivity)
                AdditionalTool.SIGNS -> buildSignPlaybackPanel(this@ToolActivity)
                AdditionalTool.STORIES -> buildStoryPanel(this@ToolActivity)
                AdditionalTool.SCENE -> buildScenePanel(this@ToolActivity)
                AdditionalTool.SOCIAL -> buildSocialPanel(this@ToolActivity)
                AdditionalTool.SOUND_TRAINER -> buildSoundPanel(this@ToolActivity)
                AdditionalTool.ROUTE -> buildRoutePanel(this@ToolActivity)
                AdditionalTool.BRAILLE -> buildBraillePanel(this@ToolActivity)
                AdditionalTool.KIOSK -> buildKioskPanel(this@ToolActivity)
                AdditionalTool.HOSPITAL_REGISTRATION -> buildRegistrationPanel(this@ToolActivity, hospital = true)
                AdditionalTool.CLIENT_REGISTRATION -> buildRegistrationPanel(this@ToolActivity, hospital = false)
                AdditionalTool.CONTACT -> buildTrustedContactPanel(this@ToolActivity)
            })
            addView(contents)
            setOnScrollChangeListener { _, _, _, _, _ -> showResponseLink(statusView.text.toString()) }
        }
        if (voiceActions.hasActions && (runtime.profile.assistantInput == AssistantInput.VOICE_FIRST ||
                launchRequest != null)) voiceButton.visibility = View.VISIBLE
        root.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
        setContentView(root)
    }

    /** Only explicit spoken requests may start a sensor on entry. Never replay after recreation. */
    internal fun onVoiceLaunch(vararg phrases: String, action: () -> Unit) {
        if (launchRequest?.let { it in phrases } == true) onFirstResume = action
    }

    internal fun voiceAction(label: String, vararg alternatives: String, action: () -> Unit) {
        voiceActions.register(label, *alternatives, action = action)
    }

    internal fun beforeVoiceAction(action: () -> Unit) { prepareVoiceAction = action }

    private fun requestVoiceAction() {
        if (voice.active || interviewFailure != null) {
            stopSpokenInterview()
            stopListening()
            status("Listening stopped.")
            return
        }
        if (cameraRunning()) {
            status("Finish or stop the camera before starting a voice action.")
            return
        }
        prepareVoiceAction?.invoke()
        withPermission(Manifest.permission.RECORD_AUDIO) {
            val prompt = voiceActions.prompt()
            status(prompt)
            fun failure(message: String) {
                status(message)
                runtime.announceAssistant(message)
            }
            fun handle(text: String) {
                when (AssistantCommands.normalize(text)) {
                    "back", "go back", "वापस" -> finish()
                    "repeat", "repeat result", "दोहराओ" -> {
                        val message = resultView.text.toString().ifBlank { "No result yet. $prompt" }
                        status("Repeating your last result.")
                        speak(message)
                    }
                    else -> if (!voiceActions.dispatch(text)) failure("Unknown action. $prompt")
                }
            }
            if (runtime.profile.speech) speakThenListen(prompt, ::failure, ::handle)
            else listenTranscript(::handle)
        }
    }

    private fun toolHub(): LinearLayout = ui.column().apply {
        data class Group(val name: String, val need: AssistanceNeed?, val tools: List<AdditionalTool>)
        val groups = listOf(
            Group("Reading and surroundings", AssistanceNeed.VISION, listOf(AdditionalTool.READ,
                AdditionalTool.SCENE, AdditionalTool.SOCIAL, AdditionalTool.BRAILLE)),
            Group("Hearing and communication", AssistanceNeed.HEARING, listOf(AdditionalTool.COMMUNICATE,
                AdditionalTool.SIGNS, AdditionalTool.STORIES, AdditionalTool.SOUND_TRAINER)),
            Group("Routes and contacts", AssistanceNeed.MOBILITY, listOf(AdditionalTool.ROUTE, AdditionalTool.CONTACT)),
            Group("Forms, payments and voice workflows", null, listOf(AdditionalTool.KIOSK,
                AdditionalTool.HOSPITAL_REGISTRATION, AdditionalTool.CLIENT_REGISTRATION, AdditionalTool.VOICE_WORKFLOW))
        )
        groups.sortedByDescending { it.need in runtime.profile.assistanceNeeds }.forEach { group ->
            addView(ui.button(group.name, false) {
                AlertDialog.Builder(this@ToolActivity)
                    .setTitle(group.name)
                    .setItems(group.tools.map { it.title }.toTypedArray()) { _, index ->
                        val tool = group.tools[index]
                        runtime.assistant.receive(tool.request, RequestSource.SUGGESTION)
                        startActivity(Intent(this@ToolActivity, ToolActivity::class.java).putExtra(EXTRA_TOOL, tool.name))
                    }
                    .setNegativeButton(android.R.string.cancel, null)
                    .show()
            })
        }
    }

    internal fun addOptions(parent: LinearLayout, name: String, options: View, open: Boolean = false,
                            canClose: () -> Boolean = { true }): Button {
        options.visibility = if (open) View.VISIBLE else View.GONE
        val toggle = ui.button(if (open) "Hide $name" else "Show $name", false) {}
        toggle.setOnClickListener {
            val expand = options.visibility != View.VISIBLE
            if (!expand && !canClose()) {
                status("Finish or stop the active task before hiding these controls.")
                return@setOnClickListener
            }
            options.visibility = if (expand) View.VISIBLE else View.GONE
            toggle.text = if (expand) "Hide $name" else "Show $name"
            if (expand) bringIntoView(toggle)
        }
        parent.addView(toggle)
        parent.addView(options)
        return toggle
    }

    // A posted Runnable can run before Android has laid out a formerly hidden view.
    private fun afterLayout(view: View, action: () -> Unit) {
        view.viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
            override fun onPreDraw(): Boolean {
                view.viewTreeObserver.removeOnPreDrawListener(this)
                if (resumed && view.isShown && !isFinishing) action()
                return true
            }
        })
        view.invalidate()
    }

    internal fun bringIntoView(view: View) {
        afterLayout(view) {
            if (!::scroll.isInitialized) return@afterLayout
            val bounds = Rect()
            view.getDrawingRect(bounds)
            scroll.offsetDescendantRectToMyCoords(view, bounds)
            scroll.smoothScrollTo(0, (bounds.top - ui.dp(8)).coerceAtLeast(0))
        }
    }

    internal fun status(message: String) = onMain {
        if (::statusView.isInitialized && !isDestroyed) {
            if (statusView.text.toString() != message) {
                statusView.text = message
                statusView.visibility = if (message.isBlank()) View.GONE else View.VISIBLE
            }
            showResponseLink(message)
        }
    }

    // Keep the current action in place while a camera, conversation or form is open.
    private fun showResponseLink(message: String) {
        if (!::scroll.isInitialized) return
        val hasResult = resultView.visibility == View.VISIBLE
        val label = if (hasResult && message == getString(org.guideagent.R.string.tool_result_ready))
            resultView.text.toString().take(120) else message
        if (responseButton.text.toString() != label) {
            responseButton.text = label
            responseButton.contentDescription = "Read full update. $label"
        }
        responseButton.visibility = if (scroll.scrollY > statusView.top && label.isNotBlank())
            View.VISIBLE else View.GONE
    }

    internal fun result(message: String, speak: Boolean = true, saveToHistory: Boolean = false, speechLanguage: String? = null) = onMain {
        if (!resumed || isDestroyed) return@onMain
        resultView.text = message
        resultView.visibility = View.VISIBLE
        resultView.maxLines = 8
        expandResult.text = "Read full result"
        expandResult.visibility = View.GONE
        afterLayout(resultView) {
            if (resultView.text.toString() == message) {
                val layout = resultView.layout ?: return@afterLayout
                if (layout.lineCount > 0 && (layout.getEllipsisCount(layout.lineCount - 1) > 0 ||
                        layout.getLineEnd(layout.lineCount - 1) < message.length)) expandResult.visibility = View.VISIBLE
            }
        }
        if (runtime.profile.assistantInput == AssistantInput.HAPTIC_FIRST) runtime.touchPulse(95)
        status(getString(org.guideagent.R.string.tool_result_ready))
        if (saveToHistory) runtime.assistant.reply(message)
        if (speak) {
            runtime.announceAssistant(message, speechLanguage) { failure -> reportSpeechUnavailable(failure, message) }
        }
    }

    internal fun clearResult() = onMain {
        if (::resultView.isInitialized) {
            resultView.text = ""
            resultView.visibility = View.GONE
            expandResult.visibility = View.GONE
            if (statusView.text == getString(org.guideagent.R.string.tool_result_ready)) status("")
        }
    }

    internal fun revealResult() {
        if (resultView.visibility == View.VISIBLE) bringIntoView(resultView)
    }

    internal fun speak(text: String) = speak(text, null)

    internal fun speak(text: String, language: String?) {
        if (text.isBlank()) return
        val accepted = runtime.speakExplicit(text, language) { failure -> reportSpeechUnavailable(failure) }
        if (!accepted) status("An active sensor alert has priority.")
    }

    private fun reportSpeechUnavailable(message: String, expectedResult: String? = null) {
        main.post {
            if (resumed && !isDestroyed && (expectedResult == null ||
                    resultView.visibility == View.VISIBLE && resultView.text.toString() == expectedResult)) status(message)
        }
    }

    internal fun pulse(milliseconds: Long) {
        runtime.touchPulse(milliseconds)
    }

    internal fun addCleanup(action: () -> Unit) { cleanups.add(action) }

    internal fun withPermission(permission: String, action: () -> Unit) {
        requestToolPermission(arrayOf(permission), permission, action)
    }

    internal fun withPreciseLocationPermission(action: () -> Unit) {
        requestToolPermission(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION),
            Manifest.permission.ACCESS_FINE_LOCATION, action)
    }

    private fun requestToolPermission(permissions: Array<String>, required: String, action: () -> Unit) {
        if (permissionPending) {
            status("Complete the permission request first.")
            return
        }
        if (checkSelfPermission(required) == PackageManager.PERMISSION_GRANTED) {
            if (resumed) action() else permissionAction = action
            return
        }
        requiredPermission = required
        permissionAction = action
        permissionPending = true
        requestPermissions(permissions, TOOL_PERMISSION)
    }

    internal fun pickDocument(mimeType: String, callback: (Uri) -> Unit) {
        documentPicker(Intent.ACTION_OPEN_DOCUMENT, mimeType, null, callback)
    }

    internal fun createDocument(mimeType: String, name: String, onCancel: () -> Unit = {}, callback: (Uri) -> Unit) {
        documentPicker(Intent.ACTION_CREATE_DOCUMENT, mimeType, name, callback, onCancel)
    }

    private fun documentPicker(action: String, mimeType: String, name: String?, callback: (Uri) -> Unit, onCancel: () -> Unit = {}) {
        if (documentResult != null) {
            onCancel()
            return
        }
        documentResult = callback
        documentCancelled = onCancel
        try {
            startActivityForResult(Intent(action).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = mimeType
                putExtra(Intent.EXTRA_LOCAL_ONLY, true)
                if (name != null) putExtra(Intent.EXTRA_TITLE, name)
            }, TOOL_DOCUMENT)
        } catch (_: RuntimeException) {
            documentResult = null
            documentCancelled = null
            onCancel()
            status("No document picker is available.")
        }
    }

    /** A real device credential is independent of our experimental voice workflow match. */
    @Suppress("DEPRECATION")
    internal fun authenticateDevice(title: String, action: () -> Unit) {
        if (deviceAuthAction != null) return
        val keyguard = getSystemService(KeyguardManager::class.java)
        if (!keyguard.isDeviceSecure) {
            status("Set a secure Android screen lock before using this protected action.")
            return
        }
        deviceAuthAction = action
        if (Build.VERSION.SDK_INT >= 30) {
            try {
                val cancellation = CancellationSignal().also { authCancellation = it }
                val prompt = BiometricPrompt.Builder(this)
                    .setTitle(title)
                    .setSubtitle("Confirm using your device's approved authentication method")
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG or
                        BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                    .setConfirmationRequired(true)
                    .build()
                prompt.authenticate(cancellation, mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        finishDeviceAuth(true)
                    }

                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                        finishDeviceAuth(false)
                    }
                })
            } catch (_: RuntimeException) {
                finishDeviceAuth(false)
            }
        } else {
            val intent = keyguard.createConfirmDeviceCredentialIntent(title, "Confirm this protected action.")
            if (intent == null) finishDeviceAuth(false)
            else try {
                startActivityForResult(intent, TOOL_AUTH)
            } catch (_: RuntimeException) {
                finishDeviceAuth(false)
            }
        }
    }

    private fun finishDeviceAuth(approved: Boolean) {
        val action = deviceAuthAction
        deviceAuthAction = null
        authCancellation = null
        if (approved && action != null && !isDestroyed) {
            if (resumed) action() else authenticatedAction = action
        } else if (!approved && !isDestroyed) status("Device authentication was cancelled or unsuccessful.")
    }

    internal fun verifyRegistrationHandoff(hospital: Boolean, approved: (Long) -> Unit) {
        if (!resumed || registrationVerified != null) return
        if (runtime.feedback.current?.priority == Priority.DANGER) {
            status("Wait until the current hazard alert has cleared.")
            return
        }
        val tool = if (hospital) AdditionalTool.HOSPITAL_REGISTRATION else AdditionalTool.CLIENT_REGISTRATION
        if (tool.name != intent.getStringExtra(EXTRA_TOOL)) return
        registrationVerified = approved
        try {
            startActivityForResult(Intent(this, ToolActivity::class.java)
                .putExtra(EXTRA_TOOL, AdditionalTool.VOICE_WORKFLOW.name)
                .putExtra(EXTRA_REGISTRATION_MATCH, tool.name), TOOL_REGISTRATION_VERIFY)
        } catch (_: ActivityNotFoundException) {
            registrationVerified = null
            status("Could not open voice verification.")
        }
    }

    internal fun finishRegistrationVerification(tool: AdditionalTool) {
        if (!resumed || tool.name != intent.getStringExtra(EXTRA_REGISTRATION_MATCH)) return
        setResult(RESULT_OK, Intent().putExtra(EXTRA_REGISTRATION_MATCH, tool.name)
            .putExtra(EXTRA_MATCH_TIME, SystemClock.elapsedRealtime()))
        finish()
    }

    private fun resumeRegistrationHandoff() {
        val deadline = registrationDeadline ?: return
        val callback = registrationVerified
        registrationVerified = null
        registrationDeadline = null
        if (SystemClock.elapsedRealtime() >= deadline || runtime.feedback.current?.priority == Priority.DANGER) {
            status("Verify your voice again when you are ready to fill the provider form.")
        } else callback?.invoke(deadline)
    }

    internal fun launchVerifiedWorkflow(tool: AdditionalTool, request: String) {
        if (!resumed || runtime.feedback.current?.priority == Priority.DANGER) {
            status("Pause and review the current hazard alert before switching tools.")
            return
        }
        runtime.assistant.receive(request, RequestSource.VOICE)
        if (tool == AdditionalTool.KIOSK && intent.getBooleanExtra(EXTRA_RETURN_TO_PAYMENT, false)) {
            finish()
            return
        }
        startActivity(Intent(this, ToolActivity::class.java)
            .putExtra(EXTRA_TOOL, tool.name).putExtra(EXTRA_REQUEST, request))
    }

    internal fun launchVerifiedMode(mode: Mode) {
        if (!resumed || runtime.feedback.current?.priority == Priority.DANGER) {
            status("The current hazard alert has priority.")
            return
        }
        runtime.queueVerifiedMode(mode)
        startActivity(Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
    }

    internal fun launchVerifiedGuideRequest(request: String) {
        if (!resumed || runtime.feedback.current?.priority == Priority.DANGER) return
        runtime.queueVerifiedGuideRequest(request)
        startActivity(Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
    }

    internal fun launchRouteGuide() {
        if (!resumed) return
        runtime.queueRouteGuideRequest()
        startActivity(Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
    }

    internal fun performVerifiedNavigation(action: String) {
        if (!resumed || runtime.feedback.current?.priority == Priority.DANGER) {
            status("The current hazard alert has priority.")
            return
        }
        val normalized = action.trim().lowercase(java.util.Locale.ROOT)
        if (normalized == "trusted call" || normalized == "trusted message") {
            prepareContactHandoff(this, message = normalized == "trusted message", fromVoice = true)
            return
        }
        val intent = when (normalized) {
            "open settings", "open android settings", "settings" -> Intent(android.provider.Settings.ACTION_SETTINGS)
            "open accessibility settings", "accessibility settings" -> Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS)
            "display settings", "read display" -> Intent(Settings.ACTION_DISPLAY_SETTINGS)
            "sound settings" -> Intent(Settings.ACTION_SOUND_SETTINGS)
            "read settings" -> Intent(Settings.ACTION_SETTINGS)
            "read accessibility" -> Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
            "calculator" -> Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_APP_CALCULATOR)
            "calendar" -> Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_APP_CALENDAR)
            "alarms", "read alarms" -> Intent(AlarmClock.ACTION_SHOW_ALARMS)
            "timers" -> Intent(AlarmClock.ACTION_SHOW_TIMERS)
            "timer five", "timer ten" -> Intent(AlarmClock.ACTION_SET_TIMER)
                .putExtra(AlarmClock.EXTRA_LENGTH, if (normalized == "timer five") 300 else 600)
                .putExtra(AlarmClock.EXTRA_SKIP_UI, false)
            "phone" -> Intent(Intent.ACTION_DIAL)
            "messages" -> Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_APP_MESSAGING)
            else -> null
        }
        if (intent != null) {
            val read = normalized in setOf("read settings", "read display", "read accessibility", "read alarms")
            if (read) {
                val service = ControlService.instance
                val target = intent.resolveActivity(packageManager)
                if (service == null) { status("Enable the hands-free accessibility service for a verified screen read."); return }
                if (target == null || !service.prepareVerifiedScreenRead(target.packageName)) {
                    status("An accessible system app is unavailable or the device is locked."); return
                }
                intent.setPackage(target.packageName)
                try { startActivity(intent) } catch (_: ActivityNotFoundException) {
                    service.cancelScreenRead()
                    status("That system app is unavailable.")
                }
            } else {
                try { startActivity(intent) } catch (_: ActivityNotFoundException) {
                    status("That phone app is unavailable.")
                }
            }
            return
        }
        val control = ControlService.instance
        if (control == null) {
            status("Enable Guide Agent hands-free control in Android Accessibility settings first.")
            return
        }
        if (normalized in setOf("scroll down", "scroll up")) {
            if (control.scheduleVerifiedScroll(normalized)) finish()
            else status("That phone-navigation action is unavailable.")
            return
        }
        val performed = control.performVoiceNavigation(normalized)
        if (!performed) status("That phone-navigation action is unavailable.")
    }

    internal fun listenTranscript(onResult: (String) -> Unit) {
        withPermission(Manifest.permission.RECORD_AUDIO) {
            if (voice.active) {
                stopListening()
                status("Listening stopped. Tap again to start a new request.")
                return@withPermission
            }
            stopCamera()
            runtime.cancelAssistantSpeech()
            voice.listen(runtime.profile.language, ::status) { outcome ->
                when (outcome) {
                    is VoiceOutcome.Transcript -> {
                        status("Speech captured.")
                        onResult(outcome.text)
                    }
                    is VoiceOutcome.Failure -> status(outcome.message)
                }
            }
        }
    }

    internal fun speakThenListen(prompt: String, onFailure: (String) -> Unit, onAnswer: (String) -> Unit) {
        stopSpokenInterview()
        if (!resumed || !voice.isAvailable(runtime.profile.language)) {
            onFailure("An on-device speech recognizer is required. You can type your answers.")
            return
        }
        stopCamera()
        stopListening()
        val turn = ++interviewTurn
        fun fail(message: String) {
            if (turn != interviewTurn) return
            stopSpokenInterview()
            onFailure(message)
        }
        interviewFailure = ::fail
        promptTimeout = Runnable { fail("The spoken prompt timed out.") }.also { main.postDelayed(it, 25_000L) }
        val accepted = runtime.speakPrompt(prompt, null, ::fail) {
            if (turn != interviewTurn || !resumed) return@speakPrompt
            promptTimeout?.let(main::removeCallbacks)
            promptTimeout = null
            voice.listen(runtime.profile.language, ::status) { outcome ->
                if (turn != interviewTurn || !resumed) return@listen
                when (outcome) {
                    is VoiceOutcome.Transcript -> {
                        stopSpokenInterview()
                        onAnswer(outcome.text)
                    }
                    is VoiceOutcome.Failure -> fail(outcome.message)
                }
            }
        }
        if (!accepted) fail("The interview paused for a sensor alert.")
    }

    internal fun stopSpokenInterview() {
        if (interviewFailure == null) return
        interviewTurn++
        interviewFailure = null
        promptTimeout?.let(main::removeCallbacks)
        promptTimeout = null
        voice.cancel()
        runtime.cancelAssistantSpeech()
    }

    internal fun openTrustedContact() {
        startActivity(Intent(this, ToolActivity::class.java).putExtra(EXTRA_TOOL, AdditionalTool.CONTACT.name))
    }

    internal fun stopListening() { voice.cancel() }

    internal fun startCamera(
        front: Boolean,
        maxSide: Int = 640,
        intervalMs: Long = 150,
        preview: ImageView? = null,
        onFailure: ((String) -> Unit)? = null,
        onFrame: (Bitmap, Long) -> Unit
    ) {
        withPermission(Manifest.permission.CAMERA) {
            stopListening()
            stopCamera()
            previewView = preview
            preview?.visibility = View.VISIBLE
            recentPreview = 0L
            val token = ++cameraToken
            camera = ToolCamera(this, front, maxSide, intervalMs, { bitmap, timestamp ->
                if (cameraToken == token && preview != null && timestamp - recentPreview >= 200L) {
                    recentPreview = timestamp
                    val scale = minOf(1f, 480f / maxOf(bitmap.width, bitmap.height))
                    val resized = Bitmap.createScaledBitmap(bitmap, (bitmap.width * scale).toInt().coerceAtLeast(1),
                        (bitmap.height * scale).toInt().coerceAtLeast(1), true)
                    val display = if (resized === bitmap) bitmap.copy(Bitmap.Config.ARGB_8888, false) else resized
                    main.post {
                        if (cameraToken == token && resumed) preview.setImageBitmap(display)
                        else display.recycle()
                    }
                }
                if (cameraToken == token) onFrame(bitmap, timestamp)
            }, { message -> main.post { if (cameraToken == token) status(message) } },
                { message -> main.post {
                    if (cameraToken == token) {
                        stopCamera()
                        onFailure?.invoke(message)
                        status(message)
                    }
                } }).also { it.start() }
            status("Opening camera…")
        }
    }

    internal fun stopCamera() {
        cameraToken++
        camera?.close()
        camera = null
        previewView?.setImageDrawable(null)
        previewView?.visibility = View.GONE
        previewView = null
    }

    internal fun cameraRunning(): Boolean = camera != null

    private fun onMain(action: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) action() else main.post { action() }
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        runtime.text.listener = feedbackListener
        documentReady?.let { ready -> documentReady = null; ready() }
        onFirstResume?.let { start ->
            onFirstResume = null
            if (!isFinishing) start()
        }
        if (!permissionPending) permissionAction?.let { action ->
            permissionAction = null
            action()
        }
        authenticatedAction?.let { action -> authenticatedAction = null; action() }
        resumeRegistrationHandoff()
    }

    override fun onPause() {
        resumed = false
        stopSpokenInterview()
        stopCamera()
        stopListening()
        cleanups.forEach { runCatching(it) }
        runtime.cancelAssistantSpeech()
        if (runtime.text.listener === feedbackListener) runtime.text.listener = null
        super.onPause()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, results)
        if (requestCode != TOOL_PERMISSION) return
        permissionPending = false
        val required = requiredPermission
        requiredPermission = null
        if (required != null && checkSelfPermission(required) == PackageManager.PERMISSION_GRANTED) {
            if (resumed) permissionAction?.let { action -> permissionAction = null; action() }
        } else {
            permissionAction = null
            val name = when (required) {
                Manifest.permission.ACCESS_FINE_LOCATION -> "Precise location"
                Manifest.permission.RECORD_AUDIO -> "Microphone"
                else -> "Camera"
            }
            val message = "$name access is required. Open Permissions in Android app settings, allow access and try the action again."
            status(message)
            if (required != null && !shouldShowRequestPermissionRationale(required) && !isFinishing) {
                AlertDialog.Builder(this)
                    .setTitle("$name access")
                    .setMessage(message)
                    .setPositiveButton("Open app settings") { _, _ ->
                        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
                    }
                    .setNegativeButton(android.R.string.cancel, null)
                    .show()
            }
        }
    }

    @Deprecated("Activity result API remains available without an additional AndroidX dependency.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == TOOL_AUTH) {
            finishDeviceAuth(resultCode == RESULT_OK)
            return
        }
        if (requestCode == TOOL_REGISTRATION_VERIFY) {
            val matchedAt = data?.getLongExtra(EXTRA_MATCH_TIME, -1L) ?: -1L
            if (registrationVerified != null && resultCode == RESULT_OK && matchedAt >= 0L &&
                SystemClock.elapsedRealtime() - matchedAt in 0L until 120_000L &&
                data?.getStringExtra(EXTRA_REGISTRATION_MATCH) == intent.getStringExtra(EXTRA_TOOL)) {
                registrationDeadline = matchedAt + 120_000L
                if (resumed) resumeRegistrationHandoff()
            } else {
                registrationVerified = null
                registrationDeadline = null
                status("Provider handoff cancelled or expired. You can review the form again.")
            }
            return
        }
        if (requestCode != TOOL_DOCUMENT) return
        val callback = documentResult
        val cancelled = documentCancelled
        documentResult = null
        documentCancelled = null
        val uri = data?.data
        // Android usually dispatches the picker result before onResume. Starting work while
        // paused used to lose quick responses, including text imports and spoken feedback.
        val deliver: () -> Unit = {
            if (resultCode == RESULT_OK && uri != null) callback?.invoke(uri)
            else {
                status("File selection cancelled.")
                cancelled?.invoke()
            }
        }
        if (resumed) deliver() else documentReady = deliver
    }

    override fun onDestroy() {
        registrationVerified = null
        registrationDeadline = null
        documentResult = null
        documentCancelled = null
        documentReady = null
        deviceAuthAction = null
        authenticatedAction = null
        authCancellation?.cancel()
        authCancellation = null
        super.onDestroy()
    }

    companion object {
        const val EXTRA_TOOL = "guide_agent_tool"
        const val EXTRA_REQUEST = "guide_agent_request"
        const val EXTRA_VOICE_REQUEST = "guide_agent_voice_request"
        const val EXTRA_RETURN_TO_PAYMENT = "guide_agent_return_to_payment"
        internal const val EXTRA_REGISTRATION_MATCH = "guide_agent_registration_match"
        private const val EXTRA_MATCH_TIME = "guide_agent_match_time"
        private const val TOOL_REGISTRATION_VERIFY = 64
        private const val TOOL_PERMISSION = 61
        private const val TOOL_DOCUMENT = 62
        private const val TOOL_AUTH = 63
    }
}
