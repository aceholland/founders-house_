package org.guideagent.web;

import android.app.Service;
import android.content.Intent;
import android.os.IBinder;
import com.google.mediapipe.tasks.text.textembedder.TextEmbedder;

// Port of Guide's LocalTextModel. Keep MediaPipe text and vision JNI in separate processes.
public final class TextModelService extends Service {
    private TextEmbedder model;
    private final ITextModel.Stub binder = new ITextModel.Stub() {
        public float[] encode(String text) {
            synchronized (TextModelService.this) {
                if (text == null || text.isEmpty() || text.length() > 512) throw new IllegalArgumentException();
                if (model == null) model = TextEmbedder.createFromFile(getApplicationContext(), "universal_sentence_encoder.tflite");
                return model.embed(text).embeddingResult().embeddings().get(0).floatEmbedding();
            }
        }
    };
    @Override public IBinder onBind(Intent intent) { return binder; }
    @Override public synchronized void onDestroy() {
        if (model != null) model.close();
        model = null;
        super.onDestroy();
    }
}
