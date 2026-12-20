package org.guideagent.web;

/** JVM-only checks for speaker template and handoff decisions.
 * Compile with VoiceSamples.java and VoiceApproval.java, run with java -ea. */
public final class VoiceSmoke {
    public static void main(String[] args) {
        if (!VoiceSmoke.class.desiredAssertionStatus()) throw new IllegalStateException("Run with -ea");
        VoiceSamples samples = new VoiceSamples();
        float[] owner = new float[VoiceSamples.DIM];
        float[] other = new float[VoiceSamples.DIM];
        owner[0] = 9f;
        other[1] = 5f;
        VoiceSamples.normalize(owner);
        VoiceSamples.normalize(other);
        assert samples.add(owner);
        assert !samples.add(other);
        assert samples.count == 1;
        assert samples.add(owner);
        assert samples.add(owner);
        assert !samples.add(owner);
        byte[] template = samples.template();
        samples.clear();
        assert samples.count == 0;
        assert VoiceSamples.matches(template, owner);
        assert !VoiceSamples.matches(template, other);
        assert !VoiceSamples.matches(new byte[0], owner);
        other[1] = Float.NaN;
        try { VoiceSamples.normalize(other); throw new AssertionError(); }
        catch (IllegalArgumentException expected) { /* fail closed */ }

        VoiceApproval gate = new VoiceApproval();
        String purpose = "attempt|recipient|name|12.00";
        assert !gate.take(purpose, "", 1);
        String p = gate.grant(purpose, 2);
        assert !gate.take(purpose+"0", p, 3);
        assert !gate.take(purpose, p, 4);
        p = gate.grant(purpose, 5);
        assert !gate.take(purpose, p, 45005);
        p = gate.grant(purpose, 45006);
        gate.clear();
        assert !gate.take(purpose, p, 45007);
        p = gate.grant(purpose, 45008);
        assert gate.take(purpose, p, 45009);
        assert !gate.take(purpose, p, 45010);
        System.out.println("Voice template and single-use approval checks passed.");
    }
}
