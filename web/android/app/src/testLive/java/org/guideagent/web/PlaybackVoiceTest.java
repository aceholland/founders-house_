package org.guideagent.web;

import static org.junit.Assert.*;
import static org.guideagent.web.PlaybackVoice.State.*;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import org.junit.Test;

public final class PlaybackVoiceTest {
    private static short[] tone(int amplitude, int hz) {
        short[] frame = new short[PlaybackVoice.FRAME];
        for (int i = 0; i < frame.length; i++)
            frame[i] = (short)(amplitude * Math.sin(i * 2 * Math.PI * hz / PlaybackVoice.RATE));
        return frame;
    }

    @Test public void blockedPlaybackIsNotAQuietDialogueGap() {
        PlaybackVoice detector = new PlaybackVoice();
        short[] blocked = new short[PlaybackVoice.FRAME];
        for (int i = 0; i < 800; i++) assertEquals(WAITING, detector.accept(blocked));
        Arrays.fill(blocked, (short)1000);
        assertEquals(WAITING, detector.accept(blocked));
    }

    @Test public void firstSpeechFrameInterruptsAndBriefGapsHold() {
        PlaybackVoice detector = new PlaybackVoice();
        short[] voice = tone(1900, 450), silence = new short[PlaybackVoice.FRAME];
        assertEquals(VOICE, detector.accept(voice));
        for (int i = 0; i < 4; i++) assertEquals(VOICE, detector.accept(silence));
        for (int i = 0; i < 6; i++) detector.accept(silence);
        assertEquals(QUIET, detector.accept(silence));
        assertEquals(VOICE, detector.accept(voice));
    }

    @Test public void sustainedVoiceAndSoftBackground() {
        PlaybackVoice detector = new PlaybackVoice();
        short[] voice = tone(1200, 300), bed = tone(28, 800);
        for (int i = 0; i < 600; i++) assertEquals(VOICE, detector.accept(voice));
        for (int i = 0; i < 100; i++) detector.accept(bed);
        assertEquals(QUIET, detector.accept(bed));
        assertEquals(VOICE, detector.accept(voice));
    }

    @Test public void longSilenceLosesEvidenceUntilPlaybackResumes() {
        PlaybackVoice detector = new PlaybackVoice();
        short[] voice = tone(600, 1200), zero = new short[PlaybackVoice.FRAME];
        assertEquals(VOICE, detector.accept(voice));
        for (int i = 0; i < 400; i++) detector.accept(zero);
        assertEquals(WAITING, detector.accept(zero));
        assertEquals(VOICE, detector.accept(voice));
    }

    @Test public void wireDataIsSignedPcm16LittleEndian() {
        byte[] pcm = new byte[8];
        PlaybackVoice.encode(new short[]{Short.MIN_VALUE, -1, 0x2468, Short.MAX_VALUE}, pcm);
        assertArrayEquals(new byte[]{0, -128, -1, -1, 0x68, 0x24, -1, 0x7f}, pcm);
    }

    @Test public void englishAndHindiSpeechTriggerEvenAtReducedVolume() throws Exception {
        for (String lang : new String[]{"en", "hi"}) {
            byte[] audio = Files.readAllBytes(Paths.get("src/live/assets/voice/sample-" + lang + ".pcm"));
            PlaybackVoice detector = new PlaybackVoice();
            short[] block = new short[PlaybackVoice.FRAME];
            ByteBuffer source = ByteBuffer.wrap(audio).order(ByteOrder.LITTLE_ENDIAN);
            int spoken = 0;
            while (source.remaining() >= block.length * 2) {
                for (int i = 0; i < block.length; i++) block[i] = (short)(source.getShort() / 4);
                if (detector.accept(block) == VOICE) spoken++;
            }
            assertTrue(lang, spoken >= 10);
            Arrays.fill(block, (short)0);
            for (int i = 0; i < 12; i++) detector.accept(block);
            assertEquals(lang, QUIET, detector.accept(block));
        }
    }

    @Test public void offlineAndRemoteCaptionsAreMutuallyExclusive() {
        String relay = "wss://relay.example/v1/riri/transcribe";
        String code = "abcdefghijklmnopqrstuvwxyz0123456789_-";
        assertEquals(ReelAudio.Captions.OFF, ReelAudio.captions(false, "", ""));
        assertEquals(ReelAudio.Captions.OFFLINE, ReelAudio.captions(true, "", ""));
        assertEquals(ReelAudio.Captions.RELAY, ReelAudio.captions(false, relay, code));
        assertEquals(ReelAudio.Captions.INVALID, ReelAudio.captions(true, relay, code));
        assertEquals(ReelAudio.Captions.INVALID, ReelAudio.captions(false, relay, ""));
    }

    @Test public void onlyTlsRelayWithoutInlineCredentials() {
        String code = "abcdefghijklmnopqrstuvwxyz0123456789_-";
        String relay = "wss://relay.example/v1/riri/transcribe";
        assertTrue(DeepgramStream.valid(relay, code));
        assertTrue(DeepgramStream.valid("wss://relay.example:8443/v1/riri/transcribe", code));
        assertFalse(DeepgramStream.valid(relay, null));
        assertFalse(DeepgramStream.valid(relay, "1234"));
        assertFalse(DeepgramStream.valid(relay, code + "\n"));
        assertFalse(DeepgramStream.valid(relay.replace("wss:", "ws:"), code));
        assertFalse(DeepgramStream.valid(relay + "?code=private", code));
        assertFalse(DeepgramStream.valid(relay + "#private", code));
        assertFalse(DeepgramStream.valid(relay.replace("relay.", "user@relay."), code));
        assertFalse(DeepgramStream.valid(relay + "/../other", code));
        assertFalse(DeepgramStream.valid(null, code));
    }
}
