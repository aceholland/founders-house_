package org.guideagent.web;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Rank labels before limiting results. A package can publish many launcher
 * aliases, but the reviewed handoff opens the package, so show it only once. */
final class LauncherChoices {
    static final class Entry {
        final String name, pkg;
        final int rank;
        Entry(String name, String pkg, int rank) {
            this.name = name; this.pkg = pkg; this.rank = rank;
        }
    }

    private static final Comparator<Entry> ORDER = Comparator.comparingInt((Entry e) -> e.rank)
            .thenComparing(e -> e.name, String.CASE_INSENSITIVE_ORDER).thenComparing(e -> e.pkg);
    private final String query;
    private final Map<String, Entry> matches = new HashMap<>();
    static String key(String label) {
        return Normalizer.normalize(label, Normalizer.Form.NFKC)
                .toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{M}\\p{N}]", "");
    }
    LauncherChoices(String query) { this.query = key(query); }
    void offer(String label, String pkg) {
        if (label == null || pkg == null || pkg.isEmpty() || query.isEmpty()) return;
        String name = label.replaceAll("[\\p{C}\\p{Z}]+", " ").trim();
        String text = key(name);
        if (!text.contains(query)) return;
        Entry entry = new Entry(name, pkg, text.equals(query) ? 0 : text.startsWith(query) ? 1 : 2);
        Entry old = matches.get(pkg);
        if (old == null || ORDER.compare(entry, old) < 0) matches.put(pkg, entry);
    }
    List<Entry> results() {
        List<Entry> ordered = new ArrayList<>(matches.values());
        ordered.sort(ORDER);
        return ordered.subList(0, Math.min(8, ordered.size()));
    }
}
