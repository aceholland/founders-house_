package org.guideagent.web;

import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/** Local face comparison for consenting participants. No photos, general storage
 * interface, authentication function or export of saved embeddings. */
@CapacitorPlugin(name = "FaceVault")
public final class FaceVaultPlugin extends Plugin {
    private static final int DIM = 256, MAX_ENTRIES = 20;
    private static final Object LOCK = new Object();
    private ProtectedFile file() {
        return new ProtectedFile(getContext(), "riri.known.faces.v1");
    }

    private JSONArray read() throws Exception {
        ProtectedFile f = file();
        if (!f.exists()) return new JSONArray();
        byte[] plain = f.read();
        try {
            JSONArray people = new JSONArray(new String(plain, StandardCharsets.UTF_8));
            if (people.length() > MAX_ENTRIES) throw new IllegalStateException();
            return people;
        } finally { Arrays.fill(plain, (byte) 0); }
    }

    private void write(JSONArray people) throws Exception {
        if (people.length() == 0) { file().erase(); return; }
        byte[] plain = people.toString().getBytes(StandardCharsets.UTF_8);
        try { file().write(plain); }
        finally { Arrays.fill(plain, (byte) 0); }
    }

    private static JSONArray checked(PluginCall call, String name) throws Exception {
        if (!Boolean.TRUE.equals(call.getBoolean("consent"))) throw new IllegalArgumentException();
        JSArray vector = call.getArray(name);
        if (vector == null || vector.length() != DIM) throw new IllegalArgumentException();
        double norm = 0;
        for (int i = 0; i < DIM; i++) {
            if (!(vector.get(i) instanceof Number)) throw new IllegalArgumentException();
            double n = vector.getDouble(i);
            norm += n * n;
        }
        if (!(norm >= 0.999 && norm <= 1.001)) throw new IllegalArgumentException();
        return vector;
    }

    private interface Operation { JSObject run() throws Exception; }

    private void run(PluginCall call, Operation operation) {
        synchronized (LOCK) {
            try {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) throw new IllegalStateException();
                call.resolve(operation.run());
            } catch (Exception e) {
                // Never log or echo the input, record, names or exception message.
                call.reject("Protected face storage unavailable or request invalid.");
            }
        }
    }

    @PluginMethod public void list(PluginCall call) {
        run(call, () -> {
            JSONArray people = read();
            JSArray records = new JSArray();
            for (int i = 0; i < people.length(); i++) {
                JSONObject p = people.getJSONObject(i);
                records.put(new JSONObject().put("id", p.getString("id"))
                        .put("name", p.getString("name")).put("enrolledAt", p.getLong("enrolledAt")));
            }
            JSObject result = new JSObject();
            result.put("people", records);
            return result;
        });
    }

    @PluginMethod public void enroll(PluginCall call) {
        run(call, () -> {
            String name = call.getString("name", "").trim();
            if (name.isEmpty() || name.length() > 40 || name.matches("(?s).*[\\p{N}\\p{C}@].*")) throw new IllegalArgumentException();
            JSONArray vector = checked(call, "template");
            JSONArray people = read();
            if (people.length() >= MAX_ENTRIES) throw new IllegalArgumentException();
            for (int i = 0; i < people.length(); i++) {
                if (people.getJSONObject(i).getString("name").equalsIgnoreCase(name)) throw new IllegalArgumentException();
            }
            String id = UUID.randomUUID().toString();
            people.put(new JSONObject().put("id", id).put("name", name)
                    .put("enrolledAt", System.currentTimeMillis()).put("template", vector));
            write(people);
            JSObject result = new JSObject();
            result.put("id", id);
            return result;
        });
    }

    @PluginMethod public void compare(PluginCall call) {
        run(call, () -> {
            JSONArray sample = checked(call, "sample");
            JSONArray people = read();
            double top = -2, second = -2;
            String candidate = "";
            for (int i = 0; i < people.length(); i++) {
                JSONObject person = people.getJSONObject(i);
                JSONArray template = person.getJSONArray("template");
                double score = 0;
                for (int j = 0; j < DIM; j++) score += sample.getDouble(j) * template.getDouble(j);
                if (score > top) {
                    second = top;
                    top = score;
                    candidate = person.getString("name");
                } else if (score > second) second = score;
            }
            // Send only the scores needed to reject ambiguous matches across stores.
            JSArray ranks = new JSArray();
            if (people.length() > 0) ranks.put(new JSONObject().put("score", top)
                    .put("name", top >= 0.60 && top - second >= 0.12 ? candidate : ""));
            if (people.length() > 1) ranks.put(new JSONObject().put("score", second).put("name", ""));
            JSObject result = new JSObject();
            result.put("candidates", ranks);
            return result;
        });
    }

    @PluginMethod public void remove(PluginCall call) {
        run(call, () -> {
            JSONArray people = read();
            String id = call.getString("id", "");
            for (int i = 0; i < people.length(); i++) {
                if (people.getJSONObject(i).getString("id").equals(id)) {
                    people.remove(i);
                    write(people);
                    break;
                }
            }
            return new JSObject();
        });
    }

    @PluginMethod public void revoke(PluginCall call) {
        run(call, () -> { file().erase(); return new JSObject(); });
    }
}
