package org.guideagent.assistant

import android.content.ContentValues
import org.guideagent.core.AgentDatabase

/** Stores assistant conversation text, without sensor buffers or raw inference data. */
internal class SqliteAssistantHistory(private val database: AgentDatabase) : AssistantMessageStore {
    override fun recent(): List<AssistantMessage> = database.readableDatabase.query(
        "assistant_messages", arrayOf("request_id", "role", "source", "body", "created_at"),
        null, null, null, null, "id DESC", RECENT_MESSAGE_LIMIT.toString()
    ).use { cursor ->
        buildList {
            while (cursor.moveToNext()) {
                add(AssistantMessage(
                    MessageRole.valueOf(cursor.getString(1)),
                    cursor.getString(3),
                    if (cursor.isNull(0)) null else cursor.getString(0),
                    if (cursor.isNull(2)) null else RequestSource.valueOf(cursor.getString(2)),
                    cursor.getLong(4)
                ))
            }
        }.asReversed()
    }

    override fun append(message: AssistantMessage) {
        val db = database.writableDatabase
        db.beginTransaction()
        try {
            val values = ContentValues().apply {
                put("request_id", message.requestId)
                put("role", message.role.name)
                put("source", message.source?.name)
                put("body", message.text)
                put("created_at", message.createdAt)
            }
            db.insertOrThrow("assistant_messages", null, values)
            db.execSQL("""
                DELETE FROM assistant_messages WHERE id NOT IN (
                    SELECT id FROM assistant_messages ORDER BY id DESC LIMIT $RECENT_MESSAGE_LIMIT
                )
            """.trimIndent())
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    override fun clear() {
        database.writableDatabase.delete("assistant_messages", null, null)
    }
}
