package org.guideagent.web;

import java.util.Locale;
import java.util.regex.Pattern;

/** No notification, sender, message, or platform notification key is persisted. */
final class UpdatePrivacy {
    private static final Pattern BLOCK = Pattern.compile(
            "[\\p{N}\\p{Cf}\\p{Sc}@:/]|www\\.|https?|\\b(o[ .-]*t[ .-]*p|code|p[ .-]*i[ .-]*n|pass[ -]?(code|word|key)|" +
            "sign[ -]?in|log[ -]?in|auth\\w*|zero|one|two|three|four|five|six|seven|eight|nine|new message|redacted|" +
            "verif\\w*|one.time|security|secret|confidential|private|encrypted|sensitive|hidden|locked|account|" +
            "balance|bank\\w*|card|debit\\w*|credit\\w*|transfer\\w*|deposit\\w*|withdraw\\w*|loan\\w*|money|" +
            "financ\\w*|transaction\\w*|pay\\w*|invoice\\w*|upi|inr|usd|rs|rupee\\w*|cash|wallet|refund\\w*|" +
            "doctor|medical|diagnos\\w*|prescription|hospital|appointment|health|insurance)\\b|" +
            "ओ[ .-]*टी[ .-]*पी|पासवर्ड|भुगतान|बैंक|खाता|कोड|पिन|रुपय|गोपनीय|निजी|लेनदेन|पैस|सत्यापन|लॉगिन|यूपीआई|कार्ड|ऋण|शेष राशि",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    static boolean safe(String text) {
        if (text == null || text.trim().isEmpty() || text.length() > 300 || BLOCK.matcher(text).find()) return false;
        // Supported filtering languages only. Unsupported scripts stay private.
        return text.matches("[a-zA-Z\\u0900-\\u097f .,!?()'’–—-]+");
    }
    static boolean matches(String title, String text, String sender) {
        if (!safe(title) || !safe(text) || title.length() > 75) return false;
        return sender.isEmpty() || title.trim().toLowerCase(Locale.ROOT).equals(sender.trim().toLowerCase(Locale.ROOT));
    }
    static boolean quiet(int current, int start, int end) {
        return start < end ? current >= start && current < end : start > end && (current >= start || current < end);
    }
    static boolean eligible(boolean unlocked, long approval, long posted, long now) {
        return unlocked && approval > 0 && posted > approval && posted <= now && now - posted < 86_400_000L;
    }
}
