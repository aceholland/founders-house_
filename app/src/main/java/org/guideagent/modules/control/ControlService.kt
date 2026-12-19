package org.guideagent.modules.control

import android.Manifest
import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.KeyguardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ApplicationInfo
import android.content.pm.ServiceInfo
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.widget.Button
import org.guideagent.R
import java.lang.ref.WeakReference
import org.guideagent.core.AgentRuntime
import org.guideagent.core.AdditionalTool
import org.guideagent.core.FeedbackEvent
import org.guideagent.core.GestureAction
import org.guideagent.core.Haptic
import org.guideagent.core.Priority
import org.guideagent.ui.MainActivity
import org.guideagent.ui.ToolActivity

class ControlService : AccessibilityService() {
    private lateinit var runtime: AgentRuntime
    private lateinit var windows: WindowManager
    private var camera: HeadCamera? = null
    private var cursor: PointerOverlay? = null
    private var stopButton: Button? = null
    private val main = Handler(Looper.getMainLooper())
    private var generation = 0
    private var nextSampleAt = 0L
    private val frameTimeout = Runnable {
        if (active) stopControl("No front camera frames. Close other camera apps, then start Control again.")
    }
    private val dwell = PointerDwell()
    private var actionSequence = 0
    private val screenGrant = ScreenReadGrant(SystemClock::elapsedRealtime)
    private val screenReadTask = Runnable { tryVerifiedScreenRead() }
    private var screenReadPending = false
    private var pendingScroll: String? = null
    private val scrollTask = Runnable {
        pendingScroll?.let { action ->
            pendingScroll = null
            performVoiceNavigation(action)
        }
    }
    var active: Boolean = false
        private set

    override fun onServiceConnected() {
        runtime = AgentRuntime.get(this)
        windows = getSystemService(WindowManager::class.java)
        serviceReference = WeakReference(this)
    }

    fun begin(): Boolean {
        if (!::runtime.isInitialized || checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return false
        stopControl()
        val token = generation
        return try {
            val notification = notification()
            if (Build.VERSION.SDK_INT >= 30) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA)
            } else startForeground(NOTIFICATION_ID, notification)
            createOverlays()
            active = true
            runtime.reportControl(true, "Hold your head neutral to calibrate the pointer.")
            main.postDelayed(frameTimeout, 15_000L)
            camera = HeadCamera(this, { runtime.profile }, { frame, calibrating ->
                main.post { if (active && token == generation) onPointer(frame, calibrating) }
            }, { message ->
                main.post {
                    if (token == generation) {
                        stopControl(message)
                    }
                }
            }).also { it.start() }
            true
        } catch (_: Exception) {
            stopControl("Control unavailable. Start it from Guide Agent with the camera permission enabled.")
            false
        }
    }

    private fun notification(): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Hands-free control", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val stop = PendingIntent.getService(this, 1, Intent(this, ControlService::class.java).setAction(STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .setContentTitle("Guide Agent control active")
            .setContentText("Front camera tracks your head on-device")
            .setOngoing(true).setContentIntent(open)
            .addAction(Notification.Action.Builder(null, "Stop control", stop).build())
            .build()
    }

    private fun createOverlays() {
        val pointer = PointerOverlay()
        windows.addView(pointer, WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN, PixelFormat.TRANSLUCENT))
        cursor = pointer
        val stop = Button(this).apply {
            setText(R.string.stop_control)
            isAllCaps = false
            textSize = 16f
            minHeight = (56 * resources.displayMetrics.density).toInt()
            setTextColor(getColor(R.color.guide_paper))
            background = GradientDrawable().apply {
                setColor(getColor(R.color.guide_ink))
                cornerRadius = 18 * resources.displayMetrics.density
                setStroke((2 * resources.displayMetrics.density).toInt(), getColor(R.color.guide_paper))
            }
            setPadding((14 * resources.displayMetrics.density).toInt(), 0,
                (14 * resources.displayMetrics.density).toInt(), 0)
            setOnClickListener { stopControl() }
        }
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT).apply {
            gravity = Gravity.TOP or Gravity.END
            y = (28 * resources.displayMetrics.density).toInt()
        }
        windows.addView(stop, params)
        stopButton = stop
    }

    private fun onPointer(frame: PointerFrame?, calibrating: Boolean) {
        val view = cursor ?: return
        main.removeCallbacks(frameTimeout)
        main.postDelayed(frameTimeout, 8_000L)
        val now = SystemClock.uptimeMillis()
        val locked = getSystemService(KeyguardManager::class.java).isKeyguardLocked
        if (frame == null || !pointerInputAllowed(now - frame.time, view.width, view.height, locked)) {
            dwell.reset()
            view.visible = false
            view.invalidate()
            runtime.reportControl(true, when {
                locked -> "Unlock your phone to use hands-free control."
                calibrating -> "Face found. Hold still to center the pointer."
                frame == null -> "Front camera on. Center your face in good light."
                else -> "Waiting for a fresh face position."
            })
            return
        }
        view.visible = true
        view.xFraction = frame.x
        view.yFraction = frame.y
        view.invalidate()
        val origin = IntArray(2)
        view.getLocationOnScreen(origin)
        val x = origin[0] + view.width * frame.x
        val y = origin[1] + view.height * frame.y
        val settings = runtime.profile
        fun describe(action: GestureAction) = if (action == GestureAction.NONE) "off"
            else action.name.lowercase().replace('_', ' ')
        runtime.reportControl(true, "Smile: ${describe(settings.smile)}. Turn: ${describe(settings.headTurn)}. Hold for ${settings.holdMs} ms.")
        if (frame.action != null || frame.gestureHeld || !settings.dwellClick) {
            dwell.reset()
            frame.action?.let { action -> execute(action, x, y) }
        } else if (dwell.update(x, y, 14f * resources.displayMetrics.density, settings.dwellMs, frame.time)) {
            execute(GestureAction.CLICK, x, y)
        }
        if (active && now >= nextSampleAt) {
            nextSampleAt = now + 1_000L
            runtime.reportControlSample()
        }
    }

    private fun execute(action: GestureAction, x: Float, y: Float) {
        val sent = when (action) {
            GestureAction.BACK -> performGlobalAction(GLOBAL_ACTION_BACK)
            GestureAction.HOME -> performGlobalAction(GLOBAL_ACTION_HOME)
            GestureAction.CLICK, GestureAction.SCROLL_DOWN -> {
                val path = Path().apply {
                    moveTo(x, y)
                    if (action == GestureAction.SCROLL_DOWN) lineTo(x, (y - 360).coerceAtLeast(10f))
                }
                dispatchGesture(GestureDescription.Builder().addStroke(
                    GestureDescription.StrokeDescription(path, 0, if (action == GestureAction.CLICK) 80 else 350)
                ).build(), null, null)
            }
            GestureAction.NONE -> false
            GestureAction.VOICE_WORKFLOWS -> {
                stopControl()
                runCatching {
                    startActivity(Intent(this, ToolActivity::class.java)
                        .putExtra(ToolActivity.EXTRA_TOOL, AdditionalTool.VOICE_WORKFLOW.name)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }.isSuccess
            }
            GestureAction.START_GUIDE, GestureAction.START_SOUND, GestureAction.TRUSTED_CONTACT -> {
                val request = when (action) {
                    GestureAction.START_GUIDE -> "start guide"
                    GestureAction.START_SOUND -> "start sound"
                    else -> AdditionalTool.CONTACT.request
                }
                stopControl()
                runtime.queueGestureRequest(request)
                runCatching {
                    startActivity(Intent(this, MainActivity::class.java)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                }.onFailure { runtime.takeGestureRequest() }.isSuccess
            }
        }
        if (action in setOf(GestureAction.VOICE_WORKFLOWS, GestureAction.START_GUIDE, GestureAction.START_SOUND,
                GestureAction.TRUSTED_CONTACT)) {
            if (!sent) runtime.announceAssistant("Could not open the selected assistance tool.")
            return
        }
        val name = action.name.lowercase().replace('_', ' ')
        val event = FeedbackEvent("gesture-${++actionSequence}", Priority.INFO,
            if (sent) "${name.replaceFirstChar { it.uppercase() }} action" else "Could not perform $name",
            1f, Haptic.ACTION)
        runtime.feedback.replace("control", listOf(event))
        val sequence = actionSequence
        main.postDelayed({ if (sequence == actionSequence) runtime.feedback.clear("control") }, 900)
    }

    fun recenter() { camera?.recenter() }

    /** Fixed navigation actions, invoked only by the explicit voice workflow screen. */
    internal fun performVoiceNavigation(action: String): Boolean {
        if (!::runtime.isInitialized || runtime.feedback.current?.priority == Priority.DANGER ||
            getSystemService(KeyguardManager::class.java).isKeyguardLocked) return false
        return when (action) {
            "home", "go home" -> performGlobalAction(GLOBAL_ACTION_HOME)
            "back", "go back" -> performGlobalAction(GLOBAL_ACTION_BACK)
            "scroll down", "scroll up" -> {
                val metrics = resources.displayMetrics
                val down = action == "scroll down"
                val x = metrics.widthPixels * 0.5f
                val start = metrics.heightPixels * if (down) 0.75f else 0.30f
                val end = metrics.heightPixels * if (down) 0.30f else 0.75f
                val path = Path().apply { moveTo(x, start); lineTo(x, end) }
                dispatchGesture(GestureDescription.Builder()
                    .addStroke(GestureDescription.StrokeDescription(path, 0, 350)).build(), null, null)
            }
            else -> false
        }
    }

    /** Give the foreground verification activity time to finish before the one scroll gesture. */
    internal fun scheduleVerifiedScroll(action: String): Boolean {
        if (action !in setOf("scroll down", "scroll up") || !::runtime.isInitialized ||
            runtime.feedback.current?.priority == Priority.DANGER ||
            getSystemService(KeyguardManager::class.java).isKeyguardLocked) return false
        pendingScroll = action
        main.removeCallbacks(scrollTask)
        main.postDelayed(scrollTask, 600)
        return true
    }

    private fun cancelPendingScroll() {
        pendingScroll = null
        main.removeCallbacks(scrollTask)
    }

    internal fun prepareVerifiedScreenRead(targetPackage: String): Boolean {
        if (!::runtime.isInitialized || runtime.feedback.current?.priority == Priority.DANGER ||
            getSystemService(KeyguardManager::class.java).isKeyguardLocked) return false
        val info = runCatching { packageManager.getApplicationInfo(targetPackage, 0) }.getOrNull() ?: return false
        if (targetPackage == packageName || info.flags and
            (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) == 0) return false
        screenGrant.issue(targetPackage)
        screenReadPending = true
        main.removeCallbacks(screenReadTask)
        main.postDelayed(screenReadTask, 700)
        return true
    }

    internal fun cancelScreenRead() {
        screenReadPending = false
        screenGrant.clear()
        main.removeCallbacks(screenReadTask)
    }

    private fun tryVerifiedScreenRead() {
        val target = screenGrant.pending()
        if (target == null) {
            if (screenReadPending) {
                cancelScreenRead()
                runtime.speakExplicit("The selected system screen could not be read in time.")
            }
            return
        }
        if (runtime.feedback.current?.priority == Priority.DANGER ||
            getSystemService(KeyguardManager::class.java).isKeyguardLocked) {
            cancelScreenRead()
            return
        }
        val root = runCatching { rootInActiveWindow }.getOrNull()
        if (root == null) {
            main.postDelayed(screenReadTask, 400)
            return
        }
        try {
            val activePackage = root.packageName?.toString()
            if (activePackage != target) {
                main.postDelayed(screenReadTask, 400)
                return
            }
            if (!screenGrant.consume(target)) return
            screenReadPending = false
            main.removeCallbacks(screenReadTask)
            val labels = runCatching { readVisibleSystemLabels(root) }.getOrDefault(emptyList())
            val message = if (labels.isEmpty()) "No readable system screen labels are available."
                else "Visible controls and labels. ${labels.joinToString(". ")}."
            runtime.speakExplicit(message)
        } finally { recycleScreenNode(root) }
    }

    fun stopControl(reason: String = "Control paused") {
        main.removeCallbacks(frameTimeout)
        dwell.reset()
        generation++
        nextSampleAt = 0L
        active = false
        camera?.close()
        camera = null
        cursor?.let { runCatching { windows.removeView(it) } }
        cursor = null
        stopButton?.let { runCatching { windows.removeView(it) } }
        stopButton = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        if (::runtime.isInitialized) {
            runtime.feedback.clear("control")
            runtime.reportControl(false, reason)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP) { stopControl(); stopSelf(startId) }
        return START_NOT_STICKY
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val target = screenGrant.pending() ?: return
        if (event?.packageName?.toString() == target) {
            main.removeCallbacks(screenReadTask)
            main.postDelayed(screenReadTask, 400)
        }
    }
    override fun onInterrupt() {
        cancelScreenRead()
        cancelPendingScroll()
        stopControl()
    }
    override fun onUnbind(intent: Intent?): Boolean {
        cancelScreenRead()
        cancelPendingScroll()
        stopControl()
        if (instance === this) serviceReference = null
        return super.onUnbind(intent)
    }
    override fun onDestroy() {
        cancelScreenRead()
        cancelPendingScroll()
        stopControl()
        if (instance === this) serviceReference = null
        super.onDestroy()
    }

    private inner class PointerOverlay : View(this@ControlService) {
        var xFraction = 0.5f
        var yFraction = 0.5f
        var visible = false
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val ink = getColor(R.color.guide_ink)
        private val paper = getColor(R.color.guide_paper)
        private val rose = getColor(R.color.guide_rose)
        init { importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO }
        override fun onDraw(canvas: Canvas) {
            if (!visible) return
            val cx = xFraction * width
            val cy = yFraction * height
            val radius = 15 * resources.displayMetrics.density
            paint.style = Paint.Style.FILL
            paint.color = paper
            canvas.drawCircle(cx, cy, radius + 7 * resources.displayMetrics.density, paint)
            paint.color = ink
            canvas.drawCircle(cx, cy, radius + 4 * resources.displayMetrics.density, paint)
            paint.color = rose
            canvas.drawCircle(cx, cy, radius, paint)
            paint.color = ink
            canvas.drawCircle(cx, cy, 3f * resources.displayMetrics.density, paint)
        }
    }

    companion object {
        private var serviceReference: WeakReference<ControlService>? = null
        val instance: ControlService? get() = serviceReference?.get()
        private const val CHANNEL = "guide_control"
        private const val NOTIFICATION_ID = 21
        private const val STOP = "org.guideagent.STOP_CONTROL"
    }
}

