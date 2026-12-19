package org.guideagent.ui

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.WindowInsets
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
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
import org.guideagent.assistant.RequestSource
import org.guideagent.assistant.SemanticModeMatcher
import org.guideagent.core.AgentRuntime
import org.guideagent.core.AssistancePersonalization
import org.guideagent.core.AssistantInput
import org.guideagent.core.FeedbackEvent
import org.guideagent.core.GestureAction
import org.guideagent.core.Haptic
import org.guideagent.core.Mode
import org.guideagent.core.ModeRouter
import org.guideagent.core.Priority
import org.guideagent.core.Profile
import org.guideagent.core.localizeAlert
import org.guideagent.modules.control.ControlService
import org.guideagent.modules.guide.GuideModule
import org.guideagent.modules.sound.SoundModule
import org.guideagent.voice.ElevenLabsVoiceInput
import kotlin.math.roundToInt

class MainActivity : Activity() {
    private val ui by lazy { GuideUi(this) }
    private val main = Handler(Looper.getMainLooper())
    private lateinit var runtime: AgentRuntime
    private lateinit var sound: SoundModule
    private lateinit var guide: GuideModule
    private lateinit var router: ModeRouter
    private lateinit var matcher: SemanticModeMatcher
    private lateinit var voiceInput: ElevenLabsVoiceInput
    private lateinit var assistantPanel: AssistantPanel
    private lateinit var assistantTab: Button
    private lateinit var settingsTab: Button
    private lateinit var settingsPage: ScrollView
    private lateinit var alert: TextView
    private lateinit var modeText: TextView
    private lateinit var sensorText: TextView
    private lateinit var alertPanel: LinearLayout
    private lateinit var profileSummary: TextView
    private lateinit var speechCheck: CheckBox
    private lateinit var vibrationCheck: CheckBox
    private lateinit var largeTextCheck: CheckBox
    private lateinit var historyCheck: CheckBox
    private lateinit var historyStatus: TextView
    private lateinit var voiceSettingsStatus: TextView
    private lateinit var inputSpinner: Spinner
    private lateinit var sensitivitySlider: SeekBar
    private val modeButtons = mutableMapOf<Mode, Button>()
    private var profileUpdate = false
    private var resumed = false
    private var permissionMode: ModeRequest? = null
    private var pendingStart: ModeRequest? = null
    private var pendingVoiceStart = false
    private var pendingCaptionStart = false
    private var captionsActive = false
    private var currentAlert: FeedbackEvent? = null
    private var suggestedMode: Mode? = null
    private var voiceAvailable = false
    private var voiceStarting = false
    private var soundPausedForVoice = false
    private var voiceGeneration = 0
    private var voiceTimeout: Runnable? = null

    private data class ModeRequest(val mode: Mode, val fromAssistant: Boolean)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        runtime = AgentRuntime.get(this)
        when {
            !runtime.store.introductionAccepted -> showIntroduction()
            !runtime.store.personalizationCompleted -> showPersonalizationSetup()
            else -> showHome()
        }
    }

    private fun base(): LinearLayout = ui.column().apply {
        setBackgroundColor(ui.background)
        setPadding(ui.dp(20), ui.dp(20), ui.dp(20), ui.dp(20))
    }

    private fun showIntroduction() {
        val content = base().apply {
            ui.addBlock(this, ui.heroCard().apply {
                addView(ui.label("Guide Agent", 36, ui.primary, true))
                addView(ui.label("Your personal assistant", 20, ui.accent, true))
                addView(ui.label("Guide Agent helps you notice obstacles, environmental sounds and control your phone using facial gestures.", 20, ui.primary))
            })
            ui.addBlock(this, ui.card(ui.warningFill, ui.warning).apply {
                addView(ui.label("Important safety information", 23, ui.warning, true))
                addView(ui.label("Guide Agent is an experimental assistance tool that complements your cane or guide dog. Keep using your mobility aid and trusted safety practices. Obstacle and drop-off detection can miss hazards. Do not rely on this demo for road crossing, stairs or independent navigation.", 20, ui.primary))
            })
            ui.addBlock(this, ui.card().apply {
                addView(ui.label("Your privacy", 23, ui.primary, true))
                addView(ui.label("Guide, Sound and hands-free camera inference run on your phone. Voice replies send their text to ElevenLabs. Voice requests and live captions send microphone audio to ElevenLabs while you use those controls. Voice features require internet. You can stop any mode at any time.", 19, ui.secondary))
                addView(ui.label("Your request text and replies can be saved in a private database on this phone. Manage or clear request history in Modes & settings.", 18, ui.secondary))
                addView(ui.label("Guide mode uses Google Play Services for AR (ARCore), provided by Google under the Google Privacy Policy (policies.google.com/privacy). Prepare ARCore before airplane mode.", 18, ui.secondary))
            })
            addView(ui.button("I understand — continue", true) {
                runtime.store.introductionAccepted = true
                showPersonalizationSetup()
            })
        }
        setContentView(ScrollView(this).apply { isFillViewport = true; addView(content) })
    }

    private fun showPersonalizationSetup() {
        val form = PersonalizationForm(this, ui, runtime.profile, !runtime.store.hasSavedProfile)
        val content = base().apply {
            ui.addBlock(this, ui.heroCard().apply {
                addView(ui.label("Make Guide Agent yours", 32, ui.primary, true))
                addView(ui.label("Your preferences are saved on this phone.", 18, ui.secondary))
            }, gap = 6)
            addView(form.view)
            addView(ui.button("Save my preferences", true) {
                val saved = runtime.updateProfile(form.selectedProfile())
                val completed = runCatching { runtime.store.personalizationCompleted = true }.isSuccess
                showHome()
                if (!saved || !completed) showSensorStatus("Preferences are active for this session. Local storage could not save them.")
            })
            addView(ui.button("Use all tools with current settings", false) {
                runtime.store.personalizationCompleted = true
                showHome()
            })
        }
        setContentView(ScrollView(this).apply { isFillViewport = true; addView(content) })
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
            addView(ui.badge("On-device AI", ui.green), LinearLayout.LayoutParams(-2, -2).apply {
                marginStart = ui.dp(6)
            })
        }
        root.addView(header, LinearLayout.LayoutParams(-1, -2))

        alertPanel = ui.column().apply {
            setPadding(ui.dp(14), ui.dp(10), ui.dp(14), ui.dp(10))
            background = ui.surface(ui.panel, ui.divider, radius = 22)
        }
        modeText = ui.badge("Mode: paused", ui.neutral)
        val stopButton = ui.button("Stop", true) { stopActiveMode(false) }.apply {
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
        sensorText = ui.label("Select a mode or ask Guide Agent.", 16, ui.secondary)
        alertPanel.addView(statusHeader)
        alertPanel.addView(alert)
        alertPanel.addView(sensorText)
        root.addView(alertPanel, LinearLayout.LayoutParams(-1, -2).apply {
            topMargin = ui.dp(6)
            bottomMargin = ui.dp(6)
        })

        assistantTab = ui.navigationButton("Assistant", R.drawable.ic_assistant_tab, true) { showPage(true) }
        settingsTab = ui.navigationButton("Modes & settings", R.drawable.ic_settings_tab, false) { showPage(false) }
        val tabs = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            background = ui.surface(ui.nav, radius = 26)
            setPadding(ui.dp(6), ui.dp(6), ui.dp(6), ui.dp(6))
            addView(assistantTab, LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = ui.dp(3) })
            addView(settingsTab, LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = ui.dp(3) })
        }

        val surfaceContainer = FrameLayout(this)
        sound = SoundModule(this, runtime, ::showSensorStatus) { screenModeEnded(Mode.SOUND) }
        guide = GuideModule(this, runtime, surfaceContainer, ::showSensorStatus) { screenModeEnded(Mode.GUIDE) }
        router = ModeRouter(if (runtime.controlActive) Mode.CONTROL else Mode.IDLE,
            runtime.feedback, start = ::startMode, stop = ::stopMode, changed = ::showMode)
        matcher = SemanticModeMatcher(this)
        voiceInput = ElevenLabsVoiceInput(this, runtime.voiceApi, runtime.voiceCredentials)
        voiceAvailable = voiceInput.isAvailable()

        assistantPanel = AssistantPanel(this, ui, ::submitAssistantRequest, ::onVoiceTap, ::onCaptionTap, !compactLayout,
            runtime::playTouchCue, runtime.hasVibrator()) {
            editPersonalization(true)
        }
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

        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener { _, insets ->
                val chromeVisibility = if (insets.isVisible(WindowInsets.Type.ime())) View.GONE else View.VISIBLE
                header.visibility = if (compactLayout) View.GONE else chromeVisibility
                tabs.visibility = chromeVisibility
                insets
            }
        }
        setContentView(root)
        assistantPanel.updateProfile(runtime.profile)
        assistantPanel.restoreMessages(runtime.assistant.recentMessages())
        runtime.assistant.storageListener = {
            main.post { if (!isDestroyed) updateHistoryStatus() }
        }
        runtime.voiceStatusListener = { status ->
            voiceSettingsStatus.text = status
            updateVoiceUi()
        }
        runtime.text.listener = { event ->
            currentAlert = event
            renderAlert()
            if (event != null && event.priority >= Priority.WARNING && voiceInProgress()) {
                main.post {
                    if (voiceInProgress()) {
                        cancelVoice(true)
                        assistantReply(phrase("Voice request interrupted by a sensor alert.",
                            "सेंसर अलर्ट के कारण आवाज़ का अनुरोध रुका।"), speak = false)
                    }
                }
            }
        }
        runtime.controlListener = { active, message ->
            val wasControl = router.mode == Mode.CONTROL
            if (!active) router.controlEnded()
            if (router.mode == Mode.CONTROL || !active) showSensorStatus(message)
            if (!active && wasControl) {
                runtime.playTouchCue(if (message == "Control paused") Haptic.TOUCH_PAUSED else Haptic.TOUCH_ATTENTION)
            }
        }
        showPage(true)
        showMode(router.mode)
        if (runtime.controlActive) showSensorStatus(runtime.controlStatus)
    }

    private fun buildSettings(): LinearLayout {
        val controls = ui.column()
        controls.addView(ui.label("Your tools", 26, ui.primary, true))
        addMode(controls, Mode.GUIDE)
        addMode(controls, Mode.SOUND)
        addMode(controls, Mode.CONTROL)
        controls.addView(ui.button("Stop active mode", false) { stopActiveMode(false) })
        controls.addView(ui.button("Live captions", false) {
            showPage(true)
            assistantPanel.showCaptions()
        })
        ui.addBlock(controls, ui.card(ui.green, ui.divider).apply {
            addView(ui.label("Hands-free setup", 21, ui.primary, true))
            addView(ui.button("Enable hands-free accessibility service", false, ::openAccessibilitySettings))
            addView(ui.button("Recenter head pointer", false) {
                if (runtime.controlActive) ControlService.instance?.recenter()
                else showSensorStatus("Start Control mode first.")
            })
        })

        controls.addView(ui.label("Your preferences", 26, ui.primary, true))
        ui.addBlock(controls, ui.card(ui.roseLight).apply {
            addView(ui.label("Your assistance profile", 21, ui.primary, true))
            profileSummary = ui.label(AssistancePersonalization.summary(runtime.profile), 19, ui.primary)
            addView(profileSummary)
            addView(ui.button("Change assistance needs", true) { editPersonalization(false) })
        }, gap = 4)
        ui.addBlock(controls, ui.card().apply {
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
        })

        ui.addBlock(controls, ui.card().apply {
            addView(ui.label("Request history", 21, ui.primary, true))
            historyCheck = ui.checkBox("Save recent requests on this phone", runtime.profile.keepRequestHistory)
            addView(historyCheck)
            historyCheck.setOnCheckedChangeListener { _, checked ->
                if (!profileUpdate) save(runtime.profile.copy(keepRequestHistory = checked))
            }
            historyStatus = ui.label("", 16, ui.secondary)
            addView(historyStatus)
            addView(ui.button("Clear request history", false, ::confirmClearHistory))
            updateHistoryStatus()
        })

        val feedbackCard = ui.card()
        feedbackCard.addView(ui.label("Feedback channels", 21, ui.primary, true))
        speechCheck = ui.checkBox("Speech (ElevenLabs)", runtime.profile.speech)
        vibrationCheck = ui.checkBox("Vibration", runtime.profile.vibration)
        largeTextCheck = ui.checkBox("Large on-screen alert", runtime.profile.largeText)
        feedbackCard.addView(speechCheck)
        feedbackCard.addView(vibrationCheck)
        feedbackCard.addView(largeTextCheck)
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
        feedbackCard.addView(ui.label("Speech requires an ElevenLabs key and internet. Large text and vibration work locally, including on urgent alerts.", 16, ui.secondary))
        ui.addBlock(controls, feedbackCard)
        ui.addBlock(controls, ui.card().apply {
            addView(ui.label("ElevenLabs voice", 21, ui.primary, true))
            voiceSettingsStatus = ui.label(runtime.voiceStatus, 16, ui.secondary)
            addView(voiceSettingsStatus)
            addView(ui.label("Use your personal API key for spoken assistance, voice requests and live captions. Audio and text sent to ElevenLabs are subject to its privacy terms.", 16, ui.secondary))
            addView(ui.button("Set or replace API key", true, ::editVoiceKey))
            addView(ui.button("Test ElevenLabs voice", false) {
                when {
                    !runtime.voiceCredentials.hasKey() -> runtime.updateVoiceStatus("Add your ElevenLabs API key first.")
                    !runtime.profile.speech -> runtime.updateVoiceStatus("Enable speech above to test the voice.")
                    runtime.feedback.current != null -> runtime.updateVoiceStatus("Wait until the current sensor alert ends.")
                    else -> {
                        runtime.updateVoiceStatus("Testing ElevenLabs voice…")
                        runtime.testVoice()
                    }
                }
            })
            addView(ui.button("Remove API key", false) {
                runtime.stopSpeech()
                val cleared = runtime.voiceCredentials.clear()
                voiceAvailable = voiceInput.isAvailable()
                runtime.updateVoiceStatus(if (cleared) "ElevenLabs key removed." else "Could not remove the key completely.")
            })
        })
        val sensitivityCard = ui.card()
        sensitivitySlider = addSlider(sensitivityCard, "Guide and sound sensitivity", 100,
            (runtime.profile.sensitivity * 100).roundToInt(), { "$it%" }) {
            save(runtime.profile.copy(sensitivity = it / 100f))
        }
        ui.addBlock(controls, sensitivityCard)
        ui.addBlock(controls, ui.card().apply {
            addView(ui.label("Hands-free gestures", 21, ui.primary, true))
            addSlider(this, "Gesture size", 70, (runtime.profile.gestureSize * 100).toInt() - 15,
                { "${it + 15}%" }) { save(runtime.profile.copy(gestureSize = (it + 15) / 100f)) }
            addSlider(this, "Gesture hold time", 13, (runtime.profile.holdMs - 200) / 100,
                { "${200 + it * 100} ms" }) { save(runtime.profile.copy(holdMs = 200 + it * 100)) }
            val actions = GestureAction.entries
            val actionLabels = listOf("Click pointer", "Back", "Home", "Scroll down", "None")
            addView(ui.label("Smile action", 18, ui.primary, true))
            addSpinner(this, "Smile action", actionLabels, actions.indexOf(runtime.profile.smile)) {
                save(runtime.profile.copy(smile = actions[it]))
            }
            addView(ui.label("Head-turn action", 18, ui.primary, true))
            addSpinner(this, "Head-turn action", actionLabels, actions.indexOf(runtime.profile.headTurn)) {
                save(runtime.profile.copy(headTurn = actions[it]))
            }
            addView(ui.label("Hold your face neutral during calibration, move your head to position the cursor, then hold the selected gesture. Release before performing it again.", 17, ui.secondary))
        })
        ui.addBlock(controls, ui.card(ui.neutral).apply {
            addView(ui.label("Guide mode uses Google Play Services for AR, governed by the Google Privacy Policy (policies.google.com/privacy).", 16, ui.secondary))
        })
        return controls
    }

    private fun showPage(assistant: Boolean) {
        if (!assistant) {
            assistantPanel.hideKeyboard()
            cancelVoice(true)
            stopCaptions()
            cancelInterpretation()
        }
        assistantPanel.view.visibility = if (assistant) View.VISIBLE else View.GONE
        settingsPage.visibility = if (assistant) View.GONE else View.VISIBLE
        if (assistant) assistantPanel.showTouchControls()
        ui.styleNavigation(assistantTab, assistant, R.drawable.ic_assistant_tab)
        ui.styleNavigation(settingsTab, !assistant, R.drawable.ic_settings_tab)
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
        cancelVoice(true)
        runtime.cancelAssistantSpeech()
        assistantPanel.hideKeyboard()
        val previousSuggestion = suggestedMode
        cancelInterpretation()
        assistantPanel.addUserMessage(request.text, source)
        when (val command = request.command) {
            is AssistantCommand.UseTool -> requestMode(command.mode, true)
            AssistantCommand.StartCaptions -> {
                assistantReply("Live captions transcribe nearby speech with ElevenLabs.", speak = false)
                requestCaptions()
            }
            AssistantCommand.StopCaptions -> {
                stopCaptions()
                assistantReply("Live captions stopped.")
            }
            AssistantCommand.StartPreferred -> {
                val preferred = AssistancePersonalization.preferredMode(runtime.profile)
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
        if (!speak || captionsActive) return
        if (repeatAlert && runtime.feedback.current != null) runtime.repeatCurrentAlert()
        else runtime.announceAssistant(message)
    }

    private fun replyWithStatus(cue: Haptic = Haptic.modeCue(router.mode)) {
        if (captionsActive) {
            assistantReply("Live captions are active. ${sensorText.text}", speak = false)
            return
        }
        val event = runtime.feedback.current
        assistantReply(AssistantLanguage.status(runtime.profile, router.mode,
            event, sensorText.text.toString()), repeatAlert = true)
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

    private fun addMode(parent: LinearLayout, mode: Mode) {
        val button = ui.toolButton(mode, ui.modeTitle(mode), ui.modeDetail(mode)) { requestMode(mode, false) }
        modeButtons[mode] = button
        parent.addView(button)
    }

    private fun requestMode(mode: Mode, fromAssistant: Boolean) {
        cancelInterpretation()
        cancelVoice(false)
        stopCaptions()
        assistantPanel.hideKeyboard()
        if (fromAssistant && router.mode == mode) {
            replyWithStatus()
            return
        }
        if (mode == Mode.CONTROL && ControlService.instance == null) {
            router.stopCurrent()
            showSensorStatus("Enable Guide Agent hands-free control in Android Accessibility settings, then return here.")
            runtime.playTouchCue(Haptic.TOUCH_ATTENTION)
            if (fromAssistant) assistantReply(phrase("Enable the hands-free accessibility service to control your phone with your face.",
                "चेहरे से फोन चलाने के लिए एक्सेसिबिलिटी सेवा चालू करें।"),
                actionLabel = "Enable accessibility service", action = ::openAccessibilitySettings)
            return
        }
        val request = ModeRequest(mode, fromAssistant)
        val permission = if (mode == Mode.SOUND) Manifest.permission.RECORD_AUDIO else Manifest.permission.CAMERA
        if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) {
            router.stopCurrent()
            permissionMode = request
            runtime.playTouchCue(Haptic.TOUCH_ATTENTION)
            if (fromAssistant) assistantReply(phrase("Grant the requested sensor permission to start this tool.",
                "इस मोड के लिए आवश्यक अनुमति दें।"))
            requestPermissions(arrayOf(permission), MODE_PERMISSION)
        } else activateMode(request)
    }

    private fun activateMode(request: ModeRequest) {
        router.select(request.mode)
        val cue = if (router.mode == request.mode) Haptic.modeCue(router.mode) else Haptic.TOUCH_ATTENTION
        if (request.fromAssistant) replyWithStatus(cue)
        else runtime.playTouchCue(cue)
    }

    private fun stopActiveMode(fromAssistant: Boolean) {
        cancelInterpretation()
        cancelVoice(false)
        stopCaptions()
        runtime.cancelAssistantSpeech()
        router.stopCurrent()
        showSensorStatus("Paused. Camera and microphone off.")
        runtime.playTouchCue(Haptic.TOUCH_PAUSED)
        if (fromAssistant) assistantReply(phrase("Assistance is paused.", "सहायता रोक दी गई है।"))
    }

    private fun openAccessibilitySettings() {
        stopActiveMode(false)
        startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
    }

    private fun startMode(mode: Mode): Boolean = when (mode) {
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
        modeButtons.forEach { (key, button) ->
            ui.styleTool(button, key, ui.modeTitle(key), ui.modeDetail(key), key == mode)
        }
        if (mode == Mode.CONTROL) showSensorStatus(runtime.controlStatus)
        renderAlert()
        updateVoiceUi()
    }

    private fun showSensorStatus(value: String) {
        if (::sensorText.isInitialized && sensorText.text.toString() != value) sensorText.text = value
    }

    private fun renderAlert() {
        if (!::alert.isInitialized || !::router.isInitialized) return
        val event = currentAlert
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
        val modeLabel = if (captionsActive) "Mode: Live captions" else "Mode: ${ui.modeTitle(router.mode)}"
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
        if (alert.text.toString() != message) alert.text = message
    }

    private fun save(profile: Profile) {
        if (runtime.profile == profile && runtime.profilePersisted) return
        val saved = runtime.updateProfile(profile)
        if (!::assistantPanel.isInitialized) return
        profileUpdate = true
        try {
            speechCheck.isChecked = profile.speech
            vibrationCheck.isChecked = profile.vibration
            largeTextCheck.isChecked = profile.largeText
            historyCheck.isChecked = profile.keepRequestHistory
            inputSpinner.setSelection(AssistantInput.entries.indexOf(profile.assistantInput))
            sensitivitySlider.progress = (profile.sensitivity * 100).roundToInt()
            profileSummary.text = AssistancePersonalization.summary(profile)
        } finally { profileUpdate = false }
        assistantPanel.updateProfile(profile)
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

    private fun editVoiceKey() {
        val input = EditText(this).apply {
            hint = "ElevenLabs API key"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            isSingleLine = true
            isSaveEnabled = false
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        }
        val body = ui.column().apply {
            setPadding(ui.dp(20), ui.dp(8), ui.dp(20), 0)
            addView(ui.label("Enter a personal key with Text to Speech and Speech to Text access. It is encrypted on this phone and sent only to ElevenLabs over HTTPS.", 16, ui.secondary))
            addView(input)
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("ElevenLabs API key")
            .setView(body)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Save key", null)
            .create()
        dialog.setOnShowListener {
            dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                if (!runtime.voiceCredentials.save(input.text.toString())) {
                    input.error = "Enter a valid key without spaces."
                    return@setOnClickListener
                }
                runtime.stopSpeech()
                voiceAvailable = voiceInput.isAvailable()
                runtime.updateVoiceStatus("ElevenLabs key saved. Test the voice to verify access.")
                input.text.clear()
                dialog.dismiss()
            }
        }
        dialog.setOnDismissListener { input.text.clear() }
        dialog.show()
    }

    private fun voiceInProgress(): Boolean = ::voiceInput.isInitialized &&
        (voiceStarting || (voiceInput.active && !captionsActive))

    private fun onVoiceTap() {
        if (voiceInProgress()) {
            cancelVoice(true)
            assistantReply(phrase("Voice request cancelled.", "आवाज़ का अनुरोध रद्द कर दिया गया।"), speak = false)
            return
        }
        runtime.assistant.endRequest()
        voiceAvailable = voiceInput.isAvailable()
        if (!voiceAvailable) {
            updateVoiceUi()
            runtime.playTouchCue(Haptic.TOUCH_ATTENTION)
            assistantReply(phrase("Add your ElevenLabs API key in Modes & settings to use voice requests.",
                "आवाज़ के अनुरोधों के लिए सेटिंग्स में ElevenLabs API key जोड़ें।"), speak = false)
            return
        }
        stopCaptions()
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), VOICE_PERMISSION)
        } else beginVoice()
    }

    private fun beginVoice() {
        if (!resumed || voiceInProgress()) return
        stopCaptions()
        val activeAlert = runtime.feedback.current
        if (activeAlert != null && (activeAlert.priority >= Priority.WARNING || router.mode == Mode.SOUND)) {
            assistantReply(phrase("A sensor alert is active. Use text or wait for the alert to end before speaking a request.",
                "अभी अलर्ट सक्रिय है। अनुरोध लिखें या अलर्ट खत्म होने का इंतज़ार करें।"), speak = false)
            return
        }
        matcher.cancel()
        assistantPanel.setBusy(false)
        assistantPanel.hideKeyboard()
        runtime.stopSpeech()
        soundPausedForVoice = router.mode == Mode.SOUND
        if (soundPausedForVoice) {
            sound.stop()
            showSensorStatus("Sound monitoring paused for this voice request.")
        }
        voiceStarting = true
        val token = ++voiceGeneration
        assistantPanel.updateVoice(true, "Starting ElevenLabs recognition…")
        main.postDelayed({
            if (token != voiceGeneration || !resumed) return@postDelayed
            voiceStarting = false
            voiceTimeout = Runnable {
                if (token == voiceGeneration) {
                    cancelVoice(true)
                    assistantReply("Voice request timed out. Try again or type your request.")
                }
            }.also { main.postDelayed(it, 25_000) }
            voiceInput.start(runtime.profile.language,
                status = { note ->
                    if (token == voiceGeneration) assistantPanel.updateVoice(true, note)
                },
                partial = { text ->
                    if (token == voiceGeneration) assistantPanel.updateVoice(true,
                        if (text.isBlank()) "Listening with ElevenLabs…" else text.take(240))
                },
                committed = { text ->
                    if (token == voiceGeneration) {
                        cancelVoice(true)
                        submitAssistantRequest(text.take(240), RequestSource.VOICE)
                    }
                },
                failure = { message ->
                    if (token == voiceGeneration) {
                        cancelVoice(true)
                        assistantReply(message)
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
        voiceTimeout?.let { main.removeCallbacks(it) }
        voiceTimeout = null
        if (!captionsActive) voiceInput.cancel()
        if (restartSound && resumeSound && resumed && router.mode == Mode.SOUND) sound.start()
        updateVoiceUi()
    }

    private fun updateVoiceUi() {
        if (!::assistantPanel.isInitialized || !::router.isInitialized || voiceInProgress()) return
        val message = when {
            !voiceAvailable -> "Add your ElevenLabs API key in Modes & settings for voice and live captions."
            captionsActive -> "A voice request stops live captions before using your microphone."
            router.mode == Mode.SOUND -> "Speaking a request briefly pauses sound monitoring. Type for uninterrupted monitoring."
            else -> "Voice uses ElevenLabs and requires internet. ${runtime.voiceStatus}"
        }
        assistantPanel.updateVoice(false, message)
    }

    private fun onCaptionTap() {
        if (captionsActive) stopCaptions() else requestCaptions()
    }

    private fun requestCaptions() {
        showPage(true)
        assistantPanel.hideKeyboard()
        assistantPanel.showCaptions()
        if (captionsActive) return
        if (!voiceInput.isAvailable()) {
            assistantPanel.captions.active(false, "Add your ElevenLabs API key in Modes & settings.")
            return
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), CAPTION_PERMISSION)
        } else beginCaptions()
    }

    private fun beginCaptions() {
        if (!resumed || captionsActive) return
        cancelInterpretation()
        cancelVoice(false)
        router.stopCurrent()
        runtime.stopSpeech()
        captionsActive = true
        renderAlert()
        showSensorStatus("Live captions connecting…")
        assistantPanel.captions.setPartial("")
        assistantPanel.captions.active(true, "Connecting to ElevenLabs…")
        assistantPanel.showCaptions()
        voiceInput.start(null,
            status = { note ->
                assistantPanel.captions.active(true, note)
                showSensorStatus(note)
            },
            partial = assistantPanel.captions::setPartial,
            committed = assistantPanel.captions::commit,
            failure = { message -> stopCaptions(message) })
        updateVoiceUi()
    }

    private fun stopCaptions(message: String = "Captions stopped.") {
        if (!captionsActive) return
        captionsActive = false
        voiceInput.cancel()
        assistantPanel.captions.active(false, message)
        showSensorStatus(message)
        renderAlert()
        updateVoiceUi()
    }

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
        if (!::router.isInitialized) return
        val granted = results.firstOrNull() == PackageManager.PERMISSION_GRANTED
        if (requestCode == CAPTION_PERMISSION) {
            if (granted) {
                if (resumed) beginCaptions() else pendingCaptionStart = true
            } else {
                assistantPanel.captions.active(false, "Microphone permission is required for live captions.")
            }
            return
        }
        if (requestCode == VOICE_PERMISSION) {
            if (granted) {
                if (resumed) beginVoice() else pendingVoiceStart = true
            } else {
                runtime.playTouchCue(Haptic.TOUCH_ATTENTION)
                assistantReply(phrase("Microphone permission is needed for voice requests. You can type instead.",
                    "आवाज़ के अनुरोध के लिए माइक्रोफोन की अनुमति चाहिए। आप लिख सकते हैं।"))
            }
            return
        }
        if (requestCode != MODE_PERMISSION) return
        val requested = permissionMode ?: return
        permissionMode = null
        if (granted) {
            if (resumed) activateMode(requested) else pendingStart = requested
        } else {
            showSensorStatus("Permission denied. You can grant it from Settings and try again.")
            runtime.playTouchCue(Haptic.TOUCH_ATTENTION)
            if (requested.fromAssistant) assistantReply(phrase("Sensor permission is required to start this mode.",
                "यह मोड शुरू करने के लिए सेंसर की अनुमति चाहिए।"))
        }
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        if (::voiceInput.isInitialized) {
            voiceAvailable = voiceInput.isAvailable()
            updateVoiceUi()
        }
        pendingStart?.let { request -> pendingStart = null; activateMode(request) }
        if (pendingVoiceStart) {
            pendingVoiceStart = false
            beginVoice()
        }
        if (pendingCaptionStart) {
            pendingCaptionStart = false
            beginCaptions()
        }
    }

    override fun onPause() {
        resumed = false
        if (::router.isInitialized) {
            cancelVoice(false)
            stopCaptions()
            cancelInterpretation()
            runtime.cancelAssistantSpeech()
            val previous = router.mode
            router.pauseScreenModes()
            if (previous == Mode.GUIDE || previous == Mode.SOUND) {
                showSensorStatus("Paused. Select a mode to resume.")
                runtime.playTouchCue(Haptic.TOUCH_PAUSED)
            }
        }
        super.onPause()
    }

    override fun onDestroy() {
        if (::voiceInput.isInitialized) cancelVoice(false)
        if (::matcher.isInitialized) matcher.close()
        if (::sound.isInitialized) sound.close()
        if (::guide.isInitialized) guide.stop()
        runtime.text.listener = null
        runtime.controlListener = null
        runtime.assistant.storageListener = null
        runtime.voiceStatusListener = null
        super.onDestroy()
    }

    companion object {
        private const val MODE_PERMISSION = 20
        private const val VOICE_PERMISSION = 21
        private const val CAPTION_PERMISSION = 22
    }
}

