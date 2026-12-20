package org.guideagent.web;

/** Main-thread policy. Never replay a backlog over the next shot. Times are monotonic milliseconds. */
final class DialogueGaps {
    static final long QUIET_MS = 720, BRIEF_QUIET_MS = 340, HEARTBEAT_MS = 650, FRESH_MS = 2400;
    private final boolean listen;
    private String candidate = "", last = "";
    private long since, sampled, heartbeat = -1, quiet = -1, next, saidAt;
    private int matches;
    private long speechStart=-1, compactUntil=-1;
    private boolean brief;

    DialogueGaps(boolean listen) { this.listen = listen; }

    void audio(boolean speech, long now) {
        if (speech) {
            if (speechStart<0 || now-heartbeat>HEARTBEAT_MS ||
                    (quiet>=0 && now-quiet>450)) speechStart=now;
            if(now-speechStart>=1800) compactUntil=now+9000;
            quiet = -1;
        }
        else if (quiet < 0 || now - heartbeat > HEARTBEAT_MS) quiet = now;
        heartbeat = now;
    }

    boolean blocked(long now) {
        return listen && (heartbeat < 0 || now - heartbeat > HEARTBEAT_MS || quiet < 0);
    }

    void cut() {
        candidate = "";
        since = sampled = matches = 0;
    }

    void scene(String sentence, long now) {
        if (sentence.isEmpty()) { cut(); return; }
        if (!candidate.equals(sentence) || now - sampled > FRESH_MS) {
            candidate = sentence;
            since = now;
            matches = 1;
        } else matches++;
        sampled = now;
    }

    String current(long now) {
        return matches >= 2 && now - sampled <= FRESH_MS && now - since >= 160 ? candidate : "";
    }

    String take(long now, boolean manual) {
        String line = current(now);
        if (line.isEmpty()) return "";
        boolean compact = !manual && listen && now<compactUntil && now-quiet<1300;
        if (!manual && (now < next || blocked(now) ||
                (listen && now - quiet < (compact?BRIEF_QUIET_MS:QUIET_MS)) ||
                (line.equals(last) && now - saidAt < 45000))) return "";
        brief=compact;
        last = line;
        saidAt = now;
        next = now + 3700;
        return compact?shortCue(line):line;
    }

    boolean brief(){return brief;}

    // Lead with the action in a short pause. A manual replay always gives the full sentence.
    private static String shortCue(String line){
        switch (line) {
            case "Someone is running.":return "Running.";
            case "Someone is walking.":return "Walking.";
            case "Someone has a hand raised.":return "Hand raised.";
            case "Two people are visible.":return "Two people.";
            case "Several people are visible.":return "Several people.";
            case "एक व्यक्ति दौड़ रहा है।":return "दौड़ रहा है।";
            case "एक व्यक्ति चल रहा है।":return "चल रहा है।";
            case "एक व्यक्ति का हाथ उठा है।":return "हाथ उठा।";
            case "दो लोग दिखाई दे रहे हैं।":return "दो लोग।";
            case "कई लोग दिखाई दे रहे हैं।":return "कई लोग।";
            default:return line.replaceFirst("^(?:An? |A pair of )","")
                    .replace(" on the left."," left.").replace(" on the right."," right.")
                    .replace(" in the centre."," centre.").replace(" on screen.",".")
                    .replace("स्क्रीन पर ","").replace(" की हलचल "," ").replace(" है।","।");
        }
    }

    void interrupted(long now) {
        // Permit one fresh description after dialogue resumes and then finishes.
        last = "";
        if(listen)compactUntil=now+15000;
        next = Math.max(next, now + 1600);
    }
}
