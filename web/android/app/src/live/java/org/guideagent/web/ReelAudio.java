package org.guideagent.web;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.projection.MediaProjection;
import android.os.Build;
import android.os.Process;
import android.os.SystemClock;
import java.util.Arrays;

/** Owns only an audio tap on the existing projection. Never opens a microphone. */
final class ReelAudio implements AutoCloseable {
    interface Listener {
        void voice(boolean speaking);
        void transcript(String text, boolean isFinal);
        void status(String message);
    }

    private final MediaProjection projection;
    private final int playerUid;
    private final String endpoint;
    private String code;
    private final Listener listener;
    private volatile boolean closed;
    private Thread reader;
    private DeepgramStream relay;
    private PlaybackVoiceCaptions offline;
    private final Context app;
    private final boolean offlineCaptions;
    private final boolean hindi;

    ReelAudio(MediaProjection projection, String endpoint, String code, Listener listener, int playerUid) {
        this(projection, endpoint, code, listener, playerUid, null, false, false);
    }

    ReelAudio(MediaProjection projection, String endpoint, String code, Listener listener, int playerUid,
              Context app, boolean offlineCaptions, boolean hindi) {
        this.projection = projection;
        this.endpoint = endpoint;
        this.code = code;
        this.playerUid = playerUid;
        this.listener = listener;
        this.app = app;
        this.offlineCaptions = offlineCaptions;
        this.hindi = hindi;
    }

    synchronized void start() {
        if (closed || reader != null) return;
        if (Build.VERSION.SDK_INT < 29 || projection == null || playerUid < 0 || playerUid == Process.myUid()) {
            listener.status("Playback capture requires Android 10 and an eligible player.");
            close();
            return;
        }
        reader = new Thread(this::readPlayback, "Riri playback audio");
        reader.start();
    }

    @android.annotation.TargetApi(29)
    private void readPlayback() {
        final int rate = PlaybackVoice.RATE;
        short[] samples = new short[PlaybackVoice.FRAME];
        byte[] pcm = new byte[PlaybackVoice.FRAME * 2];
        AudioRecord audio = null;
        try {
            if (closed) return;
            AudioPlaybackCaptureConfiguration capture =
                    new AudioPlaybackCaptureConfiguration.Builder(projection)
                            .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                            .addMatchingUid(playerUid).build();
            int min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            if (min <= 0) throw new IllegalStateException();
            AudioFormat format = new AudioFormat.Builder().setSampleRate(rate)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setChannelMask(AudioFormat.CHANNEL_IN_MONO).build();
            audio = new AudioRecord.Builder().setAudioFormat(format)
                    .setBufferSizeInBytes(Math.max(rate / 2, min)).setAudioPlaybackCaptureConfig(capture).build();
            if (closed) return;
            audio.startRecording();
            if (audio.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) throw new IllegalStateException();
            PlaybackVoice detector = new PlaybackVoice();
            PlaybackVoice.State previous = null;
            int filled = 0;
            long lastData = SystemClock.elapsedRealtime(), lastReport = 0;
            boolean activated = false;
            if (!closed) listener.status("Waiting for media audio from the selected player.");
            while (!closed) {
                int n = audio.read(samples, filled, samples.length - filled, AudioRecord.READ_NON_BLOCKING);
                if (closed) return;
                long now = SystemClock.elapsedRealtime();
                if (n < 0 || now - lastData > 3000) throw new IllegalStateException();
                if (n == 0) { Thread.sleep(8); continue; }
                filled += n;
                if (filled < samples.length) continue;
                filled = 0;
                lastData = now;
                PlaybackVoice.State state = detector.accept(samples);
                if (state != PlaybackVoice.State.WAITING) {
                    if (state != previous || now - lastReport >= 95) {
                        listener.voice(state == PlaybackVoice.State.VOICE);
                        lastReport = now;
                    }
                    if (!activated) {
                        activated = true;
                        startCaptionsIfRequested();
                    } else if (previous == PlaybackVoice.State.WAITING) {
                        listener.status("Media audio resumed. Local dialogue detection is on.");
                    }
                } else if (state != previous && previous != null) {
                    listener.status("No recent audio. Playback may be paused or protected.");
                }
                previous = state;
                // Never send before a real eligible audio frame. Once connected,
                // include pauses so the speech recognizer can finalize words.
                forward(samples, pcm);
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (RuntimeException | LinkageError e) {
            if (!closed) listener.status("Player audio unavailable. Check playback permission.");
        } finally {
            close();
            if (audio != null) {
                try { audio.stop(); } catch (IllegalStateException ignored) {}
                audio.release();
            }
            Arrays.fill(samples, (short)0);
            Arrays.fill(pcm, (byte)0);
        }
    }

    enum Captions { OFF, OFFLINE, RELAY, INVALID }

    static Captions captions(boolean offline, String endpoint, String code) {
        if (endpoint == null || endpoint.isEmpty()) return offline ? Captions.OFFLINE : Captions.OFF;
        if (offline || !DeepgramStream.valid(endpoint, code)) return Captions.INVALID;
        return Captions.RELAY;
    }

    private synchronized void startCaptionsIfRequested() {
        if (closed) return;
        try {
            Captions mode = captions(offlineCaptions, endpoint, code);
            if (mode == Captions.OFFLINE && app != null) {
                listener.status("Loading offline captions. Local dialogue detection is on.");
                offline = new PlaybackVoiceCaptions(app, hindi, listener);
            } else if (mode == Captions.OFF) {
                listener.status("Local dialogue detection is on.");
            } else if (mode != Captions.RELAY) {
                listener.status("Check caption settings. Using local dialogue detection.");
            } else {
                listener.status("Local detection on. Connecting to the transcription relay.");
                relay = new DeepgramStream(endpoint, code, new Listener() {
                    @Override public void voice(boolean active) {
                        if (!closed) listener.voice(active);
                    }
                    @Override public void transcript(String text, boolean isFinal) {
                        if (!closed) listener.transcript(text, isFinal);
                    }
                    @Override public void status(String message) {
                        if (!closed) listener.status(message);
                    }
                });
            }
        } catch (RuntimeException | LinkageError e) {
            listener.status("Transcription unavailable. Using local dialogue detection.");
        } finally {
            code = null;
        }
    }

    private synchronized void forward(short[] frame, byte[] pcm) {
        if (closed) return;
        if (offline != null) offline.offer(frame);
        else if (relay != null) {
            PlaybackVoice.encode(frame, pcm);
            relay.send(pcm);
        }
    }

    @Override public synchronized void close() {
        if (closed) return;
        closed = true;
        code = null;
        if (reader != null && reader != Thread.currentThread()) reader.interrupt();
        if (offline != null) { offline.close(); offline = null; }
        if (relay != null) { relay.close(); relay = null; }
    }
}
