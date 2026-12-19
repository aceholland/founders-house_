package org.guideagent.ui

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.CheckBox
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.Spinner
import android.widget.TextView
import org.guideagent.R
import org.guideagent.assistant.AssistantCommand
import org.guideagent.assistant.AssistantCommands
import org.guideagent.assistant.AssistantLanguage
import org.guideagent.assistant.BundledVoiceInput
import org.guideagent.assistant.CommandSession
import org.guideagent.assistant.OfflineVoiceInput
import org.guideagent.assistant.RequestSource
import org.guideagent.assistant.SemanticModeMatcher
import org.guideagent.assistant.VoiceOutcome
import org.guideagent.core.AgentRuntime
import org.guideagent.core.AdditionalTool
import org.guideagent.core.AssistancePersonalization
import org.guideagent.core.AssistantInput
import org.guideagent.core.FeedbackEvent
import org.guideagent.core.GestureAction
import org.guideagent.core.GuideAid
import org.guideagent.core.Haptic
import org.guideagent.core.Mode
import org.guideagent.core.ModeRouter
import org.guideagent.core.MonitoringSession
import org.guideagent.core.Priority
import org.guideagent.core.Profile
import org.guideagent.core.localizeAlert
import org.guideagent.modules.control.ControlService
import org.guideagent.modules.extended.InlineGuideVoiceDialog
import org.guideagent.modules.extended.VoiceTemplateStore
import org.guideagent.modules.extended.VoiceModels
import org.guideagent.modules.extended.GuideRouteHandoff
import org.guideagent.modules.extended.RouteGuideContext
import org.guideagent.modules.guide.GuideModule
import org.guideagent.modules.guide.GuideObjective
import org.guideagent.modules.sound.SoundModule
import kotlin.math.roundToInt

class MainActivity : Activity() {
    private val ui by lazy { GuideUi(this) }
    private val main = Handler(Looper.getMainLooper())
    private lateinit var runtime: AgentRuntime
    private lateinit var sound: SoundModule
    private lateinit var guide: GuideModule
    private lateinit var router: ModeRouter
    private lateinit var matcher: SemanticModeMatcher
    private lateinit var voiceInput: OfflineVoiceInput
    private lateinit var assistantPanel: AssistantPanel
    private lateinit var assistantTab: Button
    private lateinit var settingsTab: Button
    private lateinit var settingsPage: ScrollView
    private lateinit var alert: TextView
    private lateinit var modeText: TextView
    private lateinit var sensorText: TextView
    private lateinit var testFeedbackButton: Button
    private lateinit var feedbackNote: TextView
    private val monitoring = MonitoringSession(SystemClock::elapsedRealtime)
    private var operationNumber = 0L
    private var waitingPromptGiven = false
    private var pendingReadyCue = false
    private val statusTick = object : Runnable {
        override fun run() {
            if (!resumed || monitoring.mode == Mode.IDLE) return
            displaySensorStatus()
            val state = monitoring.state()
            if (!waitingPromptGiven && !soundPausedForVoice &&
                (state == MonitoringSession.State.WAITING || state == MonitoringSession.State.STALLED)) {
                waitingPromptGiven = true
                confirmOperation(homeSensorStatus(), Haptic.TOUCH_ATTENTION)
            }
            main.postDelayed(this, 2_000L)
        }
    }
    private lateinit var alertPanel: LinearLayout
    private lateinit var stopButton: Button
    private var sensorStatus = ""
    private lateinit var guideVoiceButton: Button
    private lateinit var brailleAlertButton: Button
    private var inlineGuideVoice: InlineGuideVoiceDialog? = null
    private var operatingHelp: AlertDialog? = null
    private lateinit var profileSummary: TextView
    private lateinit var speechCheck: CheckBox
    private lateinit var vibrationCheck: CheckBox
    private lateinit var largeTextCheck: CheckBox
    private lateinit var historyCheck: CheckBox
    private lateinit var historyStatus: TextView
    private lateinit var inputSpinner: Spinner
    private lateinit var sensitivitySlider: SeekBar
    private lateinit var brailleCheck: CheckBox
    private var profileUpdate = false
    private var resumed = false
    private var permissionMode: ModeRequest? = null
    private var pendingStart: ModeRequest? = null
    private var pendingVoiceStart = false
    private var pendingGuideVoiceStart = false
    private var voicePermissionOpen = false
    private var keyboardVisible = false
    private var currentAlert: FeedbackEvent? = null
    private var suggestedMode: Mode? = null
    private var voiceAvailable = false
    private var voiceStarting = false
    private var setupInput: OfflineVoiceInput? = null
    private var setupStatus: TextView? = null
    private var waitingSetup = false
    private var setupToken = 0
    private var soundPausedForVoice = false
    private var voiceGeneration = 0
    private var continuous: BundledVoiceInput? = null
    private var sessionPermission = false
    private var routingSessionCommand = false
    private var resumeAfterCameraConsent = false
    private var additionalToolOpen = false
    private var homeFeedbackListener: ((FeedbackEvent?) -> Unit)? = null

    private data class ModeRequest(val mode: Mode, val fromAssistant: Boolean)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        runtime = AgentRuntime.get(this)
        savedInstanceState?.getString("permission_mode")?.let { name ->
            Mode.entries.firstOrNull { it.name == name && it != Mode.IDLE }?.let { mode ->
                permissionMode = ModeRequest(mode, savedInstanceState.getBoolean("permission_from_assistant"))
            }
        }
        when {
            !runtime.store.introductionAccepted -> showIntroduction()
            !runtime.store.personalizationCompleted -> showPersonalizationSetup()
            else -> showHome()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        permissionMode?.let { pending ->
            outState.putString("permission_mode", pending.mode.name)
            outState.putBoolean("permission_from_assistant", pending.fromAssistant)
        }
    }

    private fun base(): LinearLayout = ui.column().apply {
        setBackgroundColor(ui.background)
        setPadding(ui.dp(20), ui.dp(20), ui.dp(20), ui.dp(20))
    }

    private fun showIntroduction() {
        val content = base().apply {
            addView(ui.label("Guide Agent", 34, ui.primary, true))
            ui.addBlock(this, ui.label("Choose a tool to check for obstacles, notice sounds, or control your phone with head and face gestures.", 20, ui.primary))
            addView(ui.label("Before using Guide", 21, ui.primary, true))
            addView(ui.label("This demo can miss obstacles and drops. Keep using your cane, guide dog or other mobility aid. Use your usual support for stairs, road crossings and navigation.", 18, ui.secondary))
            addView(ui.button("I understand — continue", true) {
                runtime.store.introductionAccepted = true
                showPersonalizationSetup()
            })
            addView(ui.button("Privacy and permissions", false, ::showPrivacyDetails))
            addView(ui.label("Guide can use Google Play Services for AR (ARCore), provided by Google under the Google Privacy Policy (policies.google.com/privacy).", 16, ui.secondary))
        }
        setContentView(ScrollView(this).apply { isFillViewport = true; addView(content) })
    }

    private fun showPrivacyDetails() {
        AlertDialog.Builder(this)
            .setTitle("Privacy and permissions")
            .setMessage("Camera images and microphone audio are processed on this phone. Guide uses the rear camera, Hands-free uses the front camera, and Sound uses the microphone. Android asks for permission when you start a tool that needs it.\n\nRecent requests and replies can be saved on this phone. You can turn history off or clear it in settings.\n\nGuide can use Google Play Services for AR (ARCore), provided by Google under the Google Privacy Policy (policies.google.com/privacy).")
            .setPositiveButton("Done", null)
            .show()
    }

    private fun showPersonalizationSetup() {
        val form = PersonalizationForm(this, ui, runtime.profile, !runtime.store.hasSavedProfile)
        setupInput = OfflineVoiceInput(this)
        setupStatus = ui.label("", 18, ui.secondary).apply {
            visibility = View.GONE
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        val content = base().apply {
            addView(ui.label("Choose your assistance", 30, ui.primary, true))
            addView(ui.button("Set up by voice", false) {
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
                    listenForSetup()
                else requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), SETUP_PERMISSION)
            })
            addView(setupStatus)
            addView(form.view)
            addView(ui.button("Save my preferences", true) {
                endSetup()
                val saved = runtime.updateProfile(form.selectedProfile())
                val completed = runCatching { runtime.store.personalizationCompleted = true }.isSuccess
                showHome()
                if (!saved || !completed) showSensorStatus("Preferences are active for this session. Local storage could not save them.")
            })
        }
        setContentView(ScrollView(this).apply { isFillViewport = true; addView(content) })
    }

    private fun endSetup() {
        setupToken++
        waitingSetup = false
        setupInput?.cancel()
        setupInput = null
        setupStatus = null
        runtime.cancelAssistantSpeech()
    }

    private fun setupNote(message: String) {
        setupStatus?.apply { text = message; visibility = View.VISIBLE }
    }

    private fun listenForSetup() {
        val input = setupInput ?: return
        val token = ++setupToken
        input.cancel()
        val prompt = "Say vision, hearing, mobility, or a combination to save. Vision or mobility alone starts voice control. Say stop to finish."
        setupNote(prompt)
        fun start() {
            if (!resumed || setupToken != token) return
            input.listen("en-IN", ::setupNote) { result ->
                if (setupToken != token) return@listen
                val needs = AssistancePersonalization.spokenChoices((result as? VoiceOutcome.Transcript)?.text.orEmpty())
                if (needs.isEmpty()) {
                    val note = (result as? VoiceOutcome.Failure)?.message ?: "Choice unclear. Try Set up by voice again."
                    setupNote(note)
                    runtime.announceAssistant(note)
                } else {
                    endSetup()
                    val saved = runtime.updateProfile(AssistancePersonalization.apply(runtime.profile, needs, true))
                    val completed = runCatching { runtime.store.personalizationCompleted = true }.isSuccess
                    showHome()
                    if (!saved || !completed) showSensorStatus("Preferences are active for this session only.")
                    if (runtime.profile.assistantInput == AssistantInput.VOICE_FIRST && supportsSession()) {
                        assistantPanel.openVoiceSession()
                    } else confirmOperation(AssistancePersonalization.summary(runtime.profile), Haptic.ACTION)
                }
            }
        }
        if (!runtime.speakPrompt(prompt, "en-IN", { start() }, { start() })) start()
    }

    private fun showHome() {
        val compactLayout = resources.configuration.fontScale >= 1.3f ||
            resources.configuration.screenHeightDp in 1..599
        val root = ui.column().apply {
            setBackgroundColor(ui.background)
            setPadding(ui.dp(16), ui.dp(10), ui.dp(16), ui.dp(10))
        }
        val header = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            visibility = if (compactLayout) View.GONE else View.VISIBLE
            val logo = ImageView(this@MainActivity).apply {
                setImageResource(R.drawable.ic_guide_agent)
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }
            addView(logo, LinearLayout.LayoutParams(ui.dp(36), ui.dp(36)).apply {
                marginEnd = ui.dp(8)
            })
            addView(ui.label("Guide Agent", 26, ui.primary, true), LinearLayout.LayoutParams(0, -2, 1f))
            addView(ui.badge("Offline", ui.green), LinearLayout.LayoutParams(-2, -2).apply {
                marginStart = ui.dp(6)
            })
        }
        root.addView(header, LinearLayout.LayoutParams(-1, -2))

        alertPanel = ui.column().apply {
            setPadding(ui.dp(14), ui.dp(10), ui.dp(14), ui.dp(10))
            background = ui.surface(ui.panel, ui.divider, radius = 22)
        }
        modeText = ui.badge("Mode: paused", ui.neutral)
        stopButton = ui.button("Stop", true) { stopActiveMode(false) }.apply {
            contentDescription = "Stop active mode"
            gravity = Gravity.CENTER
            textSize = 16f
            minHeight = ui.dp(48)
            minimumHeight = ui.dp(48)
            setPadding(ui.dp(12), ui.dp(6), ui.dp(12), ui.dp(6))
            ui.setButtonIcon(this, R.drawable.ic_stop, ui.panel, 18)
        }
        val statusHeader = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            val modeChip = FrameLayout(this@MainActivity).apply {
                addView(modeText, FrameLayout.LayoutParams(-2, -2, Gravity.START or Gravity.CENTER_VERTICAL))
            }
            addView(modeChip, LinearLayout.LayoutParams(0, -2, 1f).apply {
                marginEnd = ui.dp(8)
            })
            addView(stopButton, LinearLayout.LayoutParams(-2, -2))
        }
        alert = ui.label("Ready", 26, ui.primary, true).apply {
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        sensorText = ui.label("", 18, ui.primary)
        alertPanel.addView(statusHeader)
        val statusBody = ui.column()
        statusBody.addView(alert)
        statusBody.addView(sensorText)
        feedbackNote = ui.label("", 18, ui.primary).apply {
            visibility = View.GONE
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        statusBody.addView(feedbackNote)
        testFeedbackButton = ui.textButton("Test feedback", ::testFeedback).apply {
            setPadding(ui.dp(4), ui.dp(6), ui.dp(4), ui.dp(6))
            minimumHeight = ui.dp(48)
            minHeight = ui.dp(48)
        }
        statusBody.addView(testFeedbackButton)
        guideVoiceButton = ui.button("Verified guide voice command", false, ::openInlineGuideVoice).apply {
            visibility = View.GONE
        }
        statusBody.addView(guideVoiceButton)
        brailleAlertButton = ui.button("Pause and read alert in Braille", false) {
            openAdditionalTool(AdditionalTool.BRAILLE, AdditionalTool.BRAILLE.request)
        }.apply { visibility = View.GONE }
        statusBody.addView(brailleAlertButton)
        // Large text and long sensor messages can scroll without moving the Stop button.
        val statusScroll = object : ScrollView(this) {
            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                val maxHeight = ui.dp(resources.configuration.screenHeightDp.coerceAtLeast(1) / 3)
                val available = if (MeasureSpec.getMode(heightMeasureSpec) == MeasureSpec.UNSPECIFIED)
                    maxHeight else minOf(maxHeight, MeasureSpec.getSize(heightMeasureSpec))
                super.onMeasure(widthMeasureSpec, MeasureSpec.makeMeasureSpec(available, MeasureSpec.AT_MOST))
            }
        }
        statusScroll.addView(statusBody)
        alertPanel.addView(statusScroll)
        root.addView(alertPanel, LinearLayout.LayoutParams(-1, -2).apply {
            topMargin = ui.dp(6)
            bottomMargin = ui.dp(6)
        })

        assistantTab = ui.navigationButton("Assistant", R.drawable.ic_assistant_tab, true) {
            closeConversation()
            showPage(true)
        }
        settingsTab = ui.navigationButton("Modes & settings", R.drawable.ic_settings_tab, false) { showPage(false) }
        val tabs = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            background = ui.surface(ui.panel, ui.divider, radius = 20)
            setPadding(ui.dp(4), ui.dp(4), ui.dp(4), ui.dp(4))
            addView(assistantTab, LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = ui.dp(3) })
            addView(settingsTab, LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = ui.dp(3) })
        }

        val surfaceContainer = FrameLayout(this)
        sound = SoundModule(this, runtime, ::showSensorStatus, onSample = { sampleReceived(Mode.SOUND) }) {
            screenModeEnded(Mode.SOUND)
        }
        guide = GuideModule(this, runtime, surfaceContainer, ::showSensorStatus,
            onSample = { sampleReceived(Mode.GUIDE) }) { screenModeEnded(Mode.GUIDE) }
        router = ModeRouter(if (runtime.controlActive) Mode.CONTROL else Mode.IDLE,
            runtime.feedback, start = ::startMode, stop = ::stopMode, changed = ::showMode)
        matcher = SemanticModeMatcher(this)
        voiceInput = OfflineVoiceInput(this)
        voiceAvailable = voiceInput.isAvailable(runtime.profile.language)

        assistantPanel = AssistantPanel(this, ui, ::submitAssistantRequest, ::onVoiceTap, !compactLayout,
            runtime::playTouchCue, runtime.hasVibrator(), onMode = { mode -> requestMode(mode, false) },
            onShortcut = { tool -> openAdditionalTool(tool, tool.request) },
            onConversation = ::requestVoiceSession,
            onMoreTools = { openAdditionalTool(AdditionalTool.HUB, AdditionalTool.HUB.request) },
            onHelp = ::showOperatingHelp, onLeaveChat = { closeConversation() })
        val pages = FrameLayout(this)
        settingsPage = ScrollView(this).apply {
            isFillViewport = true
            addView(buildSettings())
        }
        pages.addView(assistantPanel.view, FrameLayout.LayoutParams(-1, -1))
        pages.addView(settingsPage, FrameLayout.LayoutParams(-1, -1))
        root.addView(pages, LinearLayout.LayoutParams(-1, 0, 1f))
        root.addView(tabs, LinearLayout.LayoutParams(-1, -2).apply {
            topMargin = ui.dp(8)
        })
        root.addView(surfaceContainer, 1, 1)

        fun showKeyboardLayout(showing: Boolean) {
            if (keyboardVisible == showing) return
            keyboardVisible = showing
            header.visibility = if (compactLayout || showing) View.GONE else View.VISIBLE
            tabs.visibility = if (showing) View.GONE else View.VISIBLE
            displaySensorStatus()
        }
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener { _, insets ->
                showKeyboardLayout(insets.isVisible(WindowInsets.Type.ime()))
                insets
            }
        } else {
            val visibleFrame = Rect()
            root.viewTreeObserver.addOnGlobalLayoutListener {
                root.getWindowVisibleDisplayFrame(visibleFrame)
                showKeyboardLayout(root.rootView.height - visibleFrame.bottom > ui.dp(120))
            }
        }
        setContentView(root)
        assistantPanel.updateProfile(runtime.profile)
        assistantPanel.restoreMessages(runtime.assistant.recentMessages())
        runtime.assistant.storageListener = {
            main.post { if (!isDestroyed) updateHistoryStatus() }
        }
        homeFeedbackListener = { event ->
            val newWarning = event != null && event.priority >= Priority.WARNING && currentAlert != event
            currentAlert = event
            if (event != null) clearOperationNote()
            if (event != null && event.priority >= Priority.WARNING) operatingHelp?.dismiss()
            else operatingHelp?.getButton(AlertDialog.BUTTON_NEUTRAL)?.visibility =
                if (event == null) View.VISIBLE else View.GONE
            renderAlert()
            if (newWarning) statusScroll.post { statusScroll.scrollTo(0, 0) }
            if (event != null && event.priority >= Priority.WARNING && inlineGuideVoice != null) {
                main.post {
                    if (inlineGuideVoice != null) {
                        inlineGuideVoice?.dismiss()
                        assistantReply("Verified guide voice request interrupted by a live hazard alert.", speak = false)
                    }
                }
            }
            if (event != null && event.priority >= Priority.WARNING && voiceInProgress() && continuous == null) {
                main.post {
                    if (voiceInProgress()) {
                        cancelVoice(true)
                        assistantReply(phrase("Voice request interrupted by a sensor alert.",
                            "सेंसर अलर्ट के कारण आवाज़ का अनुरोध रुका।"), speak = false)
                    }
                }
            }
        }
        runtime.text.listener = homeFeedbackListener
        runtime.controlListener = { active, message ->
            val wasControl = router.mode == Mode.CONTROL
            if (!active) router.controlEnded()
            if (router.mode == Mode.CONTROL || !active) showSensorStatus(message)
            if (!active && wasControl) {
                if (message == "Control paused") runtime.playTouchCue(Haptic.TOUCH_PAUSED)
                else if (resumed) confirmOperation(message, Haptic.TOUCH_ATTENTION)
            }
        }
        runtime.controlSampleListener = { sampleReceived(Mode.CONTROL) }
        if (runtime.controlActive) monitoring.start(Mode.CONTROL)
        showPage(true)
        showMode(router.mode)
        if (runtime.controlActive) showSensorStatus(runtime.controlStatus)
    }

    private fun buildSettings(): LinearLayout {
        val controls = ui.column()
        controls.addView(ui.label("Settings", 28, ui.primary, true))
        profileSummary = ui.label(AssistancePersonalization.summary(runtime.profile), 18, ui.secondary)
        controls.addView(profileSummary)
        controls.addView(ui.button("Change assistance needs", true) { editPersonalization(false) })

        val feedbackCard = settingsSection(controls, "feedback and language")
        feedbackCard.apply {
            addView(ui.label("Preferred interaction", 20, ui.primary, true))
            inputSpinner = addSpinner(this, "Preferred interaction", AssistantInput.entries.map { it.title },
                AssistantInput.entries.indexOf(runtime.profile.assistantInput)) { index ->
                val input = AssistantInput.entries[index]
                if (!profileUpdate && input != runtime.profile.assistantInput) {
                    save(runtime.profile.copy(assistantInput = input,
                        vibration = runtime.profile.vibration || input == AssistantInput.HAPTIC_FIRST))
                }
            }
            addView(ui.label("Alert language", 20, ui.primary, true))
            addSpinner(this, "Alert language", listOf("English (India)", "English (US)", "Hindi"),
                listOf("en-IN", "en-US", "hi-IN").indexOf(runtime.profile.language).coerceAtLeast(0)) { index ->
                save(runtime.profile.copy(language = listOf("en-IN", "en-US", "hi-IN")[index]))
            }
        }
        feedbackCard.addView(ui.label("Feedback channels", 21, ui.primary, true))
        speechCheck = ui.checkBox("Speech (offline installed voice)", runtime.profile.speech)
        vibrationCheck = ui.checkBox("Vibration", runtime.profile.vibration)
        largeTextCheck = ui.checkBox("Large on-screen alert", runtime.profile.largeText)
        feedbackCard.addView(speechCheck)
        feedbackCard.addView(vibrationCheck)
        feedbackCard.addView(largeTextCheck)
        brailleCheck = ui.checkBox("Prepare tactile Braille for current alerts", runtime.profile.brailleAlerts)
        feedbackCard.addView(brailleCheck)
        brailleCheck.setOnCheckedChangeListener { _, checked ->
            if (!profileUpdate && checked != runtime.profile.brailleAlerts) save(runtime.profile.copy(brailleAlerts = checked))
        }
        val channelListener = android.widget.CompoundButton.OnCheckedChangeListener { button, _ ->
            if (!profileUpdate) {
                if (!speechCheck.isChecked && !vibrationCheck.isChecked && !largeTextCheck.isChecked) {
                    profileUpdate = true
                    button.isChecked = true
                    profileUpdate = false
                    showSensorStatus("Keep at least one feedback channel enabled.")
                } else {
                    save(runtime.profile.copy(speech = speechCheck.isChecked, vibration = vibrationCheck.isChecked,
                        largeText = largeTextCheck.isChecked))
                }
            }
        }
        speechCheck.setOnCheckedChangeListener(channelListener)
        vibrationCheck.setOnCheckedChangeListener(channelListener)
        largeTextCheck.setOnCheckedChangeListener(channelListener)
        feedbackCard.addView(ui.label("Install your preferred offline Android text-to-speech voice before the demo. Large text and vibration remain available when speech is unavailable.", 16, ui.secondary))
        val sensitivityCard = settingsSection(controls, "Guide and sound settings")
        sensitivitySlider = addSlider(sensitivityCard, "Guide and sound sensitivity", 100,
            (runtime.profile.sensitivity * 100).roundToInt(), { "$it%" }) {
            save(runtime.profile.copy(sensitivity = it / 100f))
        }
        sensitivityCard.apply {
            addView(ui.label("Guide travel and clearance", 21, ui.primary, true))
            addView(ui.label("Mobility aid", 18, ui.primary, true))
            addSpinner(this, "Mobility aid", GuideAid.entries.map { it.title },
                GuideAid.entries.indexOf(runtime.profile.guideAid)) { selection ->
                val aid = GuideAid.entries[selection]
                if (aid != runtime.profile.guideAid) save(runtime.profile.copy(guideAid = aid))
            }
            addSlider(this, "Body or device width", 120, runtime.profile.guideWidthCm - 40,
                { "${it + 40} cm" }) { save(runtime.profile.copy(guideWidthCm = it + 40)) }
            addSlider(this, "Phone mount height", 115, runtime.profile.guideMountCm - 45,
                { "${it + 45} cm" }) { save(runtime.profile.copy(guideMountCm = it + 45)) }
            addView(ui.label("Set your actual device width and viewing height. The guide adds clearance margins and warns about observed terrain. Keep using your cane or mobility aid.", 16, ui.primary))
            val spatial = ui.checkBox("Directional stereo tones (headphones optional)", runtime.profile.spatialTones)
            addView(spatial)
            spatial.setOnCheckedChangeListener { _, checked ->
                if (checked != runtime.profile.spatialTones) save(runtime.profile.copy(spatialTones = checked))
            }
        }
        settingsSection(controls, "hands-free settings").apply {
            addView(ui.button("Enable hands-free accessibility service", false, ::openAccessibilitySettings))
            addView(ui.button("Recenter head pointer", false) {
                if (runtime.controlActive) ControlService.instance?.recenter()
                else showSensorStatus("Start Control mode first.")
            })
            addView(ui.checkBox("Click after moving the pointer and holding it still", runtime.profile.dwellClick).apply {
                setOnCheckedChangeListener { _, enabled -> save(runtime.profile.copy(dwellClick = enabled)) }
            })
            addSlider(this, "Pointer dwell time", 19, (runtime.profile.dwellMs - 600) / 100,
                { "${600 + 100*it} ms" }) { save(runtime.profile.copy(dwellMs = 600 + 100*it)) }
            addSlider(this, "Gesture size", 70, (runtime.profile.gestureSize * 100).toInt() - 15,
                { "${it + 15}%" }) { save(runtime.profile.copy(gestureSize = (it + 15) / 100f)) }
            addSlider(this, "Gesture hold time", 13, (runtime.profile.holdMs - 200) / 100,
                { "${200 + it * 100} ms" }) { save(runtime.profile.copy(holdMs = 200 + it * 100)) }
            val actions = GestureAction.entries
            val actionLabels = listOf("Click pointer", "Back", "Home", "Scroll down", "None", "Open voice workflows",
                "Start obstacle Guide", "Start sound alerts", "Open trusted contact")
            addView(ui.label("Smile action", 18, ui.primary, true))
            addSpinner(this, "Smile action", actionLabels, actions.indexOf(runtime.profile.smile)) {
                save(runtime.profile.copy(smile = actions[it]))
            }
            addView(ui.label("Head-turn action", 18, ui.primary, true))
            addSpinner(this, "Head-turn action", actionLabels, actions.indexOf(runtime.profile.headTurn)) {
                save(runtime.profile.copy(headTurn = actions[it]))
            }
            addView(ui.label("Hold your face neutral during calibration, move your head to position the cursor, then hold the selected gesture. Release before performing it again.", 17, ui.secondary))
        }
        settingsSection(controls, "privacy and history").apply {
            historyCheck = ui.checkBox("Save recent requests on this phone", runtime.profile.keepRequestHistory)
            addView(historyCheck)
            historyCheck.setOnCheckedChangeListener { _, checked ->
                if (!profileUpdate) save(runtime.profile.copy(keepRequestHistory = checked))
            }
            historyStatus = ui.label("", 16, ui.secondary)
            addView(historyStatus)
            addView(ui.button("Clear request history", false, ::confirmClearHistory))
            addView(ui.button("Privacy and permissions", false, ::showPrivacyDetails))
            updateHistoryStatus()
        }
        return controls
    }

    private fun settingsSection(parent: LinearLayout, name: String): LinearLayout {
        val body = ui.column().apply {
            visibility = View.GONE
            setPadding(ui.dp(12), ui.dp(4), ui.dp(12), ui.dp(12))
        }
        val toggle = ui.button("Show $name", false) {}
        toggle.setOnClickListener {
            val opening = body.visibility != View.VISIBLE
            body.visibility = if (opening) View.VISIBLE else View.GONE
            toggle.text = if (opening) "Hide $name" else "Show $name"
        }
        parent.addView(toggle)
        parent.addView(body)
        return body
    }

    private fun showPage(assistant: Boolean) {
        if (!assistant) {
            assistantPanel.hideKeyboard()
            cancelVoice(true)
            cancelInterpretation()
        }
        assistantPanel.view.visibility = if (assistant) View.VISIBLE else View.GONE
        settingsPage.visibility = if (assistant) View.GONE else View.VISIBLE
        if (assistant) assistantPanel.showTouchControls()
        ui.styleNavigation(assistantTab, assistant, R.drawable.ic_assistant_tab)
        ui.styleNavigation(settingsTab, !assistant, R.drawable.ic_settings_tab)
        displaySensorStatus()
    }

    private fun showOperatingHelp() {
        if (runtime.feedback.current?.priority in setOf(Priority.WARNING, Priority.DANGER)) {
            runtime.repeatCurrentAlert()
            return
        }
        val instructions = ui.column().apply {
            setPadding(ui.dp(24), ui.dp(8), ui.dp(24), ui.dp(8))
            if (runtime.profile.assistantInput == AssistantInput.HAPTIC_FIRST) {
                addView(ui.label("Touch and vibration", 20, ui.primary, true))
                addView(ui.label("Tap Next tool to choose, then Start. Feel selection plays two quick pulses followed by one for Guide, two for Sound or three for Control. One long pulse means paused. Two longer pulses mean attention is needed. Tap Repeat alert to replay the current alert. ${getString(R.string.tactile_priority)}", 17, ui.secondary))
            }
            addView(ui.label("Check obstacles ahead", 20, ui.primary, true))
            addView(ui.label("Allow camera access. Hold the phone upright with the rear camera facing ahead. Start while stationary and keep using your cane or mobility aid.", 17, ui.secondary))
            addView(ui.label("Listen for sounds", 20, ui.primary, true))
            addView(ui.label("Allow microphone access and keep Guide Agent open. Play a doorbell or horn from another device at a comfortable volume. Recognized sounds trigger your chosen alerts.", 17, ui.secondary))
            addView(ui.label("Start hands-free control", 20, ui.primary, true))
            addView(ui.label("Enable Guide Agent in Android Accessibility settings. Return here and start hands-free control again. Allow the camera and face the front camera to center the pointer.", 17, ui.secondary))
            addView(ui.label("Ask Guide Agent", 20, ui.primary, true))
            addView(ui.label("Type a request such as “Read printed text” and tap Send. If offline voice input is available, tap Speak a request. Choose More assistance tools to browse.", 17, ui.secondary))
            addView(ui.label("Stop or change settings", 20, ui.primary, true))
            addView(ui.label("Tap Stop to end an active mode. Tap Change tool to switch. Open Modes & settings to change your assistance needs, voice, vibration or large text.", 17, ui.secondary))
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("How to use")
            .setView(ScrollView(this).apply { addView(instructions) })
            .setPositiveButton("Done", null)
            .setNeutralButton("Test feedback") { _, _ -> testFeedback() }
            .create()
        operatingHelp = dialog
        dialog.setOnDismissListener { if (operatingHelp === dialog) operatingHelp = null }
        dialog.show()
        if (runtime.feedback.current != null) dialog.getButton(AlertDialog.BUTTON_NEUTRAL).visibility = View.GONE
    }

    private fun closeConversation(): Boolean {
        if (!assistantPanel.leaveConversation()) return false
        cancelVoice(true)
        cancelInterpretation()
        return true
    }

    @Deprecated("Used for Android versions supported by this Activity")
    override fun onBackPressed() {
        if (::settingsPage.isInitialized && settingsPage.visibility == View.VISIBLE) {
            showPage(true)
            return
        }
        if (::assistantPanel.isInitialized && closeConversation()) return
        super.onBackPressed()
    }

    private fun editPersonalization(fromAssistant: Boolean) {
        cancelVoice(true)
        cancelInterpretation()
        assistantPanel.hideKeyboard()
        val form = PersonalizationForm(this, ui, runtime.profile, false)
        form.view.setPadding(ui.dp(20), ui.dp(12), ui.dp(20), ui.dp(12))
        val scroll = ScrollView(this).apply { addView(form.view) }
        AlertDialog.Builder(this)
            .setTitle("Personalize assistance")
            .setView(scroll)
            .setPositiveButton("Save preferences") { _, _ ->
                save(form.selectedProfile())
                if (fromAssistant) assistantReply(phrase("Your assistance preferences are saved. ${AssistantLanguage.help(runtime.profile)}",
                    "आपकी सहायता की सेटिंग सहेज ली गई हैं। ${AssistantLanguage.help(runtime.profile)}"))
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun submitAssistantRequest(raw: String, source: RequestSource) {
        val request = runtime.assistant.receive(raw, source) ?: return
        if (!routingSessionCommand) cancelVoice(true)
        runtime.cancelAssistantSpeech()
        assistantPanel.hideKeyboard()
        val previousSuggestion = suggestedMode
        cancelInterpretation()
        assistantPanel.addUserMessage(request.text, source)
        when (val command = request.command) {
            is AssistantCommand.UseTool -> requestMode(command.mode, true)
            is AssistantCommand.OpenAdditional -> openAdditionalTool(command.tool, request.text, source == RequestSource.VOICE)
            is AssistantCommand.GuideHeading -> {
                guide.setObjective(GuideObjective.Heading(command.direction))
                if (router.mode != Mode.GUIDE) requestMode(Mode.GUIDE, true)
                else assistantReply("Looking at the ${command.direction.spoken} corridor. Stop and check each observation.")
            }
            is AssistantCommand.GuideTarget -> {
                guide.setObjective(GuideObjective.Target(command.label))
                if (router.mode != Mode.GUIDE) requestMode(Mode.GUIDE, true)
                else assistantReply("Looking for ${command.label}. Keep the phone pointed ahead and stop if there is a hazard.")
            }
            AssistantCommand.GuideExplain -> assistantReply(guide.describeGuidance(),
                repeatAlert = runtime.feedback.current?.priority == Priority.DANGER)
            AssistantCommand.ClearGuideGoal -> {
                guide.setObjective(null)
                assistantReply("Guide goal cleared. Environmental alerts continue when Guide is active.")
            }
            AssistantCommand.VerifyGuideVoice -> openInlineGuideVoice()
            AssistantCommand.StartPreferred -> {
                val routeContext = RouteGuideContext.snapshot()
                val preferred = if (routeContext != null) Mode.GUIDE
                    else AssistancePersonalization.preferredMode(runtime.profile)
                if (preferred != null) requestMode(preferred, true)
                else assistantReply(AssistantLanguage.help(runtime.profile))
            }
            AssistantCommand.Stop -> stopActiveMode(true)
            AssistantCommand.Status -> replyWithStatus()
            AssistantCommand.Help -> assistantReply(AssistantLanguage.help(runtime.profile))
            AssistantCommand.Settings -> {
                assistantReply(phrase("Here are all your modes and settings.", "यहाँ सभी मोड और सेटिंग्स हैं।"))
                showPage(false)
            }
            AssistantCommand.Personalize -> editPersonalization(true)
            AssistantCommand.EnableControlService -> openAccessibilitySettings()
            AssistantCommand.Recenter -> {
                if (runtime.controlActive) {
                    ControlService.instance?.recenter()
                    assistantReply(phrase("Center your face to recalibrate the pointer.", "पॉइंटर के लिए अपना चेहरा बीच में रखें।"))
                } else assistantReply(phrase("Start hands-free control first.", "पहले हैंड्स-फ्री कंट्रोल शुरू करें।"))
            }
            is AssistantCommand.SetChannel -> {
                val updated = command.applyTo(runtime.profile)
                if (updated == null) assistantReply(phrase("Keep at least one feedback channel enabled.",
                    "कम से कम एक अलर्ट माध्यम चालू रखें।"))
                else {
                    save(updated)
                    assistantReply(phrase("Feedback preferences updated.", "अलर्ट की सेटिंग बदल गई है।"))
                }
            }
            is AssistantCommand.SetSensitivity -> {
                save(runtime.profile.copy(sensitivity = command.percent / 100f))
                assistantReply(phrase("Guide and sound sensitivity is ${command.percent}%.",
                    "गाइड और साउंड की संवेदनशीलता ${command.percent} प्रतिशत है।"))
            }
            AssistantCommand.Confirm -> {
                if (previousSuggestion != null) requestMode(previousSuggestion, true)
                else assistantReply(AssistantLanguage.help(runtime.profile))
            }
            AssistantCommand.Decline -> assistantReply(phrase("Choose another request or tool whenever you're ready.",
                "जब चाहें कोई दूसरी सहायता चुनें।"))
            AssistantCommand.Clarify -> assistantReply(phrase("Choose one assistance tool or say Stop. ${AssistantLanguage.help(runtime.profile)}",
                "एक सहायता मोड चुनें या रुकिए कहें। ${AssistantLanguage.help(runtime.profile)}"))
            AssistantCommand.Unknown -> interpretSuggestion(request.text)
        }
    }

    private fun interpretSuggestion(request: String) {
        if (!AssistantCommands.canSuggestFromEmbedding(request) || runtime.feedback.current?.priority == Priority.DANGER) {
            assistantReply(AssistantLanguage.help(runtime.profile))
            return
        }
        assistantPanel.setBusy(true)
        matcher.suggest(request) { mode ->
            assistantPanel.setBusy(false)
            if (!resumed || mode == null) {
                if (resumed) assistantReply(AssistantLanguage.help(runtime.profile))
                return@suggest
            }
            suggestedMode = mode
            val title = AssistantLanguage.toolName(runtime.profile, mode)
            assistantReply(phrase("Would you like me to start $title?", "$title शुरू करूँ?"),
                actionLabel = phrase("Start $title", "$title शुरू करें"),
                action = {
                    if (suggestedMode == mode) {
                        submitAssistantRequest(AssistantLanguage.prompt(runtime.profile, mode), RequestSource.SUGGESTION)
                    }
                })
        }
    }

    private fun assistantReply(message: String, speak: Boolean = true, repeatAlert: Boolean = false,
                               actionLabel: String? = null, action: (() -> Unit)? = null) {
        runtime.assistant.reply(message)
        assistantPanel.addReply(message, actionLabel, action)
        if (!speak) return
        if (repeatAlert && runtime.feedback.current != null) runtime.repeatCurrentAlert()
        else runtime.announceAssistant(message)
    }

    private fun replyWithStatus(cue: Haptic = Haptic.modeCue(router.mode)) {
        val event = runtime.feedback.current
        assistantReply(AssistantLanguage.status(runtime.profile, router.mode,
            event, homeSensorStatus().ifBlank { "Select a mode." }), repeatAlert = true)
        if (event == null) runtime.playTouchCue(cue)
    }

    private fun phrase(english: String, hindi: String): String = AssistantLanguage.choose(runtime.profile, english, hindi)

    private fun cancelInterpretation() {
        if (!::matcher.isInitialized) return
        matcher.cancel()
        suggestedMode = null
        assistantPanel.setBusy(false)
        assistantPanel.clearAction()
    }

    private fun requestMode(mode: Mode, fromAssistant: Boolean) {
        if (mode != Mode.GUIDE) GuideRouteHandoff.cancelPending()
        cancelInterpretation()
        if (!routingSessionCommand || mode == Mode.SOUND) cancelVoice(resumeSound = router.mode == mode)
        assistantPanel.hideKeyboard()
        if (router.mode == mode) {
            if (fromAssistant) replyWithStatus()
            else confirmOperation(homeSensorStatus(), Haptic.modeCue(mode))
            return
        }
        if (mode == Mode.CONTROL && ControlService.instance == null) {
            router.stopCurrent()
            showSensorStatus("Enable Guide Agent hands-free control in Android Accessibility settings, then return here.")
            if (!fromAssistant) confirmOperation(sensorStatus, Haptic.TOUCH_ATTENTION)
            if (fromAssistant) assistantReply(phrase("Enable the hands-free accessibility service to control your phone with your face.",
                "चेहरे से फोन चलाने के लिए एक्सेसिबिलिटी सेवा चालू करें।"),
                actionLabel = "Enable accessibility service", action = ::openAccessibilitySettings)
            else AlertDialog.Builder(this)
                .setTitle("Set up hands-free control")
                .setMessage("In Android Accessibility settings, turn on Guide Agent hands-free control. If Android marks it restricted, review the Allow restricted settings option in Guide Agent’s App info. Return here and tap Start hands-free control again.")
                .setPositiveButton("Open accessibility settings") { _, _ -> openAccessibilitySettings() }
                .setNegativeButton("Cancel", null)
                .show()
            return
        }
        val request = ModeRequest(mode, fromAssistant)
        val permission = if (mode == Mode.SOUND) Manifest.permission.RECORD_AUDIO else Manifest.permission.CAMERA
        if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) {
            router.stopCurrent()
            resumeAfterCameraConsent = mode == Mode.GUIDE && continuous != null
            permissionMode = request
            val needed = if (mode == Mode.SOUND) "microphone" else "camera"
            showSensorStatus("Waiting for $needed permission. Allow access to start this tool.")
            if (!fromAssistant) confirmOperation(sensorStatus, Haptic.TOUCH_ATTENTION)
            if (fromAssistant) assistantReply(phrase("Grant the requested sensor permission to start this tool.",
                "इस मोड के लिए आवश्यक अनुमति दें।"))
            requestPermissions(arrayOf(permission), MODE_PERMISSION)
        } else activateMode(request)
    }

    private fun activateMode(request: ModeRequest) {
        router.select(request.mode)
        if (router.mode == request.mode) {
            val starting = startingMessage(request.mode)
            if (request.fromAssistant) assistantReply(starting, speak = false)
            if (resumeAfterCameraConsent && request.mode == Mode.GUIDE && resumed) beginSession()
        } else if (runtime.feedback.current == null) {
            val reason = sensorStatus.ifBlank { "This tool could not start. Check access in Modes & settings." }
            if (request.fromAssistant) assistantReply(reason, speak = false)
            confirmOperation(reason, Haptic.TOUCH_ATTENTION)
        }
        resumeAfterCameraConsent = false
    }

    private fun stopActiveMode(fromAssistant: Boolean, confirm: Boolean = true) {
        GuideRouteHandoff.cancelPending()
        inlineGuideVoice?.dismiss()
        cancelInterpretation()
        cancelVoice(false)
        runtime.cancelAssistantSpeech()
        router.stopCurrent()
        showSensorStatus("Paused. Camera and microphone off.")
        val paused = phrase("Assistance is paused.", "सहायता रोक दी गई है।")
        if (confirm) confirmOperation(paused, Haptic.TOUCH_PAUSED)
        if (fromAssistant) assistantReply(paused, speak = false)
    }

    private fun openAccessibilitySettings() {
        stopActiveMode(false, confirm = false)
        startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
    }

    private fun openAdditionalTool(tool: AdditionalTool, request: String, byVoice: Boolean = false) {
        val wasIdle = router.mode == Mode.IDLE
        stopActiveMode(false, confirm = false)
        if (wasIdle) showSensorStatus("")
        runtime.cancelAssistantSpeech()
        additionalToolOpen = true
        startActivity(Intent(this, ToolActivity::class.java)
            .putExtra(ToolActivity.EXTRA_TOOL, tool.name)
            .putExtra(ToolActivity.EXTRA_VOICE_REQUEST, byVoice)
            .putExtra(ToolActivity.EXTRA_REQUEST, request))
    }

    private fun startMode(mode: Mode): Boolean {
        monitoring.start(mode)
        waitingPromptGiven = false
        clearOperationNote()
        showSensorStatus(startingMessage(mode))
        confirmOperation(startingMessage(mode), Haptic.ACTION)
        return when (mode) {
            Mode.IDLE -> true
            Mode.GUIDE -> {
                window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                guide.start().also { started -> if (!started) window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
            }
            Mode.SOUND -> {
                window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                sound.start()
                true
            }
            Mode.CONTROL -> ControlService.instance?.begin() == true
        }
    }

    private fun stopMode(mode: Mode) {
        when (mode) {
            Mode.IDLE -> Unit
            Mode.GUIDE -> guide.stop()
            Mode.SOUND -> sound.stop()
            Mode.CONTROL -> ControlService.instance?.stopControl()
        }
        window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    private fun screenModeEnded(mode: Mode) {
        if (router.mode != mode) return
        window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        router.screenModeEnded(mode)
        runtime.playTouchCue(Haptic.TOUCH_ATTENTION)
    }

    private fun showMode(mode: Mode) {
        if (!::modeText.isInitialized) return
        if (mode == Mode.IDLE) {
            monitoring.start(Mode.IDLE)
            pendingReadyCue = false
            clearOperationNote()
        }
        main.removeCallbacks(statusTick)
        if (mode != Mode.IDLE && resumed) main.postDelayed(statusTick, 2_000L)
        stopButton.visibility = if (mode == Mode.IDLE) View.GONE else View.VISIBLE
        assistantPanel.setActiveMode(mode)
        if (mode != Mode.GUIDE) inlineGuideVoice?.dismiss()
        if (mode == Mode.CONTROL) showSensorStatus(runtime.controlStatus)
        renderAlert()
        updateVoiceUi()
    }

    private fun showSensorStatus(value: String) {
        sensorStatus = value
        displaySensorStatus()
    }

    private fun startingMessage(mode: Mode): String = when (mode) {
        Mode.GUIDE -> phrase("Starting Guide. Point the rear camera ahead.", "गाइड शुरू हो रहा है। पीछे का कैमरा सामने रखें।")
        Mode.SOUND -> phrase("Starting Sound. Opening the microphone.", "साउंड शुरू हो रहा है। माइक्रोफ़ोन खुल रहा है।")
        Mode.CONTROL -> phrase("Starting hands-free control. Center your face in front of the phone.", "हैंड्स-फ्री कंट्रोल शुरू हो रहा है। अपना चेहरा फोन के सामने रखें।")
        Mode.IDLE -> ""
    }

    private fun sampleReceived(mode: Mode) {
        if (router.mode != mode) return
        val first = monitoring.sample(mode)
        if (!resumed) {
            if (first) pendingReadyCue = true
            return
        }
        displaySensorStatus()
        if (!first && !pendingReadyCue) return
        pendingReadyCue = false
        val message = when (mode) {
            Mode.GUIDE -> phrase("Guide is monitoring obstacles. You’ll be alerted when something is detected.", "गाइड बाधाएँ देख रहा है। बाधा मिलने पर अलर्ट आएगा।")
            Mode.SOUND -> phrase("Sound is listening. A recognized sound will trigger an alert.", "साउंड सुन रहा है। पहचानी गई आवाज़ पर अलर्ट आएगा।")
            Mode.CONTROL -> phrase("Hands-free control is ready. Move your head to move the pointer.", "हैंड्स-फ्री कंट्रोल तैयार है। पॉइंटर चलाने के लिए सिर हिलाएँ।")
            Mode.IDLE -> return
        }
        confirmOperation(message, Haptic.modeCue(mode))
    }

    private fun confirmOperation(message: String, cue: Haptic, failurePrefix: String = "") {
        val number = ++operationNumber
        runtime.confirmOperation(message, cue) { reason ->
            if (number == operationNumber && !isDestroyed && runtime.feedback.current == null) {
                showOperationNote(failurePrefix + reason)
            }
        }
    }

    private fun testFeedback() {
        if (runtime.feedback.current != null) return
        val test = phrase("Feedback test. This is a sample.", "फ़ीडबैक परीक्षण। यह एक नमूना है।")
        val note = when {
            runtime.profile.vibration && !runtime.hasVibrator() -> "$test This device has no vibrator."
            runtime.profile.largeText -> test
            else -> "Feedback test requested."
        }
        showOperationNote(note)
        confirmOperation(test, Haptic.ACTION, "$note\n")
        val number = operationNumber
        main.postDelayed({
            if (number == operationNumber && !isDestroyed && feedbackNote.text == note) {
                clearOperationNote()
                displaySensorStatus()
            }
        }, 8_000L)
    }

    private fun showOperationNote(message: String) {
        feedbackNote.text = message
        feedbackNote.visibility = View.VISIBLE
        displaySensorStatus()
    }

    private fun clearOperationNote() {
        operationNumber++
        feedbackNote.visibility = View.GONE
        feedbackNote.text = ""
    }

    private fun homeSensorStatus(): String {
        val mode = monitoring.mode
        val state = monitoring.state()
        if (state == MonitoringSession.State.OFF || soundPausedForVoice ||
            sensorStatus.startsWith("Microphone blocked.")) return sensorStatus
        if (mode == Mode.CONTROL && runtime.controlActive && sensorStatus.isNotBlank() &&
            state != MonitoringSession.State.STALLED) return sensorStatus
        if (state == MonitoringSession.State.WAITING || state == MonitoringSession.State.STALLED) {
            return when (mode) {
                Mode.SOUND -> if (state == MonitoringSession.State.WAITING)
                    "Still waiting for microphone input. Check Android microphone access, then stop and retry."
                    else "No recent microphone input. Check Android microphone access, then stop and retry."
                Mode.GUIDE -> if (state == MonitoringSession.State.WAITING)
                    "Still waiting for a camera image. Keep the rear camera uncovered, then stop and retry."
                    else "No recent camera image. Stop and restart Guide. Keep using your mobility aid."
                Mode.CONTROL -> "Waiting for your face. Face the front camera in good light to move the pointer."
                Mode.IDLE -> sensorStatus
            }
        }
        if (state == MonitoringSession.State.STARTING) return startingMessage(mode)
        return when (mode) {
            Mode.SOUND -> if (sensorStatus.contains("unavailable", ignoreCase = true)) sensorStatus
                else sound.inputStatus()
            Mode.CONTROL -> sensorStatus
            Mode.GUIDE -> when {
                sensorStatus.startsWith("Camera-only Guide · ") -> "Monitoring obstacles. Distance unavailable." +
                    sensorStatus.substringAfter(" · distance unavailable", "")
                sensorStatus.startsWith("Guide · ") && sensorStatus.contains(" processed fps · ") -> {
                    val fields = sensorStatus.split(" · ")
                    val distance = when (fields.getOrNull(3)) {
                        "Direct metric depth" -> "Distance is available."
                        "Calibrated model estimate" -> "Distances are approximate."
                        else -> "Distance unavailable."
                    }
                    // The final fields, when present, contain the user's live route instructions.
                    (listOf("Monitoring obstacles. $distance") + fields.drop(6)).joinToString(" · ")
                }
                sensorStatus.startsWith("Guide warming") -> "Monitoring obstacles. Waiting for depth."
                else -> "Monitoring obstacles. $sensorStatus"
            }.let { status ->
                val view = if (currentAlert == null) guide.viewStatus() else ""
                if (view.isBlank()) status else "$status\n$view"
            }
            Mode.IDLE -> sensorStatus
        }
    }

    private fun displaySensorStatus() {
        if (!::sensorText.isInitialized || !::router.isInitialized) return
        val showDiagnostics = ::settingsPage.isInitialized && settingsPage.visibility == View.VISIBLE
        val display = if (showDiagnostics) sensorStatus else homeSensorStatus()
        if (sensorText.text.toString() != display) sensorText.text = display
        val composing = keyboardVisible && router.mode != Mode.IDLE
        sensorText.visibility = if (display.isBlank() || composing) View.GONE else View.VISIBLE
        testFeedbackButton.visibility = if (!composing && router.mode != Mode.IDLE &&
            runtime.feedback.current == null) View.VISIBLE else View.GONE
        guideVoiceButton.visibility = if (!composing && router.mode == Mode.GUIDE &&
            (currentAlert?.priority ?: Priority.INFO) < Priority.WARNING) View.VISIBLE else View.GONE
        alertPanel.visibility = if (router.mode != Mode.IDLE || currentAlert != null || display.isNotBlank() ||
            feedbackNote.visibility == View.VISIBLE || brailleAlertButton.visibility == View.VISIBLE) View.VISIBLE else View.GONE
    }

    private fun renderAlert() {
        if (!::alert.isInitialized || !::router.isInitialized) return
        val event = currentAlert
        if (::brailleAlertButton.isInitialized) {
            brailleAlertButton.visibility = if (runtime.profile.brailleAlerts &&
                (event != null || runtime.braille.mostRecentAlert() != null)) View.VISIBLE else View.GONE
        }
        val urgent = event?.priority == Priority.DANGER
        val warning = event?.priority == Priority.WARNING
        val fill = when {
            urgent -> ui.dangerFill
            warning -> ui.warningFill
            else -> ui.panel
        }
        val emphasis = when {
            urgent -> ui.danger
            warning -> ui.warning
            else -> ui.primary
        }
        alertPanel.background = ui.surface(fill, if (urgent || warning) emphasis else ui.divider,
            radius = 22, strokeWidth = if (urgent || warning) 2 else 1)
        alert.setTextColor(emphasis)
        val modeLabel = "Mode: ${ui.modeTitle(router.mode)}"
        val statusLabel = when {
            urgent -> "$modeLabel · Danger"
            warning -> "$modeLabel · Warning"
            else -> modeLabel
        }
        if (modeText.text.toString() != statusLabel) modeText.text = statusLabel
        modeText.background = ui.surface(if (urgent || warning) emphasis else ui.modeColor(router.mode), radius = 18)
        modeText.setTextColor(if (urgent || warning) ui.panel else ui.primary)
        alert.accessibilityLiveRegion = if (urgent) View.ACCESSIBILITY_LIVE_REGION_ASSERTIVE
            else View.ACCESSIBILITY_LIVE_REGION_POLITE
        val message = when {
            !runtime.profile.largeText -> "Text alerts off"
            event != null -> localizeAlert(event, runtime.profile.language)
            router.mode == Mode.IDLE -> "Ready"
            else -> "No active alert"
        }
        alert.visibility = if (event != null && runtime.profile.largeText) View.VISIBLE else View.GONE
        if (alert.text.toString() != message) alert.text = message
        displaySensorStatus()
    }

    private fun save(profile: Profile) {
        if (runtime.profile == profile && runtime.profilePersisted) return
        val languageChanged = runtime.profile.language != profile.language
        val saved = runtime.updateProfile(profile)
        if (!::assistantPanel.isInitialized) return
        profileUpdate = true
        try {
            speechCheck.isChecked = profile.speech
            vibrationCheck.isChecked = profile.vibration
            largeTextCheck.isChecked = profile.largeText
            if (::brailleCheck.isInitialized) brailleCheck.isChecked = profile.brailleAlerts
            historyCheck.isChecked = profile.keepRequestHistory
            inputSpinner.setSelection(AssistantInput.entries.indexOf(profile.assistantInput))
            sensitivitySlider.progress = (profile.sensitivity * 100).roundToInt()
            profileSummary.text = AssistancePersonalization.summary(profile)
        } finally { profileUpdate = false }
        assistantPanel.updateProfile(profile)
        if (languageChanged) {
            voiceAvailable = voiceInput.isAvailable(profile.language)
            updateVoiceUi()
        }
        updateHistoryStatus()
        renderAlert()
        if (!saved) showSensorStatus("Preferences are active for this session. Local storage could not save them.")
    }

    private fun updateHistoryStatus() {
        if (!::historyStatus.isInitialized) return
        historyStatus.text = when {
            !runtime.assistant.storageAvailable -> "Request history storage is temporarily unavailable."
            runtime.profile.keepRequestHistory -> "The last 32 conversation messages are saved locally, including typed requests and voice transcripts."
            else -> "Saving new messages is off. Clear request history to remove previously saved messages."
        }
    }

    private fun confirmClearHistory() {
        AlertDialog.Builder(this)
            .setTitle("Clear request history?")
            .setMessage("Delete saved conversation messages from this phone and clear the assistant conversation.")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Clear history") { _, _ ->
                cancelInterpretation()
                assistantPanel.clearMessages()
                runtime.assistant.clearHistory { cleared ->
                    main.post {
                        if (!isDestroyed) {
                            historyStatus.text = if (cleared) "Request history cleared."
                                else "Request history could not be deleted. Try again."
                        }
                    }
                }
            }
            .show()
    }

    private fun voiceInProgress(): Boolean = ::voiceInput.isInitialized && (voiceStarting || voiceInput.active || continuous != null)

    private fun supportsSession() = runtime.profile.language.startsWith("en") && VoiceModels.isSupported(this)

    private fun requestVoiceSession() {
        if (!resumed || !supportsSession() || router.mode == Mode.SOUND) return
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            sessionPermission = true
            voicePermissionOpen = true
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), VOICE_PERMISSION)
        } else beginSession()
    }

    private fun beginSession() {
        sessionPermission = false
        if (!resumed || voiceInProgress() || router.mode == Mode.SOUND) return
        cancelInterpretation()
        assistantPanel.hideKeyboard()
        val capture = BundledVoiceInput(applicationContext)
        continuous = capture
        assistantPanel.updateVoice(true, "Preparing offline voice control…", inSession = true)
        capture.start(ready = {
            if (continuous === capture) {
                assistantPanel.updateVoice(true, "Voice control on. Say “help” or “stop”.", inSession = true)
                runtime.announceAssistant("Listening. Say start Guide, read text, help, or stop.")
                if (runtime.profile.vibration) runtime.touchPulse(90)
            }
        }, complete = { outcome ->
            if (continuous === capture) {
                cancelVoice(false)
                if (outcome is VoiceOutcome.Failure) assistantReply(outcome.message)
            }
        }, session = CommandSession({ runtime.speaking }, { text ->
            if (continuous === capture && resumed &&
                (runtime.feedback.current?.priority !in setOf(Priority.DANGER, Priority.WARNING) ||
                    AssistantCommands.parse(text) in setOf(AssistantCommand.Stop, AssistantCommand.Status))) {
                routingSessionCommand = true
                try { submitAssistantRequest(text, RequestSource.VOICE) }
                finally { routingSessionCommand = false }
            }
        }))
    }

    private fun openInlineGuideVoice() {
        if (!resumed || router.mode != Mode.GUIDE) {
            assistantReply("Start Guide first to use verified voice commands during monitoring.")
            return
        }
        if (runtime.feedback.current?.priority in setOf(Priority.WARNING, Priority.DANGER)) {
            runtime.repeatCurrentAlert()
            return
        }
        if (!runCatching { VoiceTemplateStore(this).hasTemplate() }.getOrDefault(false)) {
            assistantReply("Enroll your voice in Voice workflows while stationary, then return to Guide.",
                actionLabel = "Open voice enrollment", action = {
                    openAdditionalTool(AdditionalTool.VOICE_WORKFLOW, AdditionalTool.VOICE_WORKFLOW.request)
                })
            return
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            voicePermissionOpen = true
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), GUIDE_VOICE_PERMISSION)
            return
        }
        if (inlineGuideVoice != null) return
        cancelVoice(false)
        val dialog = InlineGuideVoiceDialog(this, runtime, { request ->
            if (resumed && router.mode == Mode.GUIDE &&
                runtime.feedback.current?.priority !in setOf(Priority.WARNING, Priority.DANGER)) {
                submitAssistantRequest(request, RequestSource.VOICE)
            }
        }, { inlineGuideVoice = null })
        inlineGuideVoice = dialog
        dialog.show()
    }

    private fun onVoiceTap() {
        if (voiceInProgress()) {
            cancelVoice(true)
            assistantReply(phrase("Voice request cancelled.", "आवाज़ का अनुरोध रद्द कर दिया गया।"), speak = false)
            return
        }
        runtime.assistant.endRequest()
        voiceAvailable = voiceInput.isAvailable(runtime.profile.language)
        if (!voiceAvailable) {
            updateVoiceUi()
            runtime.playTouchCue(Haptic.TOUCH_ATTENTION)
            assistantReply(voiceUnavailableMessage())
            return
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            voicePermissionOpen = true
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), VOICE_PERMISSION)
        } else beginVoice()
    }

    private fun beginVoice() {
        if (!resumed || voiceInProgress()) return
        val activeAlert = runtime.feedback.current
        if (activeAlert != null && (activeAlert.priority >= Priority.WARNING || router.mode == Mode.SOUND)) {
            assistantReply(phrase("A sensor alert is active. Use text or wait for the alert to end before speaking a request.",
                "अभी अलर्ट सक्रिय है। अनुरोध लिखें या अलर्ट खत्म होने का इंतज़ार करें।"), speak = false)
            return
        }
        matcher.cancel()
        assistantPanel.setBusy(false)
        assistantPanel.hideKeyboard()
        runtime.cancelAssistantSpeech()
        soundPausedForVoice = router.mode == Mode.SOUND
        if (soundPausedForVoice) {
            sound.stop()
            showSensorStatus("Sound monitoring paused for this voice request.")
        }
        voiceStarting = true
        val token = ++voiceGeneration
        assistantPanel.updateVoice(true, "Starting on-device voice recognition…")
        main.postDelayed({
            if (token != voiceGeneration || !resumed) return@postDelayed
            voiceStarting = false
            voiceInput.listen(runtime.profile.language, { note ->
                if (token == voiceGeneration) assistantPanel.updateVoice(true, note)
            }, { result ->
                if (token == voiceGeneration) {
                    cancelVoice(true)
                    when (result) {
                        is VoiceOutcome.Transcript -> submitAssistantRequest(result.text, RequestSource.VOICE)
                        is VoiceOutcome.Failure -> assistantReply(result.message)
                    }
                }
            })
        }, if (soundPausedForVoice) 180L else 0L)
    }

    private fun cancelVoice(resumeSound: Boolean) {
        if (!::voiceInput.isInitialized) return
        val restartSound = soundPausedForVoice
        voiceGeneration++
        voiceStarting = false
        soundPausedForVoice = false
        continuous?.cancel()
        continuous = null
        voiceInput.cancel()
        if (restartSound && resumeSound && resumed && router.mode == Mode.SOUND) sound.start()
        updateVoiceUi()
    }

    private fun updateVoiceUi() {
        if (!::assistantPanel.isInitialized || !::router.isInitialized || voiceInProgress()) return
        val message = when {
            !voiceAvailable -> voiceUnavailableMessage()
            router.mode == Mode.SOUND -> "Speaking a request briefly pauses sound monitoring. Type for uninterrupted monitoring."
            else -> ""
        }
        assistantPanel.updateVoice(false, message, voiceAvailable, supportsSession())
    }

    private fun voiceUnavailableMessage() = phrase(
        "Offline voice input is unavailable for this language. Type a request or choose a tool.",
        "इस फोन पर ऑफलाइन हिंदी आवाज़ पहचान उपलब्ध नहीं है। अनुरोध लिखें या सेटिंग्स में अंग्रेज़ी चुनें।")

    private fun addSlider(parent: LinearLayout, title: String, max: Int, initial: Int,
                          format: (Int) -> String, changed: (Int) -> Unit): SeekBar {
        val value = ui.label("$title — ${format(initial.coerceIn(0, max))}", 18, ui.primary, true)
        val seek = SeekBar(this).apply {
            id = View.generateViewId()
            this.max = max
            progress = initial.coerceIn(0, max)
            minimumHeight = ui.dp(56)
            contentDescription = title
            if (Build.VERSION.SDK_INT >= 30) stateDescription = format(progress)
            progressTintList = ColorStateList.valueOf(ui.accent)
            thumbTintList = ColorStateList.valueOf(ui.accent)
        }
        value.labelFor = seek.id
        parent.addView(value)
        parent.addView(seek, LinearLayout.LayoutParams(-1, ui.dp(56)))
        seek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(bar: SeekBar?, progress: Int, fromUser: Boolean) {
                value.text = getString(R.string.slider_value, title, format(progress))
                if (Build.VERSION.SDK_INT >= 30) seek.stateDescription = format(progress)
                if (fromUser) changed(progress)
            }
            override fun onStartTrackingTouch(bar: SeekBar?) = Unit
            override fun onStopTrackingTouch(bar: SeekBar?) = Unit
        })
        return seek
    }

    private fun addSpinner(parent: LinearLayout, title: String, options: List<String>, selection: Int,
                           changed: (Int) -> Unit): Spinner {
        val spinner = Spinner(this, Spinner.MODE_DROPDOWN).apply {
            id = View.generateViewId()
            contentDescription = title
            minimumHeight = ui.dp(56)
            backgroundTintList = ColorStateList.valueOf(ui.border)
            adapter = ArrayAdapter(this@MainActivity, android.R.layout.simple_spinner_item, options).apply {
                setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
            }
            setSelection(selection.coerceIn(options.indices))
        }
        spinner.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                changed(position)
            }
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }
        val dropdown = ui.card(ui.neutral, ui.divider, padding = 6)
        dropdown.addView(spinner, LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT))
        parent.addView(dropdown, LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = ui.dp(8)
        })
        return spinner
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, results)
        if (requestCode == SETUP_PERMISSION && setupInput != null) {
            if (results.firstOrNull() != PackageManager.PERMISSION_GRANTED)
                setupNote("Microphone permission is off. Allow it to use voice or select your choices below.")
            else if (resumed) listenForSetup() else waitingSetup = true
            return
        }
        if (!::router.isInitialized) return
        val granted = results.firstOrNull() == PackageManager.PERMISSION_GRANTED
        if (requestCode == GUIDE_VOICE_PERMISSION) {
            voicePermissionOpen = false
            if (granted && router.mode == Mode.GUIDE) {
                if (resumed) openInlineGuideVoice() else pendingGuideVoiceStart = true
            } else if (granted) assistantReply("Guide is paused. Start Guide again, then choose Verified guide voice command.")
            else explainMicrophoneDenial()
            return
        }
        if (requestCode == VOICE_PERMISSION) {
            voicePermissionOpen = false
            if (granted) {
                if (!resumed) pendingVoiceStart = true
                else if (sessionPermission) beginSession() else beginVoice()
            } else {
                sessionPermission = false
                explainMicrophoneDenial()
            }
            return
        }
        if (requestCode != MODE_PERMISSION) return
        val requested = permissionMode ?: return
        permissionMode = null
        if (granted) {
            if (resumed) activateMode(requested) else pendingStart = requested
        } else {
            resumeAfterCameraConsent = false
            if (requested.mode == Mode.GUIDE) GuideRouteHandoff.cancelPending()
            val microphone = requested.mode == Mode.SOUND
            val permission = if (microphone) Manifest.permission.RECORD_AUDIO else Manifest.permission.CAMERA
            val sensor = if (microphone) "Microphone" else "Camera"
            val canAskAgain = shouldShowRequestPermissionRationale(permission)
            val explanation = if (canAskAgain) "Start this tool again and allow ${sensor.lowercase()} access."
                else "In Android app settings, open Permissions and allow ${sensor.lowercase()} access. Then return here and start the tool again."
            showSensorStatus("$sensor access is off. $explanation")
            confirmOperation(sensorStatus, Haptic.TOUCH_ATTENTION)
            if (!canAskAgain) {
                AlertDialog.Builder(this)
                    .setTitle("Allow ${sensor.lowercase()} access")
                    .setMessage(explanation)
                    .setPositiveButton("Open app settings") { _, _ ->
                        openAppSettings()
                    }
                    .setNegativeButton("Later", null)
                    .show()
            } else if (requested.fromAssistant) assistantReply(phrase(explanation,
                "यह मोड फिर से शुरू करें और सेंसर की अनुमति दें।"), speak = false)
        }
    }

    private fun openAppSettings() {
        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            android.net.Uri.fromParts("package", packageName, null)))
    }

    private fun explainMicrophoneDenial() {
        val canAskAgain = shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)
        val message = if (canAskAgain) phrase("Allow microphone access to speak, or type your request.",
            "बोलने के लिए माइक्रोफ़ोन की अनुमति दें या अनुरोध लिखें।")
        else phrase("To speak, open app settings and allow the microphone under Permissions. You can also type.",
            "बोलने के लिए ऐप सेटिंग्स में माइक्रोफ़ोन की अनुमति दें। आप अनुरोध लिख भी सकते हैं।")
        if (canAskAgain) assistantReply(message)
        else assistantReply(message, actionLabel = "Open app settings", action = ::openAppSettings)
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        if (waitingSetup) { waitingSetup = false; listenForSetup() }
        if (monitoring.mode != Mode.IDLE) {
            main.removeCallbacks(statusTick)
            main.post(statusTick)
        }
        homeFeedbackListener?.let { runtime.text.listener = it }
        if (additionalToolOpen && ::assistantPanel.isInitialized) {
            additionalToolOpen = false
            assistantPanel.clearMessages()
            assistantPanel.restoreMessages(runtime.assistant.recentMessages())
        }
        if (::voiceInput.isInitialized) {
            voiceAvailable = voiceInput.isAvailable(runtime.profile.language)
            updateVoiceUi()
        }
        pendingStart?.let { request -> pendingStart = null; activateMode(request) }
        if (pendingVoiceStart) {
            pendingVoiceStart = false
            if (sessionPermission) beginSession() else beginVoice()
        }
        if (pendingGuideVoiceStart) {
            pendingGuideVoiceStart = false
            if (router.mode == Mode.GUIDE) openInlineGuideVoice()
        }
        if (::router.isInitialized) runtime.takeVerifiedMode()?.let { mode ->
            submitAssistantRequest(AssistantLanguage.prompt(runtime.profile, mode), RequestSource.VOICE)
        }
        if (::router.isInitialized) runtime.takeVerifiedGuideRequest()?.let { request ->
            submitAssistantRequest(request, RequestSource.VOICE)
        }
        if (::router.isInitialized) runtime.takeGestureRequest()?.let { request ->
            submitAssistantRequest(request, RequestSource.GESTURE)
        }
        if (::router.isInitialized && runtime.takeRouteGuideRequest()) {
            submitAssistantRequest("start guide", RequestSource.SUGGESTION)
        }
    }

    override fun onPause() {
        inlineGuideVoice?.dismiss()
        resumed = false
        if (setupInput != null) {
            setupToken++
            setupInput?.cancel()
            runtime.cancelAssistantSpeech()
        }
        main.removeCallbacks(statusTick)
        if (::router.isInitialized) {
            cancelVoice(false)
            cancelInterpretation()
            runtime.cancelAssistantSpeech()
            // Android's permission sheet can pause an Activity that is still visible.
            if (!voicePermissionOpen) pauseScreenModes()
        }
        if (::runtime.isInitialized && runtime.text.listener === homeFeedbackListener) runtime.text.listener = null
        super.onPause()
    }

    override fun onStop() {
        resumeAfterCameraConsent = false
        if (::router.isInitialized) pauseScreenModes()
        super.onStop()
    }

    private fun pauseScreenModes() {
        val previous = router.mode
        router.pauseScreenModes()
        if (previous == Mode.GUIDE || previous == Mode.SOUND) {
            showSensorStatus("Paused. Select a mode to resume.")
            runtime.playTouchCue(Haptic.TOUCH_PAUSED)
        }
    }

    override fun onDestroy() {
        if (::voiceInput.isInitialized) cancelVoice(false)
        if (::matcher.isInitialized) matcher.close()
        if (::sound.isInitialized) sound.close()
        if (::guide.isInitialized) guide.stop()
        if (runtime.text.listener === homeFeedbackListener) runtime.text.listener = null
        runtime.controlListener = null
        runtime.controlSampleListener = null
        runtime.assistant.storageListener = null
        super.onDestroy()
    }

    companion object {
        private const val MODE_PERMISSION = 20
        private const val VOICE_PERMISSION = 21
        private const val GUIDE_VOICE_PERMISSION = 22
        private const val SETUP_PERMISSION = 23
    }
}

