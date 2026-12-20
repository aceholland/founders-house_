package org.guideagent.web;

import java.util.ArrayDeque;

/**
 * One subject at a time. No image history or persistent identity.
 * The thresholds are heuristics for short 5–6 fps video sequences.
 */
final class MotionClues {
    enum Action { NONE, RAISED_HAND, WALKING, RUNNING, LEFT, RIGHT }

    static final class Pose {
        final float step;
        final boolean hand;

        private Pose(float step, boolean hand) {
            this.step = step;
            this.hand = hand;
        }

        // Image y increases downwards. Invisible or cropped joints are NaN.
        static Pose from(float[] y) {
            float shoulder = (y[11] + y[12]) / 2;
            float hip = (y[23] + y[24]) / 2;
            float torso = hip - shoulder;
            if (!(torso >= .055f)) return null;
            boolean hand = y[15] < y[11] - .4f * torso || y[16] < y[12] - .4f * torso;
            float lowFoot = (Math.max(y[27], y[28]) - hip) / torso;
            // A seated or heavily foreshortened body is poor evidence of a stride.
            float step = lowFoot >= .78f && lowFoot < 2.6f
                    ? (y[27] - y[28]) / torso : Float.NaN;
            return new Pose(step, hand);
        }
    }

    private static final class Sample {
        final long ms;
        final float x, y, height;
        final Pose pose;

        Sample(long ms, float x, float y, float height, Pose pose) {
            this.ms = ms;
            this.x = x;
            this.y = y;
            this.height = height;
            this.pose = pose;
        }
    }

    private final ArrayDeque<Sample> frames = new ArrayDeque<>();
    private String subject = "";
    private int side;

    void reset() {
        frames.clear();
        subject = "";
        side = 0;
    }

    int side() { return side; }

    Action observe(long ms, String label, float x, float y, float height, Pose pose) {
        Sample prev = frames.peekLast();
        if (prev != null && (!subject.equals(label) || ms <= prev.ms || ms - prev.ms > 600
                || Math.abs(prev.x - x) > .23f || Math.abs(prev.y - y) > .18f
                || height < prev.height * .62f || height > prev.height * 1.6f)) reset();
        subject = label;
        while (!frames.isEmpty() && (ms - frames.peekFirst().ms > 1700 || frames.size() >= 16)) {
            frames.removeFirst();
        }
        // Hysteresis avoids changing the spoken location at a boundary on every frame.
        if (x < .31f) side = -1;
        else if (x > .69f) side = 1;
        else if (x > .39f && x < .61f) side = 0;
        frames.addLast(new Sample(ms, x, y, height, pose));
        if (frames.size() < 3) return Action.NONE;
        if (pose != null) {
            Action body = bodyMotion(ms);
            if (body != Action.NONE) return body;
        }
        return horizontal(ms);
    }

    private Action bodyMotion(long now) {
        int phase = 0, changes = 0, highSteps = 0;
        long start = -1, flip = -1, raised = -1, lastLeg = -1;
        float peak = 0;
        for (Sample sample : frames) {
            Pose pose = sample.pose;
            if (pose == null || !pose.hand) raised = -1;
            else if (raised < 0) raised = sample.ms;
            if (pose == null || !Float.isFinite(pose.step)) continue;
            if (sample.ms - lastLeg > 500 || sample.ms - flip > 790) {
                phase = changes = highSteps = 0;
                peak = 0;
            }
            lastLeg = sample.ms;
            float lift = Math.abs(pose.step);
            if (lift < .10f) continue;
            int sign = pose.step > 0 ? 1 : -1;
            if (phase != sign) {
                if (phase == 0) start = sample.ms;
                else {
                    if (peak >= .30f) highSteps++;
                    changes++;
                }
                flip = sample.ms;
                phase = sign;
                peak = 0;
            }
            peak = Math.max(peak, lift);
        }
        // Require alternating feet and a complete cycle. A single lifted foot is ambiguous.
        if (changes >= 2 && now - flip <= 480 && now - lastLeg <= 280) {
            long period = (flip - start) / changes;
            int strong = highSteps + (peak >= .30f ? 1 : 0);
            if (period >= 210 && period <= 435 && strong * 2 >= changes + 1) return Action.RUNNING;
            if (period >= 350 && period <= 760 &&
                    (strong < 2 || period > 435)) return Action.WALKING;
        }
        return raised >= 0 && now - raised >= 300 ? Action.RAISED_HAND : Action.NONE;
    }

    private Action horizontal(long now) {
        Sample first = null, prev = null;
        float path = 0;
        int count = 0;
        for (Sample frame : frames) {
            if (now - frame.ms > 1100) continue;
            if (first == null) first = frame;
            if (prev != null) path += Math.abs(frame.x - prev.x);
            prev = frame;
            count++;
        }
        if (count < 4 || now - first.ms < 480) return Action.NONE;
        float shift = prev.x - first.x;
        if (Math.abs(shift) < .17f || path - Math.abs(shift) > .055f) return Action.NONE;
        return shift < 0 ? Action.LEFT : Action.RIGHT;
    }
}
