package org.guideagent.ui

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.CheckBox
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.Spinner
import android.widget.TextView
import org.guideagent.R
import org.guideagent.core.AgentRuntime
import org.guideagent.core.FeedbackEvent
import org.guideagent.core.GestureAction
import org.guideagent.core.Mode
import org.guideagent.core.ModeRouter
import org.guideagent.core.Priority
import org.guideagent.core.Profile
import org.guideagent.core.localizeAlert
import org.guideagent.modules.control.ControlService
import org.guideagent.modules.guide.GuideModule
import org.guideagent.modules.sound.SoundModule

class MainActivity : Activity() {
    private lateinit var runtime: AgentRuntime
    private lateinit var sound: SoundModule
    private lateinit var guide: GuideModule
    private lateinit var router: ModeRouter
    private lateinit var alert: TextView
    private lateinit var modeText: TextView
    private lateinit var sensorText: TextView
    private lateinit var alertPanel: LinearLayout
    private lateinit var root: LinearLayout
    private val modeButtons = mutableMapOf<Mode, Button>()
    private var profileUpdate = false
    private var resumed = false
    private var permissionMode: Mode? = null
    private var pendingStart: Mode? = null
    private var currentAlert: FeedbackEvent? = null
    private val backgroundColor = Color.rgb(17, 24, 32)
    private val panel = Color.rgb(30, 45, 54)
    private val primary = Color.rgb(241, 249, 251)
    private val secondary = Color.rgb(184, 207, 212)
    private val accent = Color.rgb(154, 239, 217)
    private val border = Color.rgb(77, 105, 114)
    private val danger = Color.rgb(255, 163, 163)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        runtime = AgentRuntime.get(this)
        if (runtime.store.introductionAccepted) showModes() else showIntroduction()
    }

    private fun base(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setBackgroundColor(backgroundColor)
        setPadding(dp(20), dp(20), dp(20), dp(20))
    }

    private fun showIntroduction() {
        val content = base().apply {
            addView(label("Guide Agent", 36, primary, true))
            addView(label("Offline assistance", 19, accent, true))
            addView(label("Guide Agent helps you notice obstacles, environmental sounds and control your phone using facial gestures.", 21, primary))
            addView(label("Important safety information", 24, danger, true))
            addView(label("Guide Agent is an experimental assistance tool that complements your cane or guide dog. Keep using your mobility aid and trusted safety practices. Obstacle and drop-off detection can miss hazards. Do not rely on this demo for road crossing, stairs or independent navigation.", 20, primary))
            addView(label("Camera and microphone data are processed in memory on your phone. The guide uses the rear camera only while Guide mode is selected. Hands-free control uses the front camera while explicitly active. You can stop any mode at any time.", 19, secondary))
            addView(label("Guide mode uses Google Play Services for AR (ARCore), provided by Google under the Google Privacy Policy (policies.google.com/privacy). Prepare ARCore before airplane mode.", 18, secondary))
            addView(button("I understand — continue", true) {
                runtime.store.introductionAccepted = true
                showModes()
            })
        }
        setContentView(ScrollView(this).apply { isFillViewport = true; addView(content) })
    }

    private fun showModes() {
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(backgroundColor)
            setPadding(dp(16), dp(12), dp(16), dp(12))
        }
        root.addView(label("Guide Agent", 30, primary, true))
        root.addView(label("OFFLINE • ON-DEVICE", 14, accent, true))
        alertPanel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(12), dp(16), dp(12))
            background = surface(panel, border)
        }
        modeText = label("MODE: PAUSED", 15, accent, true)
        alert = label("Ready", 30, primary, true).apply {
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        sensorText = label("Select a mode to begin.", 17, secondary)
        alertPanel.addView(modeText)
        alertPanel.addView(alert)
        alertPanel.addView(sensorText)
        root.addView(alertPanel, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8); bottomMargin = dp(8) })

        val scroll = ScrollView(this).apply { isFillViewport = true; clipToPadding = false }
        val controls = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        scroll.addView(controls)
        root.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))

        val surfaceContainer = FrameLayout(this)
        root.addView(surfaceContainer, 1, 1)
        sound = SoundModule(this, runtime, ::showSensorStatus)
        guide = GuideModule(this, runtime, surfaceContainer, ::showSensorStatus)
        router = ModeRouter(
            if (runtime.controlActive) Mode.CONTROL else Mode.IDLE,
            runtime.feedback,
            start = ::startMode,
            stop = ::stopMode,
            changed = ::showMode
        )
        controls.addView(label("Modes", 24, primary, true))
        addMode(controls, Mode.GUIDE, "Guide — obstacles and distance")
        addMode(controls, Mode.SOUND, "Sound — environmental alerts")
        addMode(controls, Mode.CONTROL, "Control — head and face gestures")
        controls.addView(button("Stop active mode", false) {
            router.stopCurrent()
            showSensorStatus("Paused. Camera and microphone off.")
        })
        controls.addView(button("Enable hands-free accessibility service", false) {
            router.stopCurrent()
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        })
        controls.addView(button("Recenter head pointer", false) {
            if (runtime.controlActive) ControlService.instance?.recenter()
            else showSensorStatus("Start Control mode first.")
        })

        controls.addView(label("Settings", 24, primary, true))
        controls.addView(label("Alert language", 18, secondary, true))
        addSpinner(controls, "Alert language", listOf("English (India)", "English (US)", "Hindi"),
            listOf("en-IN", "en-US", "hi-IN").indexOf(runtime.profile.language).coerceAtLeast(0)) { index ->
            save(runtime.profile.copy(language = listOf("en-IN", "en-US", "hi-IN")[index]))
        }
        controls.addView(label("Feedback channels", 18, secondary, true))
        val speech = channelCheck("Speech (offline installed voice)", runtime.profile.speech)
        val vibration = channelCheck("Vibration", runtime.profile.vibration)
        val largeText = channelCheck("Large on-screen alert", runtime.profile.largeText)
        controls.addView(speech)
        controls.addView(vibration)
        controls.addView(largeText)

        val channelListener = android.widget.CompoundButton.OnCheckedChangeListener { button, _ ->
            if (!profileUpdate) {
                if (!speech.isChecked && !vibration.isChecked && !largeText.isChecked) {
                    profileUpdate = true
                    button.isChecked = true
                    profileUpdate = false
                    showSensorStatus("Keep at least one feedback channel enabled.")
                } else {
                    save(runtime.profile.copy(speech = speech.isChecked, vibration = vibration.isChecked,
                        largeText = largeText.isChecked))
                }
            }
        }
        speech.setOnCheckedChangeListener(channelListener)
        vibration.setOnCheckedChangeListener(channelListener)
        largeText.setOnCheckedChangeListener(channelListener)
        controls.addView(label("Install your preferred offline Android text-to-speech voice before the demo. Large text and vibration remain available when speech is unavailable.", 16, secondary))
        addSlider(controls, "Guide and sound sensitivity", 100, (runtime.profile.sensitivity * 100).toInt(),
            { "$it%" }) { save(runtime.profile.copy(sensitivity = it / 100f)) }
        addSlider(controls, "Gesture size", 70, (runtime.profile.gestureSize * 100).toInt() - 15,
            { "${it + 15}%" }) { save(runtime.profile.copy(gestureSize = (it + 15) / 100f)) }
        addSlider(controls, "Gesture hold time", 13, (runtime.profile.holdMs - 200) / 100,
            { "${200 + it * 100} ms" }) { save(runtime.profile.copy(holdMs = 200 + it * 100)) }
        val actions = GestureAction.entries
        val actionLabels = listOf("Click pointer", "Back", "Home", "Scroll down", "None")
        controls.addView(label("Smile action", 18, secondary, true))
        addSpinner(controls, "Smile action", actionLabels, actions.indexOf(runtime.profile.smile)) {
            save(runtime.profile.copy(smile = actions[it]))
        }
        controls.addView(label("Head-turn action", 18, secondary, true))
        addSpinner(controls, "Head-turn action", actionLabels, actions.indexOf(runtime.profile.headTurn)) {
            save(runtime.profile.copy(headTurn = actions[it]))
        }
        controls.addView(label("Hold your face neutral during calibration, move your head to position the cursor, then hold the selected gesture. Release before performing it again.", 17, secondary))
        controls.addView(label("Guide mode uses Google Play Services for AR, governed by the Google Privacy Policy (policies.google.com/privacy).", 16, secondary))

        setContentView(root)
        runtime.text.listener = { event ->
            currentAlert = event
            renderAlert()
        }
        runtime.controlListener = { active, message ->
            if (!active) router.controlEnded()
            if (router.mode == Mode.CONTROL || !active) showSensorStatus(message)
        }
        showMode(router.mode)
        if (runtime.controlActive) showSensorStatus(runtime.controlStatus)
    }

    private fun addMode(parent: LinearLayout, mode: Mode, title: String) {
        val button = button(title, true) { requestMode(mode) }
        modeButtons[mode] = button
        parent.addView(button)
    }

    private fun requestMode(mode: Mode) {
        if (mode == Mode.CONTROL && ControlService.instance == null) {
            router.stopCurrent()
            showSensorStatus("Enable Guide Agent hands-free control in Android Accessibility settings, then return here.")
            return
        }
        val permission = if (mode == Mode.SOUND) Manifest.permission.RECORD_AUDIO else Manifest.permission.CAMERA
        if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) {
            router.stopCurrent()
            permissionMode = mode
            requestPermissions(arrayOf(permission), 20)
        } else router.select(mode)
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

    private fun showMode(mode: Mode) {
        if (!::modeText.isInitialized) return
        modeText.text = when (mode) {
            Mode.IDLE -> "MODE: PAUSED"
            Mode.GUIDE -> "MODE: GUIDE"
            Mode.SOUND -> "MODE: SOUND"
            Mode.CONTROL -> "MODE: CONTROL"
        }
        modeButtons.forEach { (key, button) ->
            button.isSelected = key == mode
            val title = when (key) {
                Mode.GUIDE -> "Guide — obstacles and distance"
                Mode.SOUND -> "Sound — environmental alerts"
                Mode.CONTROL -> "Control — head and face gestures"
                else -> "Paused"
            }
            button.text = if (key == mode) getString(R.string.active_mode_label, title) else title
        }
        if (mode == Mode.CONTROL) showSensorStatus(runtime.controlStatus)
        renderAlert()
    }

    private fun showSensorStatus(value: String) {
        if (::sensorText.isInitialized && sensorText.text.toString() != value) sensorText.text = value
    }

    private fun renderAlert() {
        if (!::alert.isInitialized || !::router.isInitialized) return
        val event = currentAlert
        val urgent = event?.priority == Priority.DANGER
        alertPanel.background = surface(panel, if (urgent) danger else border)
        alert.setTextColor(if (urgent) danger else primary)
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
        runtime.updateProfile(profile)
        renderAlert()
    }

    private fun addSlider(parent: LinearLayout, title: String, max: Int, initial: Int,
                          format: (Int) -> String, changed: (Int) -> Unit) {
        val value = label("$title — ${format(initial.coerceIn(0, max))}", 18, primary, true)
        val seek = SeekBar(this).apply {
            id = View.generateViewId()
            this.max = max
            progress = initial.coerceIn(0, max)
            minimumHeight = dp(56)
            contentDescription = title
            if (Build.VERSION.SDK_INT >= 30) stateDescription = format(progress)
            progressTintList = ColorStateList.valueOf(accent)
            thumbTintList = ColorStateList.valueOf(accent)
        }
        value.labelFor = seek.id
        parent.addView(value)
        parent.addView(seek, LinearLayout.LayoutParams(-1, dp(56)))
        seek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(bar: SeekBar?, progress: Int, fromUser: Boolean) {
                value.text = getString(R.string.slider_value, title, format(progress))
                if (Build.VERSION.SDK_INT >= 30) seek.stateDescription = format(progress)
                if (fromUser) changed(progress)
            }
            override fun onStartTrackingTouch(bar: SeekBar?) = Unit
            override fun onStopTrackingTouch(bar: SeekBar?) = Unit
        })
    }

    private fun addSpinner(parent: LinearLayout, title: String, options: List<String>, selection: Int,
                           changed: (Int) -> Unit) {
        val spinner = Spinner(this, Spinner.MODE_DROPDOWN).apply {
            contentDescription = title
            minimumHeight = dp(56)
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
        parent.addView(spinner, LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT))
    }

    private fun channelCheck(title: String, checked: Boolean) = CheckBox(this).apply {
        text = title
        textSize = 18f
        minHeight = dp(56)
        isChecked = checked
        setTextColor(primary)
        buttonTintList = ColorStateList.valueOf(accent)
    }

    private fun label(message: String, size: Int, color: Int, heading: Boolean = false) = TextView(this).apply {
        text = message
        textSize = size.toFloat()
        setTextColor(color)
        setPadding(0, dp(5), 0, dp(5))
        if (heading) {
            setTypeface(typeface, Typeface.BOLD)
            if (Build.VERSION.SDK_INT >= 28) isAccessibilityHeading = true
        }
    }

    private fun button(title: String, emphasized: Boolean, action: () -> Unit) = Button(this).apply {
        isAllCaps = false
        text = title
        textSize = 18f
        setTextColor(if (emphasized) Color.rgb(12, 35, 33) else primary)
        minHeight = dp(56)
        gravity = Gravity.CENTER_VERTICAL or Gravity.START
        setPadding(dp(16), dp(10), dp(16), dp(10))
        background = RippleDrawable(ColorStateList.valueOf(Color.rgb(111, 147, 148)),
            surface(if (emphasized) accent else panel, border), null)
        layoutParams = LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(4)
            bottomMargin = dp(4)
        }
        setOnClickListener { action() }
    }

    private fun surface(fill: Int, stroke: Int) = GradientDrawable().apply {
        setColor(fill)
        cornerRadius = dp(12).toFloat()
        setStroke(dp(1), stroke)
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density + 0.5f).toInt()

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, results)
        val requested = permissionMode
        permissionMode = null
        if (requestCode != 20 || requested == null || !::router.isInitialized) return
        if (results.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
            if (resumed) router.select(requested) else pendingStart = requested
        } else showSensorStatus("Permission denied. You can grant it from Settings and try again.")
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        pendingStart?.let { mode -> pendingStart = null; router.select(mode) }
    }

    override fun onPause() {
        resumed = false
        if (::router.isInitialized) {
            val previous = router.mode
            router.pauseScreenModes()
            if (previous == Mode.GUIDE || previous == Mode.SOUND) showSensorStatus("Paused. Select a mode to resume.")
        }
        super.onPause()
    }

    override fun onDestroy() {
        if (::sound.isInitialized) sound.close()
        if (::guide.isInitialized) guide.stop()
        runtime.text.listener = null
        runtime.controlListener = null
        super.onDestroy()
    }
}

