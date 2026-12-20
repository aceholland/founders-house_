package org.guideagent.web;

/**
 * Conservative low-latency pause detector for a player's 16 kHz PCM.
 * It measures changes in speech-band energy, not speaker identity. Loud sound
 * effects can also interrupt descriptions. The narrator owns the gap timer.
 */
final class PlaybackVoice {
    static final int RATE = 16000;
    static final int FRAME = RATE / 50; // 20 ms
    enum State { WAITING, VOICE, QUIET }
    private int silentFrames = 400;
    private double floor = 14, previous, highPass, band;
    private int hangover;

    State accept(short[] frame) {
        if (frame.length != FRAME) throw new IllegalArgumentException("A complete audio frame is required");
        double energy = 0, sum = 0, square = 0;
        for (short sample : frame) {
            // First-order high and low pass, approximately 120 Hz to 3.6 kHz.
            highPass = .955 * (highPass + sample - previous);
            previous = sample;
            band += .75 * (highPass - band);
            energy += band * band;
            sum += sample;
            square += (double)sample * sample;
        }
        double variance = square / FRAME - Math.pow(sum / FRAME, 2);
        // Android can supply zeros indefinitely for a blocked player. A blank
        // stream is not evidence that dialogue has paused.
        if (variance > 12 * 12) silentFrames = 0;
        else if (++silentFrames >= 400) {
            hangover = 0;
            floor = 14;
            return State.WAITING;
        }
        double level = Math.sqrt(energy / FRAME);
        double threshold = Math.max(35, floor * 2.6);
        // Track low background levels quickly on decay, slowly on increases.
        // Cap the floor so sustained speech cannot train itself into silence.
        floor += (Math.min(level, 90) - floor) * (level < floor ? .16 : .009);
        if (level > threshold && level * level > variance * .055) hangover = 6;
        if (hangover == 0) return State.QUIET;
        hangover--;
        return State.VOICE;
    }

    static void encode(short[] input, byte[] output) {
        for (int i = 0; i < input.length; i++) {
            output[i * 2] = (byte) input[i];
            output[i * 2 + 1] = (byte) (input[i] >>> 8);
        }
    }
}
