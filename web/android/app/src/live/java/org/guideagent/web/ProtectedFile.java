package org.guideagent.web;

import android.content.Context;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileOutputStream;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Two private files with independent Keystore aliases and no export path. */
final class ProtectedFile {
    private final AtomicFile file;
    private final String alias;
    ProtectedFile(Context context, String alias) {
        this.alias = alias;
        this.file = new AtomicFile(new File(context.getNoBackupFilesDir(), alias + ".bin"));
    }

    private static final String PROVIDER = "AndroidKeyStore";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;

    boolean exists() throws Exception {
        // Fail closed on partial storage loss. A missing key or file alone
        // must never be interpreted as an untouched installation.
        boolean data = file.getBaseFile().exists();
        boolean hasKey = store().containsAlias(alias);
        if (data != hasKey) throw new IllegalStateException();
        return data;
    }

    private static KeyStore store() throws Exception {
        KeyStore store = KeyStore.getInstance(PROVIDER);
        store.load(null);
        return store;
    }

    private SecretKey key(boolean create) throws Exception {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) throw new IllegalStateException();
        KeyStore store = store();
        if (store.containsAlias(alias)) return (SecretKey) store.getKey(alias, null);
        if (!create) throw new IllegalStateException();
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER);
        generator.init(new KeyGenParameterSpec.Builder(alias,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
        return generator.generateKey();
    }

    byte[] read() throws Exception {
        if (file.getBaseFile().length() > 512 * 1024) throw new IllegalStateException();
        byte[] data = file.readFully();
        if (data.length < IV_BYTES + 16) throw new IllegalStateException();
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, data, 0, IV_BYTES));
        return cipher.doFinal(data, IV_BYTES, data.length - IV_BYTES);
    }

    void erase() throws Exception {
        KeyStore store = store();
        if (store.containsAlias(alias)) store.deleteEntry(alias);
        file.delete();
        if (file.getBaseFile().exists() || store.containsAlias(alias)) throw new IllegalStateException();
    }

    void write(byte[] plain) throws Exception {
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        byte[] iv = cipher.getIV();
        if (iv == null || iv.length != IV_BYTES) throw new IllegalStateException();
        byte[] encrypted = cipher.doFinal(plain);
        FileOutputStream out = file.startWrite();
        try {
            out.write(iv);
            out.write(encrypted);
            file.finishWrite(out);
        } catch (Exception e) {
            file.failWrite(out);
            throw e;
        }
    }
}
