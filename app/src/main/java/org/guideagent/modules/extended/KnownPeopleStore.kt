package org.guideagent.modules.extended

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.io.FileNotFoundException
import java.nio.ByteBuffer
import java.security.KeyStore
import java.util.Locale
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Separate encrypted, app-private name and centroid records for explicitly enrolled people. */
internal class KnownPeopleStore(context: Context) {
    private val preferences = context.getSharedPreferences("known_people_consent", Context.MODE_PRIVATE)
    private val file = AtomicFile(File(context.noBackupFilesDir, "known_people.gcm"))

    val enabled: Boolean get() = preferences.getBoolean("enabled", false)

    fun setEnabled(enabled: Boolean): Boolean = preferences.edit().putBoolean("enabled", enabled).commit()

    fun people(): List<KnownPersonInfo> = withTemplates { entries ->
        entries.map { KnownPersonInfo(it.name, it.enrolledAt) }
    }

    fun match(vector: FloatArray): KnownPersonInfo? =
        if (enabled) withTemplates { KnownPersonMatcher.possibleMatch(vector, it) } else null

    fun save(name: String, enrolledAt: Long, vector: FloatArray): Boolean {
        val label = name.trim()
        if (!enabled || !validName(label)) return false
        val template = KnownPersonMatcher.unitVector(vector) ?: return false
        try {
            return withTemplates { existing ->
                val retained = existing.filterNot { sameName(it.name, label) }
                if (retained.size >= KnownPersonMatcher.MAX_PEOPLE) return@withTemplates false
                write(retained + KnownPersonTemplate(label, enrolledAt, template))
                true
            }
        } finally {
            template.fill(0f)
        }
    }

    fun delete(name: String): Boolean = withTemplates { entries ->
        val retained = entries.filterNot { sameName(it.name, name) }
        if (retained.size == entries.size) return@withTemplates false
        if (retained.isEmpty()) eraseAll() else write(retained)
        true
    }

    fun eraseAll() {
        val keys = keyStore()
        if (keys.containsAlias(KEY_ALIAS)) keys.deleteEntry(KEY_ALIAS)
        file.delete()
        check(!keys.containsAlias(KEY_ALIAS) && !file.baseFile.exists()) { "Could not erase known people" }
    }

    private inline fun <T> withTemplates(action: (List<KnownPersonTemplate>) -> T): T {
        val entries = read()
        return try { action(entries) } finally { entries.forEach { it.erase() } }
    }

    private fun read(): List<KnownPersonTemplate> {
        val payload = try {
            file.openRead().use { input ->
                val length = input.channel.size()
                check(length in (4 + IV_BYTES + 16).toLong()..MAX_FILE_BYTES.toLong())
                val bytes = ByteArray(length.toInt())
                var offset = 0
                while (offset < bytes.size) {
                    val count = input.read(bytes, offset, bytes.size - offset)
                    check(count > 0) { "Incomplete known-person template file" }
                    offset += count
                }
                bytes
            }
        } catch (_: FileNotFoundException) {
            if (file.baseFile.exists()) error("Known-person templates are unavailable")
            return emptyList()
        }
        val key = existingKey() ?: error("Known-person encryption key unavailable")
        val buffer = ByteBuffer.wrap(payload)
        check(buffer.int == VERSION)
        val iv = ByteArray(IV_BYTES).also { buffer.get(it) }
        val encrypted = ByteArray(buffer.remaining()).also { buffer.get(it) }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
        cipher.updateAAD(AAD)
        val plain = cipher.doFinal(encrypted)
        try {
            return decode(plain)
        } finally {
            plain.fill(0)
        }
    }

    private fun decode(plain: ByteArray): List<KnownPersonTemplate> {
        val input = ByteBuffer.wrap(plain)
        val count = input.int
        check(count in 0..KnownPersonMatcher.MAX_PEOPLE)
        val entries = mutableListOf<KnownPersonTemplate>()
        try {
            repeat(count) {
                val size = input.int
                check(size in 1..240)
                val encodedName = ByteArray(size).also { input.get(it) }
                val name = try { String(encodedName, Charsets.UTF_8) } finally { encodedName.fill(0) }
                check(validName(name) && entries.none { sameName(it.name, name) })
                val enrolledAt = input.long
                val vector = FloatArray(KnownPersonMatcher.DIMENSIONS) { input.float }
                val normalized = try { KnownPersonMatcher.unitVector(vector) } finally { vector.fill(0f) }
                entries.add(KnownPersonTemplate(name, enrolledAt, normalized ?: error("Invalid face template")))
            }
            check(!input.hasRemaining())
            return entries
        } catch (failure: Exception) {
            entries.forEach { it.erase() }
            throw failure
        }
    }

    private fun write(entries: List<KnownPersonTemplate>) {
        val names = entries.map { it.name.toByteArray(Charsets.UTF_8) }
        val size = 4 + names.sumOf { 4 + it.size + 8 + KnownPersonMatcher.DIMENSIONS * 4 }
        val plain = ByteBuffer.allocate(size).apply {
            putInt(entries.size)
            for ((index, entry) in entries.withIndex()) {
                putInt(names[index].size)
                put(names[index])
                putLong(entry.enrolledAt)
                entry.vector.forEach { putFloat(it) }
            }
        }.array()
        names.forEach { it.fill(0) }
        try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, existingKey() ?: createKey())
            cipher.updateAAD(AAD)
            val iv = cipher.iv
            check(iv.size == IV_BYTES)
            val encrypted = cipher.doFinal(plain)
            val payload = ByteBuffer.allocate(4 + iv.size + encrypted.size)
                .putInt(VERSION).put(iv).put(encrypted).array()
            check(payload.size <= MAX_FILE_BYTES)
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
        }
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

    private fun sameName(first: String, second: String): Boolean =
        first.lowercase(Locale.ROOT) == second.lowercase(Locale.ROOT)

    private fun validName(name: String): Boolean =
        name.isNotBlank() && name.length <= 60 && name == name.trim() && name.none { it.isISOControl() }

    companion object {
        private const val KEY_ALIAS = "guide_agent_known_people_v1"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val VERSION = 1
        private const val IV_BYTES = 12
        private const val MAX_FILE_BYTES = 32 * 1024
        private val AAD = "org.guideagent.known_people.v1.intel0095".toByteArray(Charsets.UTF_8)
    }
}
