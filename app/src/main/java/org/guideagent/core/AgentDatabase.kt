package org.guideagent.core

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteException
import android.database.sqlite.SQLiteOpenHelper

/** The private on-device database shared by the profile and assistant request history. */
internal class AgentDatabase(context: Context) :
    SQLiteOpenHelper(context.applicationContext, "guide_agent.db", null, 4) {

    init {
        setWriteAheadLoggingEnabled(true)
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("""
            CREATE TABLE profile (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                language TEXT NOT NULL,
                speech INTEGER NOT NULL,
                vibration INTEGER NOT NULL,
                large_text INTEGER NOT NULL,
                sensitivity REAL NOT NULL,
                gesture_size REAL NOT NULL,
                hold_ms INTEGER NOT NULL,
                smile TEXT NOT NULL,
                head_turn TEXT NOT NULL,
                assistance_needs TEXT NOT NULL,
                assistant_input TEXT NOT NULL,
                history_enabled INTEGER NOT NULL,
                introduction_accepted INTEGER NOT NULL DEFAULT 0,
                personalization_completed INTEGER NOT NULL DEFAULT 0,
                profile_saved INTEGER NOT NULL DEFAULT 0
            )
        """.trimIndent())
        db.execSQL("""
            CREATE TABLE assistant_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                request_id TEXT,
                role TEXT NOT NULL CHECK (role IN ('USER', 'ASSISTANT')),
                source TEXT,
                body TEXT NOT NULL,
                created_at INTEGER NOT NULL
            )
        """.trimIndent())
        createTrustedContact(db)
        addGuidePreferences(db)
        addDwellPreferences(db)
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion !in 1..3 || newVersion != 4)
            throw SQLiteException("Missing Guide Agent migration from $oldVersion to $newVersion")
        if (oldVersion == 1) createTrustedContact(db)
        if (oldVersion < 3) addGuidePreferences(db)
        addDwellPreferences(db)
    }

    private fun addDwellPreferences(db: SQLiteDatabase) {
        db.execSQL("ALTER TABLE profile ADD COLUMN dwell_click INTEGER NOT NULL DEFAULT 0")
        db.execSQL("ALTER TABLE profile ADD COLUMN dwell_ms INTEGER NOT NULL DEFAULT 1200")
    }

    private fun addGuidePreferences(db: SQLiteDatabase) {
        db.execSQL("ALTER TABLE profile ADD COLUMN guide_aid TEXT NOT NULL DEFAULT 'ON_FOOT'")
        db.execSQL("ALTER TABLE profile ADD COLUMN guide_width_cm INTEGER NOT NULL DEFAULT 70")
        db.execSQL("ALTER TABLE profile ADD COLUMN guide_mount_cm INTEGER NOT NULL DEFAULT 100")
        db.execSQL("ALTER TABLE profile ADD COLUMN spatial_tones INTEGER NOT NULL DEFAULT 0")
        db.execSQL("ALTER TABLE profile ADD COLUMN braille_alerts INTEGER NOT NULL DEFAULT 0")
    }

    private fun createTrustedContact(db: SQLiteDatabase) {
        db.execSQL("""
            CREATE TABLE trusted_contact (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                name TEXT NOT NULL,
                phone TEXT NOT NULL
            )
        """.trimIndent())
    }
}
