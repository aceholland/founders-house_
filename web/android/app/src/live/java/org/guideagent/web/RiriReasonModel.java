package org.guideagent.web;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.function.BooleanSupplier;
import java.util.function.LongConsumer;

/** The reasoning process only loads the privately copied, published CPU model. */
final class RiriReasonModel {
    private RiriReasonModel() {}
    static final String NAME = "gemma-4-E4B-it.litertlm";
    // litert-community/gemma-4-E4B-it-litert-lm, revision f254b5ba6e36f7d89cc7892e268e9877bc20f0a0
    static final long BYTES = 3659530240L;
    static final String SHA256 = "0b2a8980ce155fd97673d8e820b4d29d9c7d99b8fa6806f425d969b145bd52e0";
    static final int MAX_PROMPT = 2400;
    static final int MAX_REPLY = 1200;
    static File path(File root) { return new File(root, NAME); }
    static File stage(File root) { return new File(root, NAME + ".partial"); }
    static boolean installed(File root) {
        File file = path(root);
        return file.isFile() && file.length() == BYTES;
    }

    static final class InvalidModel extends IOException {}

    /** Caller owns the input. A short, oversized, interrupted or mismatched copy
     * never replaces the existing model. No file paths come from the picker. */
    static void verifyAndInstall(InputStream input, File root, long expectedLength,
                                 String expectedHash, BooleanSupplier cancelled, LongConsumer progress)
            throws IOException {
        final MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IOException(e);
        }
        byte[] buffer = new byte[256 * 1024];
        long total = 0;
        long last = 0;
        File staging = stage(root);
        try {
            try (FileOutputStream out = new FileOutputStream(staging)) {
                for (;;) {
                    if (cancelled.getAsBoolean()) throw new InterruptedIOException();
                    int n = input.read(buffer);
                    if (n < 0) break;
                    if (n == 0 || total + n > expectedLength) throw new InvalidModel();
                    digest.update(buffer, 0, n);
                    out.write(buffer, 0, n);
                    total += n;
                    if (total - last >= 32L * 1024 * 1024 || total == expectedLength) {
                        progress.accept(total);
                        last = total;
                    }
                }
                if (total != expectedLength || !hex(digest.digest()).equals(expectedHash)) throw new InvalidModel();
                out.getFD().sync();
            }
            if (cancelled.getAsBoolean()) throw new InterruptedIOException();
            Files.move(staging.toPath(), path(root).toPath(),
                    StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            staging.delete();
        }
    }

    private static String hex(byte[] digest) {
        StringBuilder text = new StringBuilder(digest.length * 2);
        for (byte b : digest) {
            text.append(Character.forDigit((b >>> 4) & 15, 16));
            text.append(Character.forDigit(b & 15, 16));
        }
        return text.toString();
    }
}
