package org.guideagent.web;

import android.content.Context;
import android.os.SystemClock;
import java.util.Arrays;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;
import org.vosk.LibVosk;
import org.vosk.LogLevel;
import org.vosk.Model;
import org.vosk.Recognizer;

/** Session-local Vosk decoder. Only copies of the approved player's PCM reach this worker. */
final class PlaybackVoiceCaptions implements AutoCloseable {
    // Up to two seconds during model initialization. Never block the pause detector.
    private final ArrayBlockingQueue<short[]> frames = new ArrayBlockingQueue<>(100);
    private final AtomicBoolean discontinuity = new AtomicBoolean();
    private final ReelAudio.Listener listener;
    private final Thread worker;
    private volatile boolean closed;

    PlaybackVoiceCaptions(Context app, boolean hindi, ReelAudio.Listener listener) {
        this.listener = listener;
        worker = new Thread(() -> decode(app, hindi), "Riri playback captions");
        worker.start();
    }

    synchronized void offer(short[] input) {
        if (closed) return;
        short[] copy = input.clone();
        if (frames.offer(copy)) return;
        short[] stale = frames.poll();
        if (stale != null) Arrays.fill(stale, (short)0);
        discontinuity.set(true);
        frames.offer(copy);
    }

    private void decode(Context app, boolean hindi) {
        try {
            if (closed) return;
            String path = VoiceCapture.speechModel(app, hindi ? "hi-IN" : "en-US");
            if (closed) return;
            LibVosk.setLogLevel(LogLevel.WARNINGS);
            try (Model model = new Model(path)) {
                if (closed) return;
                try (Recognizer recognizer = new Recognizer(model, PlaybackVoice.RATE)) {
                    if (closed) return;
                    listener.status(hindi ? "Offline Hindi captions are on." : "Offline English captions are on.");
                    long nextPartial = 0;
                    String last = "";
                    while (!closed) {
                        short[] frame = frames.take();
                        boolean done;
                        try {
                            if (closed) return;
                            if (discontinuity.getAndSet(false)) {
                                recognizer.reset();
                                last = "";
                            }
                            done = recognizer.acceptWaveForm(frame, frame.length);
                        } finally {
                            Arrays.fill(frame, (short)0);
                        }
                        long now = SystemClock.elapsedRealtime();
                        if (closed || (!done && now < nextPartial)) continue;
                        nextPartial = now + 240;
                        String json = done ? recognizer.getResult() : recognizer.getPartialResult();
                        String text = new JSONObject(json).optString(done ? "text" : "partial", "").trim();
                        if (!closed && !text.isEmpty() && (done || !last.equals(text)))
                            listener.transcript(text.substring(0, Math.min(600, text.length())), done);
                        last = done ? "" : text;
                    }
                }
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (Exception | LinkageError e) {
            if (!closed) listener.status("Offline captions unavailable. Local dialogue detection is still on.");
        } finally {
            close();
        }
    }

    @Override public synchronized void close() {
        if (closed) return;
        closed = true;
        if (Thread.currentThread() != worker) worker.interrupt();
        short[] frame;
        while ((frame = frames.poll()) != null) Arrays.fill(frame, (short)0);
    }
}
