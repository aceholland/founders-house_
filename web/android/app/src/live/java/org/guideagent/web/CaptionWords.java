package org.guideagent.web;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Match only exact vocabulary. Never infer a sign for an unknown word. */
final class CaptionWords {
    static List<String> matches(String text, Map<String, String> vocabulary) {
        String[] words = text.toLowerCase(Locale.ROOT).replaceAll("[^a-z ]", " ").trim().split("\\s+");
        List<String> labels = new ArrayList<>();
        for (int i = 0; i < words.length; i++) {
            String pair = i + 1 < words.length ? words[i] + " " + words[i + 1] : "";
            if (vocabulary.containsKey(pair)) { labels.add(pair); i++; }
            else if (vocabulary.containsKey(words[i])) labels.add(words[i]);
        }
        // Old signs trail the speaker. Bound the work and favour recent words.
        return labels.subList(Math.max(0, labels.size() - 3), labels.size());
    }

    static String latest(String text) {
        String[] words = text.trim().split("\\s+");
        if (words.length <= 9) return text;
        StringBuilder tail = new StringBuilder("…");
        for (int i = words.length - 9; i < words.length; i++) tail.append(' ').append(words[i]);
        return tail.toString();
    }
}
