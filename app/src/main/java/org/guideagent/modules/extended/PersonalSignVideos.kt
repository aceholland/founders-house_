package org.guideagent.modules.extended

import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.net.Uri
import org.guideagent.modules.sign.ReferenceSign
import org.guideagent.modules.sign.ReferenceSignLibrary
import org.guideagent.modules.sign.signLabelKey
import org.guideagent.modules.sign.validSignLabel
import org.guideagent.ui.ToolActivity
import org.json.JSONObject

internal class PersonalSignVideos(private val context: Context) {
    private val preferences = context.getSharedPreferences("personal_sign_videos", Context.MODE_PRIVATE)
    private val readFlag = Intent.FLAG_GRANT_READ_URI_PERMISSION
    fun all(): List<ReferenceSign> = preferences.all.values.mapNotNull { entry ->
        runCatching {
            val row = JSONObject(entry as String)
            ReferenceSign(row.getString("label"), "", 0, row.getString("uri"))
        }.getOrNull()
    }.sortedBy { signLabelKey(it.label) }

    fun add(label: String, uri: Uri) = synchronized(lock) {
        require(validSignLabel(label) && uri.scheme == "content") { "Choose a local video and a short phrase label." }
        val key = signLabelKey(label)
        val before = all()
        require(before.size < 100 || preferences.contains(key)) { "The 100-phrase library is full." }
        val previous = before.firstOrNull { signLabelKey(it.label) == key }?.documentUri
        context.contentResolver.takePersistableUriPermission(uri, readFlag)
        val ok = preferences.edit().putString(key, JSONObject().put("label", label.trim()).put("uri", uri.toString()).toString()).commit()
        if (!ok) {
            releaseIfUnused(uri.toString())
            error("Could not save the local phrase link.")
        }
        if (previous != null && previous != uri.toString()) releaseIfUnused(previous)
    }

    fun remove(label: String) = synchronized(lock) {
        val key = signLabelKey(label)
        val entry = all().firstOrNull { signLabelKey(it.label) == key } ?: return@synchronized
        check(preferences.edit().remove(key).commit())
        entry.documentUri?.let(::releaseIfUnused)
    }

    private fun releaseIfUnused(uri: String) {
        if (all().none { it.documentUri == uri })
            runCatching { context.contentResolver.releasePersistableUriPermission(Uri.parse(uri), readFlag) }
    }
    companion object { private val lock = Any() }
}

internal fun playbackReferences(context: Context) = ReferenceSignLibrary.captionIndex(ReferenceSignLibrary.load(context)) +
    PersonalSignVideos(context).all().associateBy { signLabelKey(it.label) }

internal fun LocalMediaView.loadSign(sign: ReferenceSign, autoplay: Boolean = true, onPrepared: (Int) -> Unit = {},
                                     onEnd: () -> Unit = {}, onError: () -> Unit = {}) {
    val uri = sign.documentUri
    if (uri == null) loadAsset(sign.assetPath, autoplay, onPrepared, onEnd, onError)
    else loadDocument(Uri.parse(uri), autoplay, onPrepared, onEnd, onError)
}

internal fun personalSignVideoPanel(host: ToolActivity, changed: () -> Unit) = host.ui.card().apply {
    val ui = host.ui
    val store = PersonalSignVideos(host)
    val label = textField(host, "Exact caption or phrase for the video")
    val available = ui.label("", 17, ui.primary)
    fun refresh() {
        val clips = store.all()
        available.text = if (clips.isEmpty()) "No linked phrase videos." else
            "${clips.size} of 100 linked phrases. " + clips.joinToString(", ") { it.label }
    }
    addView(ui.label("Personal phrase videos", 22, ui.primary, true))
    addView(ui.label("Link a local signer video to an exact caption for playback in stories and media. The video stays in its original location. You can unlink it here.", 16, ui.secondary))
    addView(label)
    addView(ui.button("Choose phrase video", false) {
        val name = label.text.toString().trim()
        if (!validSignLabel(name)) { host.status("Enter a short phrase label first."); return@button }
        host.pickDocument("video/*") { uri ->
            val replace = store.all().any { signLabelKey(it.label) == signLabelKey(name) }
            AlertDialog.Builder(host).setTitle(if (replace) "Replace phrase video?" else "Link phrase video?")
                .setMessage("Confirm you can use this video and have checked its meaning with a fluent signer. Caption: $name")
                .setNegativeButton("Cancel", null).setPositiveButton("Confirm and link") { _, _ ->
                    runCatching { store.add(name, uri) }.onSuccess {
                        refresh(); changed(); host.status("Phrase video linked.")
                    }.onFailure { host.status(it.message?.take(140) ?: "This provider cannot keep a local read permission.") }
                }.show()
        }
    })
    addView(ui.button("Unlink this phrase", false) {
        val name = label.text.toString()
        if (store.all().none { signLabelKey(it.label) == signLabelKey(name) }) {
            host.status("Enter the label of a linked phrase."); return@button
        }
        runCatching { store.remove(name) }.onSuccess { refresh(); changed(); host.status("Phrase link removed.") }
            .onFailure { host.status("Could not remove that phrase link.") }
    })
    refresh()
    addView(available)
}
