package org.guideagent.modules.extended

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.guideagent.modules.guide.SceneSnapshot

internal data class SavedSighting(
    val id: Long,
    val capturedAt: Long,
    val place: String,
    val summary: String,
    val note: String
) {
    fun description(): String = sightingDescription(summary, note)
}

internal fun sightingDescription(summary: String, note: String): String =
    if (note.isBlank()) summary else "$summary\nYour note. $note"

/** Private, separate text-only storage. Saving is disabled until the user opts in. */
internal class SceneMemoryStore(context: Context) :
    SQLiteOpenHelper(context.applicationContext, "scene_memory.db", null, 1) {
    private val preferences = context.applicationContext.getSharedPreferences("scene_memory", Context.MODE_PRIVATE)

    val enabled: Boolean get() = preferences.getBoolean("enabled", false)

    fun setEnabled(value: Boolean): Boolean = preferences.edit().putBoolean("enabled", value).commit()

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("""
            CREATE TABLE sightings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                captured_at INTEGER NOT NULL,
                place TEXT NOT NULL,
                summary TEXT NOT NULL,
                note TEXT NOT NULL
            )
        """.trimIndent())
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        error("Unsupported scene memory schema version")
    }

    fun save(place: String, snapshot: SceneSnapshot, note: String): Boolean {
        val label = place.trim()
        val userNote = note.trim()
        if (!enabled || label.isEmpty() || label.length > 80 || userNote.length > 160) return false
        val values = ContentValues().apply {
            put("captured_at", snapshot.capturedAtMillis)
            put("place", label)
            put("summary", snapshot.memorySummary())
            put("note", userNote)
        }
        return writableDatabase.insert("sightings", null, values) != -1L
    }

    fun find(query: String = ""): List<SavedSighting> {
        val term = query.trim()
        val selection = if (term.isEmpty()) null else
            "instr(lower(place), lower(?)) > 0 OR instr(lower(summary), lower(?)) > 0 OR instr(lower(note), lower(?)) > 0"
        val args = if (term.isEmpty()) null else arrayOf(term, term, term)
        return readableDatabase.query("sightings", arrayOf("id", "captured_at", "place", "summary", "note"),
            selection, args, null, null, "captured_at DESC, id DESC", RESULT_LIMIT.toString()).use { cursor ->
            buildList {
                while (cursor.moveToNext()) {
                    add(SavedSighting(cursor.getLong(0), cursor.getLong(1), cursor.getString(2),
                        cursor.getString(3), cursor.getString(4)))
                }
            }
        }
    }

    fun delete(id: Long): Boolean =
        writableDatabase.delete("sightings", "id = ?", arrayOf(id.toString())) > 0

    fun deleteAll() { writableDatabase.delete("sightings", null, null) }

    companion object { const val RESULT_LIMIT = 30 }
}
