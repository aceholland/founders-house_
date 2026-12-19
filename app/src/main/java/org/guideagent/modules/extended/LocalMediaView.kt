package org.guideagent.modules.extended

import android.content.Context
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.view.Surface
import android.view.TextureView
import android.widget.FrameLayout
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction

/** Local media playback through a TextureView, so native captions and signs can sit above it. */
internal class LocalMediaView(context: Context) : FrameLayout(context), TextureView.SurfaceTextureListener {
    private sealed interface Source {
        data class Asset(val path: String) : Source
        data class Document(val uri: Uri) : Source
    }
    private data class Session(
        val source: Source,
        val prepared: (Int) -> Unit,
        val ended: () -> Unit,
        val failed: () -> Unit
    )
    private val texture = TextureView(context)
    private var display: Surface? = null
    private var current: Session? = null
    private var player: MediaPlayer? = null
    private var prepared = false
    private var playRequested = false
    private var muted = false
    private var videoWidth = 0
    private var videoHeight = 0

    val ready: Boolean get() = prepared
    val playing: Boolean get() = prepared && runCatching { player?.isPlaying == true }.getOrDefault(false)
    val durationMs: Int get() = if (prepared) runCatching { player?.duration ?: 0 }.getOrDefault(0) else 0
    val positionMs: Int get() = if (prepared) runCatching { player?.currentPosition ?: 0 }.getOrDefault(0) else 0

    init {
        setBackgroundColor(Color.BLACK)
        texture.alpha = 0f
        addView(texture, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        texture.surfaceTextureListener = this
    }

    fun loadAsset(path: String, autoplay: Boolean = true, onPrepared: (Int) -> Unit = {},
                  onEnd: () -> Unit = {}, onError: () -> Unit = {}) =
        open(Session(Source.Asset(path), onPrepared, onEnd, onError), autoplay)

    fun loadDocument(uri: Uri, autoplay: Boolean = false, onPrepared: (Int) -> Unit = {},
                     onEnd: () -> Unit = {}, onError: () -> Unit = {}) =
        open(Session(Source.Document(uri), onPrepared, onEnd, onError), autoplay)

    private fun open(session: Session, autoplay: Boolean) {
        clear()
        current = session
        playRequested = autoplay
        prepareSurface()
    }

    private fun prepareSurface() {
        val session = current ?: return
        val surface = display ?: return
        if (player != null) return
        val media = MediaPlayer()
        player = media
        try {
            media.setAudioAttributes(AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build())
            media.setSurface(surface)
            when (val source = session.source) {
                is Source.Asset -> context.assets.openFd(source.path).use {
                    media.setDataSource(it.fileDescriptor, it.startOffset, it.length)
                }
                is Source.Document -> media.setDataSource(context, source.uri)
            }
            media.setOnVideoSizeChangedListener { _, width, height ->
                if (player === media) {
                    videoWidth = width
                    videoHeight = height
                    fitTexture()
                }
            }
            media.setOnPreparedListener {
                if (player !== media) return@setOnPreparedListener
                prepared = true
                videoWidth = media.videoWidth
                videoHeight = media.videoHeight
                fitTexture()
                setMuted(muted)
                texture.alpha = 1f
                if (playRequested) play()
                if (player !== media) return@setOnPreparedListener
                session.prepared(durationMs)
            }
            media.setOnCompletionListener {
                if (player === media) {
                    playRequested = false
                    session.ended()
                }
            }
            media.setOnErrorListener { _, _, _ ->
                if (player === media) {
                    clear()
                    session.failed()
                }
                true
            }
            media.prepareAsync()
        } catch (_: Exception) {
            clear()
            session.failed()
        }
    }

    fun play() {
        playRequested = true
        if (prepared) runCatching { player?.start() }.onFailure { playbackError() }
    }

    fun pause() {
        playRequested = false
        if (playing) runCatching { player?.pause() }
    }

    fun seekTo(positionMs: Int) {
        if (!prepared) return
        runCatching { player?.seekTo(positionMs.coerceIn(0, durationMs.coerceAtLeast(0))) }
    }

    fun setMuted(value: Boolean) {
        muted = value
        if (prepared) runCatching { player?.setVolume(if (muted) 0f else 1f, if (muted) 0f else 1f) }
    }

    fun setPlaybackSpeed(rate: Float) {
        if (!prepared) return
        runCatching {
            player?.let { media ->
                media.playbackParams = media.playbackParams.setSpeed(rate.coerceIn(0.5f, 2f))
            }
        }
    }

    private fun playbackError() {
        val session = current
        clear()
        session?.failed?.invoke()
    }

    fun clear() {
        playRequested = false
        current = null
        releasePlayer()
    }

    private fun releasePlayer() {
        prepared = false
        texture.alpha = 0f
        videoWidth = 0
        videoHeight = 0
        val previous = player
        player = null
        if (previous != null) {
            runCatching { previous.reset() }
            runCatching { previous.release() }
        }
        texture.setTransform(Matrix())
    }

    private fun fitTexture() {
        if (videoWidth <= 0 || videoHeight <= 0 || texture.width <= 0 || texture.height <= 0) return
        val mediaRatio = videoWidth.toFloat() / videoHeight
        val viewRatio = texture.width.toFloat() / texture.height
        val x = if (viewRatio > mediaRatio) mediaRatio / viewRatio else 1f
        val y = if (viewRatio < mediaRatio) viewRatio / mediaRatio else 1f
        texture.setTransform(Matrix().apply { setScale(x, y, texture.width / 2f, texture.height / 2f) })
    }

    override fun onSurfaceTextureAvailable(value: SurfaceTexture, width: Int, height: Int) {
        display = Surface(value)
        prepareSurface()
    }

    override fun onSurfaceTextureSizeChanged(value: SurfaceTexture, width: Int, height: Int) = fitTexture()
    override fun onSurfaceTextureUpdated(value: SurfaceTexture) = Unit

    override fun onSurfaceTextureDestroyed(value: SurfaceTexture): Boolean {
        playRequested = false
        releasePlayer()
        display?.release()
        display = null
        return true
    }

    override fun onDetachedFromWindow() {
        clear()
        super.onDetachedFromWindow()
    }
}

/** Read a user-selected text document in memory, without importing a copy. */
internal fun readLocalText(context: Context, uri: Uri, maximumBytes: Int): String {
    val bytes = context.contentResolver.openInputStream(uri)?.use { source ->
        val output = ByteArrayOutputStream()
        val buffer = ByteArray(4_096)
        while (true) {
            val count = source.read(buffer)
            if (count < 0) break
            require(output.size() + count <= maximumBytes) { "Text document is too large." }
            output.write(buffer, 0, count)
        }
        output.toByteArray()
    } ?: error("Text document unavailable.")
    val utf16 = bytes.size >= 2 && ((bytes[0] == 0xff.toByte() && bytes[1] == 0xfe.toByte()) ||
        (bytes[0] == 0xfe.toByte() && bytes[1] == 0xff.toByte()))
    val charset = if (utf16) Charsets.UTF_16 else Charsets.UTF_8
    return charset.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
        .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString().trimStart('\uFEFF')
}
