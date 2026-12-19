package org.guideagent.modules.extended

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.nio.ByteBuffer
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** App-private encrypted speaker centroid. The protected enrollment screen controls writes and erasure. */
internal class VoiceTemplateStore(context: Context) {
    private val file = AtomicFile(File(context.noBackupFilesDir, "owner_voice_template.gcm"))

    fun hasTemplate(): Boolean = keyStore().containsAlias(KEY_ALIAS) &&
        runCatching { file.openRead().use { true } }.getOrDefault(false)

    fun save(template: FloatArray) {
        val vector = VoiceSpeakerMatcher.unitVector(template) ?: error("Invalid speaker template")
        val plain = ByteBuffer.allocate(PLAIN_BYTES).apply {
            vector.forEach { putFloat(it) }
        }.array()
        try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, existingKey() ?: createKey())
            cipher.updateAAD(AAD)
            val iv = cipher.iv
            check(iv.size == IV_BYTES)
            val encrypted = cipher.doFinal(plain)
            check(encrypted.size == PLAIN_BYTES + 16)
            val payload = ByteBuffer.allocate(FILE_BYTES)
                .putInt(VERSION).put(iv).put(encrypted).array()
            val output = file.startWrite()
            try {
                output.write(payload)
                file.finishWrite(output)
            } catch (failure: Exception) {
                file.failWrite(output)
                throw failure
            }
        } finally {
            plain.fill(0)
            vector.fill(0f)
        }
    }

    fun load(): FloatArray? {
        if (!hasTemplate()) return null
        val key = existingKey() ?: return null
        val payload = file.openRead().use { input ->
            val bytes = ByteArray(FILE_BYTES)
            var offset = 0
            while (offset < bytes.size) {
                val count = input.read(bytes, offset, bytes.size - offset)
                check(count > 0) { "Incomplete voice template" }
                offset += count
            }
            check(input.read() == -1) { "Invalid voice template size" }
            bytes
        }
        val buffer = ByteBuffer.wrap(payload)
        check(buffer.int == VERSION) { "Unsupported voice template" }
        val iv = ByteArray(IV_BYTES).also { buffer.get(it) }
        val encrypted = ByteArray(buffer.remaining()).also { buffer.get(it) }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
        cipher.updateAAD(AAD)
        val plain = cipher.doFinal(encrypted)
        try {
            check(plain.size == PLAIN_BYTES)
            val floats = ByteBuffer.wrap(plain)
            val vector = FloatArray(VoiceSpeakerMatcher.DIMENSIONS) { floats.float }
            return try { VoiceSpeakerMatcher.unitVector(vector) ?: error("Invalid voice template") }
            finally { vector.fill(0f) }
        } finally {
            plain.fill(0)
        }
    }

    fun erase() {
        val store = keyStore()
        if (store.containsAlias(KEY_ALIAS)) store.deleteEntry(KEY_ALIAS)
        file.delete()
        check(!store.containsAlias(KEY_ALIAS) && !file.baseFile.exists()) { "Voice template erasure failed" }
    }

    private fun existingKey(): SecretKey? = keyStore().getKey(KEY_ALIAS, null) as? SecretKey

    private fun createKey(): SecretKey {
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .build())
        return generator.generateKey()
    }

    private fun keyStore(): KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    companion object {
        private const val KEY_ALIAS = "guide_agent_owner_voice_v1"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val VERSION = 1
        private const val IV_BYTES = 12
        private const val PLAIN_BYTES = VoiceSpeakerMatcher.DIMENSIONS * 4
        private const val FILE_BYTES = 4 + IV_BYTES + PLAIN_BYTES + 16
        private val AAD = "org.guideagent.owner_voice.v1.vosk-spk-0.4".toByteArray(Charsets.UTF_8)
    }
}
