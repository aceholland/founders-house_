package org.guideagent.web;

import static org.junit.Assert.*;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.InterruptedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public final class RiriReasonModelTest {
    @Rule public TemporaryFolder folder = new TemporaryFolder();
    private static final String ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    private void install(String body, AtomicBoolean stopped, AtomicLong progress) throws Exception {
        try (ByteArrayInputStream stream = new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8))) {
            RiriReasonModel.verifyAndInstall(stream, folder.getRoot(), 3, ABC, stopped::get, progress::set);
        }
    }

    @Test public void validatedFileIsCommittedWithoutLeavingAStagingFile() throws Exception {
        File root = folder.getRoot();
        AtomicLong count = new AtomicLong();
        install("abc", new AtomicBoolean(), count);
        assertEquals(3L, count.get());
        assertArrayEquals(new byte[]{97,98,99}, Files.readAllBytes(RiriReasonModel.path(root).toPath()));
        assertFalse(RiriReasonModel.stage(root).exists());
        assertFalse(RiriReasonModel.installed(root));
        assertTrue(RiriReasonModel.BYTES > Integer.MAX_VALUE);
    }

    @Test public void wrongDigestTruncationAndOversizedCopiesLeaveOriginalUntouched() throws Exception {
        File root = folder.getRoot();
        Files.write(RiriReasonModel.path(root).toPath(), new byte[]{1, 2});
        for (String bad : new String[]{"", "ab", "abc0", "abd"}) {
            assertThrows(RiriReasonModel.InvalidModel.class,
                    () -> install(bad, new AtomicBoolean(), new AtomicLong()));
            assertArrayEquals(new byte[]{1,2}, Files.readAllBytes(RiriReasonModel.path(root).toPath()));
            assertFalse(RiriReasonModel.stage(root).exists());
        }
    }

    @Test public void stopAtLastProgressPreventsPublishingModel() throws Exception {
        File root = folder.getRoot();
        AtomicBoolean cancel = new AtomicBoolean();
        ByteArrayInputStream stream = new ByteArrayInputStream(new byte[]{97, 98, 99});
        assertThrows(InterruptedIOException.class, () -> RiriReasonModel.verifyAndInstall(
                stream, root, 3, ABC, cancel::get, bytes -> cancel.set(true)));
        assertFalse(RiriReasonModel.stage(root).exists());
        assertFalse(RiriReasonModel.path(root).exists());
    }
}
