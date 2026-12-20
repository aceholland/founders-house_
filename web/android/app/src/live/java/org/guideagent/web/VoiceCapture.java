package org.guideagent.web;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.SystemClock;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONArray;
import org.json.JSONObject;
import org.vosk.LibVosk;
import org.vosk.LogLevel;
import org.vosk.Model;
import org.vosk.Recognizer;
import org.vosk.SpeakerModel;

/** Offline adaptation of Guide's SpeakerChallengeCapture. Only the standard
 * Vosk English speech and speaker models are used. PCM does not leave this class. */
final class VoiceCapture {
    private static final String SPEECH = "vosk-model-small-en-us-0.15";
    private static final String HINDI_SPEECH = "vosk-model-small-hi-0.22";
    private static final String SPEAKER = "vosk-model-spk-0.4";
    private static final Object MODEL_FILES = new Object();
    private static final int RATE = 16000;
    private static final String PREFIX = "i am ready to use this phone";
    private static final List<String> WORDS = Arrays.asList(
        "river", "garden", "window", "orange", "paper", "morning", "music", "silver", "flower",
        "yellow", "market", "coffee", "pencil", "mountain", "winter", "basket", "ocean", "table",
        "purple", "bottle", "forest", "sunshine", "cloud", "lemon");
    private final Context context;
    private volatile boolean cancelled;
    private AudioRecord active;

    VoiceCapture(Context context) { this.context = context; }

    static String issue() {
        List<String> words = new ArrayList<>(WORDS);
        Collections.shuffle(words, new SecureRandom());
        return PREFIX + " " + String.join(" ", words.subList(0, 5));
    }

    synchronized void cancel() {
        cancelled = true;
        if (active != null) {
            try { active.stop(); } catch (IllegalStateException ignored) { }
        }
    }

    private void check() throws IOException {
        if (cancelled || Thread.currentThread().isInterrupted()) throw new IOException();
    }

    /** Shared language files only. Each caller owns its recognizer and microphone. */
    static String speechModel(Context context) throws Exception {
        return new VoiceCapture(context).unpack(SPEECH);
    }

    /** Dictation, commands and screen descriptions can select a speech language.
     * The separate signed playback and challenge capture use SPEECH. */
    static String speechModel(Context context, String lang) throws Exception {
        return "hi-IN".equals(lang)
            ? new VoiceCapture(context).unpack(HINDI_SPEECH)
            : speechModel(context);
    }

    private String unpack(String name) throws Exception {
        synchronized (MODEL_FILES) {
            check();
            return extractIfNeeded(name);
        }
    }

    private String extractIfNeeded(String name) throws Exception {
        File root = new File(context.getNoBackupFilesDir(), "riri-voice-models");
        File model = new File(root, name);
        File marker = new File(model, ".ready");
        if (marker.isFile()) return model.getAbsolutePath();
        String base = model.getCanonicalPath() + File.separator;
        int files = 0;
        try (ZipInputStream zip = new ZipInputStream(context.getAssets().open("voice/" + name + ".zip"))) {
            byte[] buffer = new byte[32768];
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                check();
                if (entry.isDirectory()) continue;
                File file = new File(root, entry.getName());
                if (!file.getCanonicalPath().startsWith(base)) throw new IOException();
                File parent = file.getParentFile();
                if (parent == null || (!parent.isDirectory() && !parent.mkdirs())) throw new IOException();
                try (FileOutputStream out = new FileOutputStream(file)) {
                    int n;
                    while ((n = zip.read(buffer)) != -1) { check(); out.write(buffer, 0, n); }
                }
                files++;
            }
        }
        if (files < 4 || !marker.createNewFile()) throw new IOException();
        return model.getAbsolutePath();
    }

    float[] run(String expected, Runnable ready) throws Exception {
        check();
        String speech = unpack(SPEECH);
        String speaker = unpack(SPEAKER);
        check();
        LibVosk.setLogLevel(LogLevel.WARNINGS);
        // Use the same full dictionary on every attempt. Never constrain the
        // decoder to just the issued challenge.
        JSONArray grammar = new JSONArray(WORDS);
        for (String word : PREFIX.split(" ")) grammar.put(word);
        grammar.put(PREFIX).put("stop").put("cancel").put("[unk]");
        try (Model model = new Model(speech);
             SpeakerModel who = new SpeakerModel(speaker);
             Recognizer rec = new Recognizer(model, RATE, grammar.toString())) {
            rec.setSpeakerModel(who);
            rec.setWords(true);
            rec.setEndpointerMode(Recognizer.EndpointerMode.LONG);
            String json = record(rec, ready);
            check();
            JSONObject result = new JSONObject(json);
            if (!expected.equals(result.optString("text").trim())) return null;
            JSONArray words = result.optJSONArray("result");
            JSONArray v = result.optJSONArray("spk");
            if (v == null || v.length() != VoiceSamples.DIM || result.optInt("spk_frames") < 300 ||
                words == null || words.length() != expected.split(" ").length) return null;
            double sum = 0;
            for (int i = 0; i < words.length(); i++) {
                double score = words.getJSONObject(i).optDouble("conf", Double.NaN);
                if (!(score >= 0.5 && score <= 1)) return null;
                sum += score;
            }
            if (sum / words.length() < 0.75) return null;
            float[] probe = new float[VoiceSamples.DIM];
            try {
                for (int i = 0; i < probe.length; i++) probe[i] = (float) v.getDouble(i);
                VoiceSamples.normalize(probe);
                return probe;
            } catch (Exception e) { Arrays.fill(probe, 0); throw e; }
        }
    }

    private String record(Recognizer rec, Runnable ready) throws Exception {
        check();
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            throw new SecurityException();
        }
        int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        if (min <= 0) throw new IOException();
        short[] block = new short[3200];
        AudioRecord audio = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE,
                AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, block.length * 4));
        try {
            synchronized (this) {
                check();
                active = audio;
                audio.startRecording();
                if (audio.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) throw new IOException();
            }
            ready.run();
            long end = SystemClock.elapsedRealtime() + 18000;
            while (SystemClock.elapsedRealtime() < end) {
                check();
                int n = audio.read(block, 0, block.length, AudioRecord.READ_NON_BLOCKING);
                if (n < 0) throw new IOException();
                if (n == 0) { Thread.sleep(20); continue; }
                boolean done = rec.acceptWaveForm(block, n);
                Arrays.fill(block, (short) 0);
                if (done) return rec.getResult();
            }
            return rec.getFinalResult();
        } finally {
            Arrays.fill(block, (short) 0);
            synchronized (this) {
                active = null;
                try { audio.stop(); } catch (IllegalStateException ignored) { }
                audio.release();
            }
        }
    }
}
