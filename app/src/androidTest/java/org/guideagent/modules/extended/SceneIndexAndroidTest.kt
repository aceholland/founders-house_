package org.guideagent.modules.extended

import android.content.Context
import android.graphics.Bitmap
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.guideagent.modules.guide.Direction
import org.guideagent.modules.guide.GuideObjectDetector
import org.guideagent.assistant.LocalTextModel
import org.guideagent.assistant.textVectorCosine
import org.guideagent.modules.guide.SceneObservation
import org.guideagent.modules.guide.SceneSnapshot
import org.guideagent.modules.guide.SceneSource
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class SceneIndexAndroidTest {
    @Test fun upgradingALegacyStorePreservesTheSightingAndItsOfflineIndexFollowsConsentAndDeletion() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val name = "scene_test_" + UUID.randomUUID()
        val semantic = SceneSemanticSearch(ctx, name)
        try {
            ctx.openOrCreateDatabase("$name.db", Context.MODE_PRIVATE, null).use { db ->
                db.execSQL("CREATE TABLE sightings (id INTEGER PRIMARY KEY AUTOINCREMENT, captured_at INTEGER NOT NULL, place TEXT NOT NULL, summary TEXT NOT NULL, note TEXT NOT NULL)")
                db.execSQL("INSERT INTO sightings VALUES (1, 1000, 'Desk', 'One chair', '')")
                db.version = 1
            }
            SceneMemoryStore(ctx, name).use { store ->
                assertEquals("Desk", store.find().single().place)
                val scene = SceneSnapshot(3000, SceneSource.CAMERA, listOf(SceneObservation("chair", Direction.AHEAD)))
                assertNull(store.save("Room", scene, ""))
                assertTrue(store.setEnabled(true))
                val id = requireNotNull(store.save("Room", scene, ""))
                semantic.indexSaved(id, scene.memorySummary())
                val until = SystemClock.elapsedRealtime() + 25_000
                while (store.vector(id) == null && SystemClock.elapsedRealtime() < until) SystemClock.sleep(100)
                val vector = requireNotNull(store.vector(id)) { "Saved description should have a trained-model embedding" }
                assertEquals(1.0, textVectorCosine(vector, vector), 0.00001)
                GuideObjectDetector(ctx).use { detector ->
                    val blank = Bitmap.createBitmap(192, 192, Bitmap.Config.ARGB_8888)
                    try { assertTrue(detector.detect(blank).size <= 12) } finally { blank.recycle() }
                    LocalTextModel.open(ctx).use { model ->
                        assertEquals(1.0, textVectorCosine(vector, model.encode(scene.memorySummary().take(240))), 0.00001)
                    }
                }
                assertTrue(store.delete(id))
                store.storeVector(id, vector)
                assertNull(store.vector(id))
                assertEquals("Desk", store.find().single().place)
            }
        } finally {
            semantic.close()
            ctx.deleteDatabase("$name.db")
            ctx.deleteSharedPreferences(name)
        }
    }
}
