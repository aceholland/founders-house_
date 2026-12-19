package org.guideagent.core

import android.content.ContentValues
import android.database.sqlite.SQLiteDatabase

internal class TrustedContactStore(private val database: AgentDatabase) {
    fun load(): TrustedContact? = database.readableDatabase.rawQuery(
        "SELECT name, phone FROM trusted_contact WHERE id = 1", null
    ).use { cursor ->
        if (cursor.moveToFirst()) TrustedContact.parse(cursor.getString(0), cursor.getString(1)) else null
    }

    fun save(contact: TrustedContact) {
        val values = ContentValues().apply {
            put("id", 1)
            put("name", contact.name)
            put("phone", contact.phone)
        }
        check(database.writableDatabase.insertWithOnConflict(
            "trusted_contact", null, values, SQLiteDatabase.CONFLICT_REPLACE
        ) != -1L)
    }

    fun clear() {
        database.writableDatabase.delete("trusted_contact", "id = 1", null)
    }
}
