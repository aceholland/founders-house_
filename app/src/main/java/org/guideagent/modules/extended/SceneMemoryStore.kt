package org.guideagent.modules.extended

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.guideagent.modules.guide.Direction
import org.guideagent.modules.guide.SceneObservation
import org.guideagent.modules.guide.SceneSnapshot
import org.guideagent.modules.guide.SceneSource

internal data class SavedSighting(
    val id: Long,
    val capturedAt: Long,
    val place: String,
    val summary: String,
    val note: String,
    val snapshot: SceneSnapshot? = null
) {
    fun description(): String = sightingDescription(summary, note)
}

internal fun sightingDescription(summary: String, note: String): String =
    if (note.isBlank()) summary else "$summary\nYour note. $note"

/** Confirmed text observations and their optional local search vectors share the same deletion lifetime. */
internal class SceneMemoryStore(context: Context, storageName: String = "scene_memory") :
    SQLiteOpenHelper(context.applicationContext, "$storageName.db", null, 3) {
    private val preferences = context.applicationContext.getSharedPreferences(storageName, Context.MODE_PRIVATE)

    val enabled: Boolean get() = preferences.getBoolean("enabled", false)

    fun setEnabled(value: Boolean): Boolean = preferences.edit().putBoolean("enabled", value).commit()

    override fun onConfigure(db: SQLiteDatabase) {
        db.setForeignKeyConstraintsEnabled(true)
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("""
            CREATE TABLE sightings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                captured_at INTEGER NOT NULL,
                place TEXT NOT NULL,
                summary TEXT NOT NULL,
                note TEXT NOT NULL,
                source TEXT,
                embedding_model TEXT,
                summary_embedding BLOB
            )
        """.trimIndent())
        createObservations(db)
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        check(oldVersion in 1..2 && newVersion == 3) { "Unsupported scene memory schema version" }
        if (oldVersion == 1) recoverLegacyObservations(db)
        db.execSQL("ALTER TABLE sightings ADD COLUMN embedding_model TEXT")
        db.execSQL("ALTER TABLE sightings ADD COLUMN summary_embedding BLOB")
    }

    private fun recoverLegacyObservations(db: SQLiteDatabase) {
        db.execSQL("ALTER TABLE sightings ADD COLUMN source TEXT")
        createObservations(db)
        val recovered = db.query("sightings", arrayOf("id", "captured_at", "summary"), null,
            null, null, null, null).use { cursor ->
            buildList {
                while (cursor.moveToNext()) {
                    parseLegacyScene(cursor.getString(2), cursor.getLong(1))?.let {
                        add(cursor.getLong(0) to it)
                    }
                }
            }
        }
        for ((id, snapshot) in recovered) {
            db.update("sightings", ContentValues().apply { put("source", snapshot.source.name) },
                "id = ?", arrayOf(id.toString()))
            insertObservations(db, id, snapshot)
        }
    }

    private fun createObservations(db: SQLiteDatabase) {
        db.execSQL("""
            CREATE TABLE sighting_objects (
                sighting_id INTEGER NOT NULL REFERENCES sightings(id) ON DELETE CASCADE,
                position INTEGER NOT NULL,
                label TEXT NOT NULL,
                direction TEXT NOT NULL,
                metres REAL,
                PRIMARY KEY(sighting_id, position)
            )
        """.trimIndent())
    }

    fun save(place: String, snapshot: SceneSnapshot, note: String): Long? {
        val label = place.trim()
        val userNote = note.trim()
        if (!enabled || label.isEmpty() || label.length > 80 || userNote.length > 160) return null
        val values = ContentValues().apply {
            put("captured_at", snapshot.capturedAtMillis)
            put("place", label)
            put("summary", snapshot.memorySummary())
            put("note", userNote)
            put("source", snapshot.source.name)
        }
        val db = writableDatabase
        db.beginTransaction()
        try {
            val id = db.insertOrThrow("sightings", null, values)
            insertObservations(db, id, snapshot)
            db.setTransactionSuccessful()
            return id
        } finally {
            db.endTransaction()
        }
    }

    fun vector(id: Long): FloatArray? = readableDatabase.query("sightings", arrayOf("summary_embedding"),
        "id = ? AND embedding_model = ?", arrayOf(id.toString(), SceneVectors.MODEL), null, null, null).use { row ->
        if (!row.moveToFirst() || row.isNull(0)) null else SceneVectors.decode(row.getBlob(0))
    }

    fun storeVector(id: Long, vector: FloatArray) {
        if (!enabled) return
        val data = SceneVectors.encode(vector) ?: return
        writableDatabase.update("sightings", ContentValues().apply {
            put("embedding_model", SceneVectors.MODEL)
            put("summary_embedding", data)
        }, "id = ?", arrayOf(id.toString()))
    }

    fun find(query: String = ""): List<SavedSighting> {
        val term = query.trim()
        val selection = if (term.isEmpty()) null else
            "instr(lower(place), lower(?)) > 0 OR instr(lower(summary), lower(?)) > 0 OR instr(lower(note), lower(?)) > 0"
        val args = if (term.isEmpty()) null else arrayOf(term, term, term)
        return selectSightings(selection, args, RESULT_LIMIT)
    }

    fun latestAtPlace(place: String): SavedSighting? =
        selectSightings("lower(place) = lower(?)", arrayOf(place.trim()), 1).firstOrNull()

    fun semanticCandidates(): List<SavedSighting> = selectSightings(null, null, SEMANTIC_LIMIT)

    private fun selectSightings(selection: String?, args: Array<String>?, limit: Int): List<SavedSighting> {
        val db = readableDatabase
        return db.query("sightings", arrayOf("id", "captured_at", "place", "summary", "note", "source"),
            selection, args, null, null, "captured_at DESC, id DESC", limit.toString()).use { cursor ->
            buildList {
                while (cursor.moveToNext()) {
                    val id = cursor.getLong(0)
                    val capturedAt = cursor.getLong(1)
                    val source = SceneSource.entries.firstOrNull { it.name == cursor.getString(5) }
                    val snapshot = source?.let { kind ->
                        readObservations(db, id)?.let { SceneSnapshot(capturedAt, kind, it) }
                    }
                    add(SavedSighting(id, capturedAt, cursor.getString(2), cursor.getString(3),
                        cursor.getString(4), snapshot))
                }
            }
        }
    }

    private fun insertObservations(db: SQLiteDatabase, id: Long, snapshot: SceneSnapshot) {
        for ((position, seen) in snapshot.objects.withIndex()) {
            db.insertOrThrow("sighting_objects", null, ContentValues().apply {
                put("sighting_id", id)
                put("position", position)
                put("label", seen.label)
                put("direction", seen.direction.name)
                val metres = snapshot.metricDistance(seen)
                if (metres == null) putNull("metres") else put("metres", metres)
            })
        }
    }

    private fun readObservations(db: SQLiteDatabase, id: Long): List<SceneObservation>? =
        db.query("sighting_objects", arrayOf("label", "direction", "metres"), "sighting_id = ?",
            arrayOf(id.toString()), null, null, "position ASC").use { cursor ->
            buildList {
                while (cursor.moveToNext()) {
                    val direction = Direction.entries.firstOrNull { it.name == cursor.getString(1) }
                        ?: return null
                    val metres = if (cursor.isNull(2)) null else cursor.getFloat(2)
                    add(SceneObservation(cursor.getString(0), direction, metres))
                }
            }
        }

    fun delete(id: Long): Boolean =
        writableDatabase.delete("sightings", "id = ?", arrayOf(id.toString())) > 0

    fun deleteAll() { writableDatabase.delete("sightings", null, null) }

    companion object {
        const val RESULT_LIMIT = 30
        const val SEMANTIC_LIMIT = 80
    }
}
