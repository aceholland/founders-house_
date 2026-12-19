package org.guideagent.modules.extended

import android.graphics.Color
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.SeekBar
import org.guideagent.modules.sign.ReferenceSignLibrary
import org.guideagent.modules.sign.ReferenceSign
import org.guideagent.modules.sign.SignTemplateStore
import org.guideagent.modules.sign.signLabelKey
import org.guideagent.ui.ToolActivity
import kotlin.math.abs

internal fun buildMediaSignPanel(host: ToolActivity): LinearLayout = CaptionedMediaPanel(host).view

internal class CaptionedMediaPanel(private val host: ToolActivity, private val beforePlay: () -> Unit = {}) {
    private val ui = host.ui
    private val main = Handler(Looper.getMainLooper())
    private val learned = SignTemplateStore(host).load().orEmpty().associateBy { signLabelKey(it.label) }
    private var references = playbackReferences(host)
    val view = ui.card()
    private var source: Uri? = null
    private var lesson = false
    private var cues = emptyList<MediaCaption>()
    private var duration = 0
    private var position = 0
    private var generation = 0
    private var captionGeneration = 0
    private var loading = false
    private var playbackActive = false
    private var scrubbing = false
    private var activeCue: MediaCaption? = null
    private var referenceCue: MediaCaption? = null
    private var failedReference: MediaCaption? = null
    private var lastReferenceSeek = 0L
    private var ticking: Runnable? = null

    private val video = LocalMediaView(host).apply { contentDescription = "Selected local video" }
    private val skeleton = SignSkeletonView(host, ui.primary, ui.accent, ui.warning).apply {
        background = ui.surface(ui.panel, ui.border, radius = 12)
        contentDescription = "Taught sign overlay on the current video caption"
        visibility = View.GONE
    }
    private val referenceOverlay = LocalMediaView(host).apply {
        contentDescription = "Labelled ISL reference video over the matching caption"
        visibility = View.GONE
        setMuted(true)
    }
    private val caption = ui.label("", 21, Color.WHITE).apply {
        setBackgroundColor(Color.argb(220, 0, 0, 0))
        setPadding(ui.dp(12), ui.dp(8), ui.dp(12), ui.dp(8))
        maxLines = 4
        visibility = View.GONE
    }
    private val fullCaption = ui.label("No caption active.", 19, ui.primary).apply { setTextIsSelectable(true) }
    private val cueStatus = ui.label("", 17, ui.secondary)
    private val selection = ui.label("Choose a local video to begin.", 17, ui.secondary)
    private val captionSelection = ui.label("Choose an SRT or WebVTT caption file.", 17, ui.secondary)
    private val elapsed = ui.label("0:00", 16, ui.secondary)
    private val mute = ui.checkBox("Mute video audio", false)
    private val showSigns = ui.checkBox("Show matching signs over video", true)
    private val play = ui.button("Play video", true, ::togglePlay)
    private val playerControls = ui.column()
    private val seek = SeekBar(host).apply {
        max = 1
        isEnabled = false
        minimumHeight = ui.dp(48)
        contentDescription = "Seek within the local video"
    }

    init {
        view.addView(ui.label("Signs over local video", 23, ui.primary, true))
        view.addView(ui.label("Try the lesson or choose a video with matching SRT or WebVTT captions.", 17, ui.secondary))
        view.addView(ui.button("Open classroom practice video", false) {
            releasePlayer()
            captionGeneration++
            source = null
            lesson = true
            position = 0
            duration = 0
            cues = host.assets.open("lesson/school.vtt").bufferedReader().use { parseMediaCaptions(it.readText()) }.orEmpty()
            selection.text = "Meeting at school · 20-second vocabulary lesson"
            captionSelection.text = "Four timed captions with matching ISL vocabulary videos."
            updateAt(0)
            togglePlay()
        })
        view.addView(ui.button("Choose local video", false, ::selectVideo))
        view.addView(selection)
        view.addView(ui.button("Choose caption file", false, ::selectCaptions))
        view.addView(captionSelection)
        val stage = FrameLayout(host).apply {
            addView(video, FrameLayout.LayoutParams(-1, -1))
            addView(skeleton, FrameLayout.LayoutParams(ui.dp(175), ui.dp(185), Gravity.TOP or Gravity.END).apply {
                topMargin = ui.dp(8)
                marginEnd = ui.dp(8)
            })
            addView(referenceOverlay, FrameLayout.LayoutParams(ui.dp(175), ui.dp(185), Gravity.TOP or Gravity.END).apply {
                topMargin = ui.dp(8)
                marginEnd = ui.dp(8)
            })
            addView(caption, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
        }
        view.addView(playerControls)
        playerControls.addView(stage, LinearLayout.LayoutParams(-1, ui.dp(300)))
        playerControls.addView(fullCaption)
        playerControls.addView(cueStatus)
        playerControls.addView(elapsed)
        playerControls.addView(seek)
        playerControls.addView(play)
        playerControls.addView(ui.button("Stop and return to the beginning", false) {
            releasePlayer()
            position = 0
            updateAt(0)
            host.status("Video stopped.")
        })
        playerControls.addView(showSigns)
        playerControls.addView(mute)
        if (learned.isEmpty()) playerControls.addView(ui.label("Teach a sign phrase in Communication to add personal skeleton overlays.", 17, ui.secondary))
        if (references.isNotEmpty()) view.addView(ui.label(ReferenceSignLibrary.CREDIT, 14, ui.secondary))
        showSigns.setOnCheckedChangeListener { _, _ -> updateAt(position) }
        mute.setOnCheckedChangeListener { _, checked -> video.setMuted(checked) }
        seek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onStartTrackingTouch(bar: SeekBar?) { scrubbing = true }
            override fun onProgressChanged(bar: SeekBar?, progress: Int, fromUser: Boolean) {
                if (fromUser) updateAt(progress)
            }
            override fun onStopTrackingTouch(bar: SeekBar?) {
                scrubbing = false
                if (video.ready) video.seekTo(position)
            }
        })
        host.addCleanup(::releasePlayer)
        updateControls()
    }

    private fun selectVideo() {
        releasePlayer()
        host.pickDocument("video/*") { uri ->
            if (lesson || source != null && source != uri) {
                captionGeneration++
                cues = emptyList()
                captionSelection.text = "Choose captions matching the new video."
            }
            source = uri
            lesson = false
            duration = 0
            position = 0
            selection.text = "Video selected. Choose Play to open it."
            updateAt(0)
            updateControls()
        }
    }

    private fun selectCaptions() {
        releasePlayer()
        host.pickDocument("*/*") { uri ->
            val token = ++captionGeneration
            cues = emptyList()
            updateAt(position)
            captionSelection.text = "Reading caption file…"
            Thread({
                val parsed = runCatching {
                    requireNotNull(parseMediaCaptions(readLocalText(host, uri, MAX_CAPTION_BYTES)))
                }.getOrNull()
                host.runOnUiThread {
                    if (host.isDestroyed || host.isFinishing || token != captionGeneration) return@runOnUiThread
                    if (parsed == null) {
                        captionSelection.text = "Caption file could not be read. Choose a valid SRT or WebVTT file."
                    } else {
                        cues = parsed
                        val matching = cues.count {
                            val key = signLabelKey(it.text)
                            key in learned || key in references
                        }
                        captionSelection.text = "${cues.size} captions loaded · $matching with an available sign"
                        updateAt(position)
                    }
                }
            }, "GuideMediaCaptions").start()
        }
    }

    private fun togglePlay() {
        if (loading) {
            releasePlayer()
            return
        }
        if (playbackActive) {
            playbackActive = false
            video.pause()
            stopTicking()
            updateAt(video.positionMs)
            updateControls()
            return
        }
        beforePlay()
        if (video.ready) {
            if (position >= duration && duration > 0) {
                video.seekTo(0)
                updateAt(0)
            }
            playbackActive = true
            video.play()
            if (video.ready) startTicking()
            updateControls()
            return
        }
        val uri = source
        if (uri == null && !lesson) return
        val token = ++generation
        loading = true
        updateControls()
        host.status("Opening local video…")
        val prepared: (Int) -> Unit = prepared@{ length ->
            if (token != generation) return@prepared
            duration = length.coerceAtLeast(0)
            loading = false
            if (position >= duration) position = 0
            video.seekTo(position)
            playbackActive = true
            video.play()
            if (video.ready) {
                updateAt(position)
                startTicking()
                host.status(if (cues.isEmpty()) "Video playing without captions." else "Video playing with captions.")
                host.bringIntoView(video)
            }
            updateControls()
        }
        val ended = {
            if (token == generation) {
                playbackActive = false
                stopTicking()
                updateAt(duration)
                updateControls()
                host.status("Video finished.")
            }
        }
        val failed = {
            if (token == generation) {
                loading = false
                playbackActive = false
                stopTicking()
                updateControls()
                host.status("This video could not be played on the phone.")
            }
        }
        if (lesson) video.loadAsset("lesson/school.mp4", false, prepared, ended, failed)
        else video.loadDocument(requireNotNull(uri), false, prepared, ended, failed)
    }

    private fun startTicking() {
        stopTicking()
        val token = generation
        ticking = object : Runnable {
            override fun run() {
                if (token != generation || !video.ready) return
                if (!scrubbing) updateAt(video.positionMs)
                if (playbackActive) main.postDelayed(this, 70)
                else updateControls()
            }
        }.also { main.post(it) }
    }

    private fun stopTicking() {
        ticking?.let(main::removeCallbacks)
        ticking = null
    }

    private fun releasePlayer() {
        generation++
        stopTicking()
        if (video.ready && !scrubbing) position = video.positionMs
        video.clear()
        clearReference()
        loading = false
        playbackActive = false
        scrubbing = false
        updateControls()
    }

    fun stop() = releasePlayer()

    fun refreshReferences() {
        clearReference()
        references = playbackReferences(host)
        updateAt(position)
    }

    private fun updateAt(time: Int) {
        position = time.coerceAtLeast(0)
        elapsed.text = if (duration > 0) "${clockText(position)} / ${clockText(duration)}" else clockText(position)
        seek.max = duration.coerceAtLeast(1)
        if (!scrubbing) seek.progress = position.coerceAtMost(seek.max)
        val cue = captionAt(cues, position.toLong())
        if (activeCue != cue) {
            activeCue = cue
            caption.text = cue?.text.orEmpty()
            caption.visibility = if (cue == null) View.GONE else View.VISIBLE
            fullCaption.text = cue?.text ?: "No caption active."
        }
        val sign = cue?.let { learned[signLabelKey(it.text)] }
        val reference = cue?.let { references[signLabelKey(it.text)] }
        if (cue != null && sign != null && showSigns.isChecked) {
            clearReference()
            skeleton.visibility = View.VISIBLE
            skeleton.showAt(sign.examples.first(), captionFraction(cue, position.toLong()))
            if (cueStatus.text.toString() != "Matching taught sign") cueStatus.text = "Matching taught sign"
        } else if (cue != null && reference != null && showSigns.isChecked && (lesson || source != null)) {
            clearSkeleton()
            updateReference(cue, reference)
        } else {
            clearSkeleton()
            clearReference()
            val message = when {
                cue == null -> ""
                !showSigns.isChecked -> "Sign overlay hidden."
                else -> "Caption only. Teach this exact phrase to add its sign."
            }
            if (cueStatus.text.toString() != message) cueStatus.text = message
        }
    }

    private fun clearSkeleton() {
        if (skeleton.visibility != View.GONE) {
            skeleton.clear()
            skeleton.visibility = View.GONE
        }
    }

    private fun clearReference() {
        if (referenceCue != null || referenceOverlay.visibility != View.GONE) {
            referenceCue = null
            failedReference = null
            referenceOverlay.clear()
            referenceOverlay.visibility = View.GONE
        }
    }

    private fun updateReference(cue: MediaCaption, reference: ReferenceSign) {
        if (failedReference == cue) return
        if (referenceCue != cue) {
            referenceCue = cue
            failedReference = null
            lastReferenceSeek = 0
            referenceOverlay.visibility = View.VISIBLE
            referenceOverlay.loadSign(reference, autoplay = false,
                onPrepared = { if (referenceCue == cue) syncReference(cue, force = true) },
                onError = {
                    if (referenceCue == cue) {
                        failedReference = cue
                        referenceOverlay.visibility = View.GONE
                        cueStatus.text = "Reference unavailable. Caption remains visible."
                    }
                })
        }
        if (failedReference == cue) return
        if (referenceOverlay.ready) syncReference(cue, force = false)
        val label = "${reference.sourceTitle} for ${reference.label}"
        if (cueStatus.text.toString() != label) cueStatus.text = label
    }

    private fun syncReference(cue: MediaCaption, force: Boolean) {
        val length = referenceOverlay.durationMs
        if (length <= 0) return
        val fraction = captionFraction(cue, position.toLong())
        val expected = (length * fraction).toInt().coerceIn(0, (length - 1).coerceAtLeast(0))
        val now = SystemClock.uptimeMillis()
        if (force || (abs(referenceOverlay.positionMs - expected) > 300 && now - lastReferenceSeek >= 350)) {
            lastReferenceSeek = now
            referenceOverlay.seekTo(expected)
        }
        if (playbackActive && !scrubbing && fraction < 0.98f) {
            if (!referenceOverlay.playing) {
                referenceOverlay.play()
                referenceOverlay.setPlaybackSpeed(length.toFloat() / (cue.endMs - cue.startMs))
            }
        } else referenceOverlay.pause()
    }

    private fun updateControls() {
        play.text = when {
            loading -> "Cancel opening video"
            playbackActive -> "Pause video"
            else -> "Play video"
        }
        play.isEnabled = lesson || source != null
        playerControls.visibility = if (play.isEnabled) View.VISIBLE else View.GONE
        seek.isEnabled = duration > 0
    }

    private fun clockText(milliseconds: Int): String {
        val seconds = milliseconds / 1_000
        return "${seconds / 60}:${(seconds % 60).toString().padStart(2, '0')}"
    }
}
