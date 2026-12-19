package org.guideagent.modules.sign

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream

/** Private local labels and normalized skeleton templates. No camera images are stored. */
internal class SignTemplateStore(context: Context) {
    private val helper = object : SQLiteOpenHelper(context.applicationContext, "guide_signs.db", null, 1) {
        override fun onCreate(db: SQLiteDatabase) {
            db.execSQL("""CREATE TABLE phrases (
                id INTEGER PRIMARY KEY,
                label TEXT NOT NULL,
                label_key TEXT NOT NULL UNIQUE,
                created_ms INTEGER NOT NULL,
                templates BLOB NOT NULL
            )""".trimIndent())
        }
        override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit
    }

    fun load(): List<LearnedSign>? = synchronized(lock) {
        try {
            read(helper.readableDatabase)
        } catch (_: RuntimeException) {
            null
        } finally {
            helper.close()
        }
    }

    /** Returns a failure message, or null after committing an explicit enrollment. */
    fun save(label: String, clips: List<SignClip>): String? = synchronized(lock) {
        val cleaned = label.trim()
        if (!validSignLabel(cleaned)) return@synchronized "Enter a phrase of up to $SIGN_MAX_LABEL characters."
        if (clips.size !in SIGN_MIN_EXAMPLES..SIGN_MAX_EXAMPLES || clips.any { !it.valid() } ||
            clips.indices.any { !compatibleSignExample(clips.take(it), clips[it]) }) {
            return@synchronized "Capture at least two consistent examples of the same sign."
        }
        try {
            val db = helper.writableDatabase
            val existing = read(db)
            if (existing.size >= SIGN_MAX_PHRASES) return@synchronized "Delete a learned phrase before adding another."
            if (existing.any { signLabelKey(it.label) == signLabelKey(cleaned) }) {
                return@synchronized "That phrase is already taught. Delete it first if you want to retrain it."
            }
            val entry = LearnedSign(-1, cleaned, clips)
            val proposed = existing + entry
            if (entry.examples.any { matchLearnedSign(it, proposed)?.sign?.id != entry.id } ||
                existing.any { other -> other.examples.any {
                    matchLearnedSign(it, listOf(other, entry))?.sign?.id != other.id
                } }) {
                return@synchronized "Those examples are too similar to another learned phrase. Try a more distinct sign."
            }
            val values = ContentValues().apply {
                put("label", cleaned)
                put("label_key", signLabelKey(cleaned))
                put("created_ms", System.currentTimeMillis())
                put("templates", encodeSignTemplates(clips))
            }
            db.insertOrThrow("phrases", null, values)
            null
        } catch (_: Exception) {
            "The sign templates could not be saved. Try again."
        } finally {
            helper.close()
        }
    }

    fun delete(id: Long): Boolean = synchronized(lock) {
        try {
            helper.writableDatabase.delete("phrases", "id = ?", arrayOf(id.toString()))
            true
        } catch (_: RuntimeException) {
            false
        } finally {
            helper.close()
        }
    }

    private fun read(db: SQLiteDatabase): List<LearnedSign> {
        val signs = mutableListOf<LearnedSign>()
        db.query("phrases", arrayOf("id", "label", "templates"), null, null,
            null, null, "created_ms DESC, id DESC").use { cursor ->
            while (cursor.moveToNext()) {
                require(signs.size < SIGN_MAX_PHRASES)
                val label = cursor.getString(1)
                require(validSignLabel(label))
                signs += LearnedSign(cursor.getLong(0), label,
                    requireNotNull(decodeSignTemplates(cursor.getBlob(2))))
            }
        }
        return signs
    }

    companion object { private val lock = Any() }
}

/** Versioned binary encoding for relative feature values only. */
internal fun encodeSignTemplates(clips: List<SignClip>): ByteArray {
    require(clips.size in SIGN_MIN_EXAMPLES..SIGN_MAX_EXAMPLES && clips.all { it.valid() })
    val bytes = ByteArrayOutputStream()
    DataOutputStream(bytes).use { output ->
        fun point(value: SignPoint) {
            output.writeFloat(value.x)
            output.writeFloat(value.y)
            output.writeFloat(value.z)
        }
        fun hand(value: SignHand?) {
            output.writeBoolean(value != null)
            if (value == null) return
            point(value.wrist)
            output.writeFloat(value.palmScale)
            value.shape.forEach(::point)
        }
        output.writeInt(1)
        output.writeInt(clips.size)
        clips.forEach { clip ->
            output.writeInt(clip.durationMs)
            clip.frames.forEach { frame ->
                hand(frame.left)
                hand(frame.right)
                frame.pose.forEach { pose ->
                    output.writeBoolean(pose != null)
                    if (pose != null) point(pose)
                }
            }
        }
    }
    return bytes.toByteArray()
}

internal fun decodeSignTemplates(bytes: ByteArray, minimumExamples: Int = SIGN_MIN_EXAMPLES): List<SignClip>? = runCatching {
    require(bytes.size in 12..200_000)
    require(minimumExamples in 1..SIGN_MIN_EXAMPLES)
    DataInputStream(ByteArrayInputStream(bytes)).use { input ->
        fun point() = SignPoint(input.readFloat(), input.readFloat(), input.readFloat())
        fun hand(): SignHand? {
            if (!input.readBoolean()) return null
            val wrist = point()
            val scale = input.readFloat()
            return SignHand(wrist, scale, List(SIGN_HAND_JOINTS) { point() })
        }
        require(input.readInt() == 1)
        val count = input.readInt()
        require(count in minimumExamples..SIGN_MAX_EXAMPLES)
        val clips = List(count) {
            val duration = input.readInt()
            val frames = List(SIGN_FRAME_COUNT) {
                SignFrame(hand(), hand(), List(SIGN_POSE_POINTS.size) {
                    if (input.readBoolean()) point() else null
                })
            }
            SignClip(frames, duration).also { require(it.valid()) }
        }
        require(input.available() == 0)
        clips
    }
}.getOrNull()
