package org.guideagent.core

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase

/** Persists one private user profile and migrates existing installations on the first database open. */
class ProfileStore internal constructor(
    private val database: AgentDatabase,
    context: Context
) {
    init {
        val db = database.writableDatabase
        val hasProfile = db.query("profile", arrayOf("id"), "id = 1", null, null, null, null)
            .use { it.moveToFirst() }
        if (!hasProfile) migrateLegacy(context, db)
    }

    fun load(): Profile = database.readableDatabase.query(
        "profile", null, "id = 1", null, null, null, null
    ).use { cursor ->
        check(cursor.moveToFirst()) { "Missing Guide Agent profile" }
        Profile(
            language = cursor.string("language"),
            speech = cursor.flag("speech"),
            vibration = cursor.flag("vibration"),
            largeText = cursor.flag("large_text"),
            sensitivity = cursor.getFloat(cursor.getColumnIndexOrThrow("sensitivity")).coerceIn(0f, 1f),
            gestureSize = cursor.getFloat(cursor.getColumnIndexOrThrow("gesture_size")).coerceIn(0.15f, 0.85f),
            holdMs = cursor.getInt(cursor.getColumnIndexOrThrow("hold_ms")).coerceIn(200, 1500),
            smile = action(cursor.string("smile"), GestureAction.CLICK),
            headTurn = action(cursor.string("head_turn"), GestureAction.BACK),
            assistanceNeeds = AssistanceNeed.entries.filter {
                it.name in cursor.string("assistance_needs").split(',')
            }.toSet(),
            assistantInput = input(cursor.string("assistant_input")),
            keepRequestHistory = cursor.flag("history_enabled"),
            guideAid = GuideAid.entries.firstOrNull { it.name == cursor.string("guide_aid") } ?: GuideAid.ON_FOOT,
            guideWidthCm = cursor.getInt(cursor.getColumnIndexOrThrow("guide_width_cm")).coerceIn(40, 160),
            guideMountCm = cursor.getInt(cursor.getColumnIndexOrThrow("guide_mount_cm")).coerceIn(45, 160),
            spatialTones = cursor.flag("spatial_tones"),
            brailleAlerts = cursor.flag("braille_alerts"),
            dwellClick = cursor.flag("dwell_click"),
            dwellMs = cursor.getInt(cursor.getColumnIndexOrThrow("dwell_ms")).coerceIn(600, 2500)
        )
    }

    fun save(profile: Profile) {
        val values = profileValues(profile).apply { put("profile_saved", 1) }
        check(database.writableDatabase.update("profile", values, "id = 1", null) == 1)
    }

    var introductionAccepted: Boolean
        get() = flag("introduction_accepted")
        set(value) = setFlag("introduction_accepted", value)

    var personalizationCompleted: Boolean
        get() = flag("personalization_completed")
        set(value) = setFlag("personalization_completed", value)

    val hasSavedProfile: Boolean
        get() = flag("profile_saved")

    private fun flag(column: String): Boolean = database.readableDatabase.query(
        "profile", arrayOf(column), "id = 1", null, null, null, null
    ).use { cursor -> cursor.moveToFirst() && cursor.getInt(0) != 0 }

    private fun setFlag(column: String, value: Boolean) {
        val values = ContentValues().apply { put(column, value) }
        check(database.writableDatabase.update("profile", values, "id = 1", null) == 1)
    }

    private fun migrateLegacy(context: Context, db: SQLiteDatabase) {
        val preferences = context.getSharedPreferences("guide_profile", Context.MODE_PRIVATE)
        val profile = Profile(
            language = preferences.getString("language", "en-IN") ?: "en-IN",
            speech = preferences.getBoolean("speech", true),
            vibration = preferences.getBoolean("vibration", true),
            largeText = preferences.getBoolean("largeText", true),
            sensitivity = preferences.getFloat("sensitivity", 0.5f).coerceIn(0f, 1f),
            gestureSize = preferences.getFloat("gestureSize", 0.45f).coerceIn(0.15f, 0.85f),
            holdMs = preferences.getInt("holdMs", 500).coerceIn(200, 1500),
            smile = action(preferences.getString("smile", null), GestureAction.CLICK),
            headTurn = action(preferences.getString("headTurn", null), GestureAction.BACK),
            assistanceNeeds = AssistanceNeed.entries.filter {
                it.name in preferences.getStringSet("assistanceNeeds", emptySet()).orEmpty()
            }.toSet(),
            assistantInput = input(preferences.getString("assistantInput", null))
        )
        val values = profileValues(profile).apply {
            put("id", 1)
            put("introduction_accepted", preferences.getBoolean("introductionAccepted", false))
            put("personalization_completed", preferences.getBoolean("personalizationCompleted", false))
            put("profile_saved", preferences.contains("speech") || preferences.contains("sensitivity"))
        }
        db.insertOrThrow("profile", null, values)
    }

    private fun profileValues(profile: Profile) = ContentValues().apply {
        put("language", profile.language)
        put("speech", profile.speech)
        put("vibration", profile.vibration)
        put("large_text", profile.largeText)
        put("sensitivity", profile.sensitivity)
        put("gesture_size", profile.gestureSize)
        put("hold_ms", profile.holdMs)
        put("smile", profile.smile.name)
        put("head_turn", profile.headTurn.name)
        put("assistance_needs", profile.assistanceNeeds.joinToString(",") { it.name })
        put("assistant_input", profile.assistantInput.name)
        put("history_enabled", profile.keepRequestHistory)
        put("guide_aid", profile.guideAid.name)
        put("guide_width_cm", profile.guideWidthCm)
        put("guide_mount_cm", profile.guideMountCm)
        put("spatial_tones", profile.spatialTones)
        put("braille_alerts", profile.brailleAlerts)
        put("dwell_click", profile.dwellClick)
        put("dwell_ms", profile.dwellMs)
    }

    private fun Cursor.string(column: String) = getString(getColumnIndexOrThrow(column))
    private fun Cursor.flag(column: String) = getInt(getColumnIndexOrThrow(column)) != 0
    private fun action(name: String?, default: GestureAction) =
        GestureAction.entries.firstOrNull { it.name == name } ?: default
    private fun input(name: String?) =
        AssistantInput.entries.firstOrNull { it.name == name } ?: AssistantInput.TEXT_FIRST
}
