package org.guideagent.web;

import java.util.UUID;

/** One process, one outstanding checkout, one attempt. Never persisted. */
final class VoiceApproval {
    private String purpose;
    private String proof;
    private long until;

    String grant(String purpose, long now) {
        if (purpose == null || purpose.isEmpty()) throw new IllegalArgumentException();
        this.purpose = purpose;
        proof = UUID.randomUUID().toString();
        until = now + 45000;
        return proof;
    }

    boolean take(String purpose, String proof, long now) {
        boolean ok = this.proof != null && now < until &&
                this.proof.equals(proof) && this.purpose.equals(purpose);
        clear();
        return ok;
    }

    void clear() {
        purpose = null;
        proof = null;
        until = 0;
    }
}
