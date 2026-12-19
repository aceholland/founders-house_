package org.guideagent.voice

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** A personal API key entered on this device, encrypted with a non-exportable Android Keystore key. */
internal class ElevenLabsCredentials(context: Context) {
    private val preferences = context.getSharedPreferences("elevenlabs_credentials", Context.MODE_PRIVATE)

    fun hasKey(): Boolean = readKey() != null

    @Synchronized
    fun readKey(): String? = runCatching {
        val encrypted = preferences.getString("key", null) ?: return null
        val iv = preferences.getString("iv", null) ?: return null
        val key = keyStore().getKey(ALIAS, null) as? SecretKey ?: return null
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
        String(cipher.doFinal(Base64.decode(encrypted, Base64.NO_WRAP)), Charsets.UTF_8)
    }.getOrNull()

    @Synchronized
    fun save(raw: String): Boolean {
        val value = raw.trim()
        if (value.isEmpty() || value.length > 512 || value.any { it.isWhitespace() }) return false
        return runCatching {
            val key = keyStore().getKey(ALIAS, null) as? SecretKey ?: createKey()
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, key)
            preferences.edit()
                .putString("key", Base64.encodeToString(cipher.doFinal(value.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP))
                .putString("iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
                .commit()
        }.getOrDefault(false)
    }

    @Synchronized
    fun clear(): Boolean = runCatching {
        // Remove ciphertext first. If that succeeds the key can no longer be read by the app.
        if (!preferences.edit().clear().commit()) return false
        keyStore().deleteEntry(ALIAS)
        true
    }.getOrDefault(false)

    private fun keyStore() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private fun createKey(): SecretKey {
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build())
        return generator.generateKey()
    }

    companion object {
        private const val ALIAS = "guide_agent_elevenlabs"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
    }
}
