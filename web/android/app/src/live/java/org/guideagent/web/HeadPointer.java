/*
 * Adapted from Guide FaceTracker and Project Gameface Android (Apache-2.0).
 * Copyright 2024 Google LLC.
 * Changes: calibrate smile baseline, require release and stable aim, restrict
 * optional dwell to Riri's panel. All coordinates are normalised.
 */
package org.guideagent.web;

final class HeadPointer {
    private static final int SAMPLES = 8;
    private final float threshold;
    private final int holdMs, dwellMs;
    private long previous, smileSince, targetSince;
    private int samples;
    private float centreX, centreY, neutralSmile, anchorX, anchorY;
    private boolean released, selected;
    private String target;
    float x, y;

    HeadPointer(float threshold, int holdMs, int dwellMs) {
        this.threshold = Math.max(.25f, Math.min(.85f, threshold));
        this.holdMs = Math.max(500, Math.min(1500, holdMs));
        this.dwellMs = dwellMs <= 0 ? 0 : Math.max(1000, Math.min(3000, dwellMs));
        reset();
    }

    void reset() {
        samples = 0;
        previous = 0;
        centreX = centreY = neutralSmile = 0;
        x = y = .5f;
        cancelSelection();
    }

    void cancelSelection() {
        released = false;
        target = null;
        selected = false;
        smileSince = -1;
    }

    boolean move(float horizontal, float vertical, float smile, long now) {
        if (!Float.isFinite(horizontal) || !Float.isFinite(vertical) || !Float.isFinite(smile)) {
            reset();
            return false;
        }
        if (previous != 0 && (now - previous > 450 || now <= previous)) reset();
        previous = now;
        if (samples < SAMPLES) {
            centreX += horizontal / SAMPLES;
            centreY += vertical / SAMPLES;
            neutralSmile += smile / SAMPLES;
            samples++;
            return false;
        }
        // Front camera pixels are unmirrored. Mirror the horizontal axis once.
        x = smooth(x, .5f + (centreX - horizontal) * 3.8f);
        y = smooth(y, .5f + (vertical - centreY) * 4f);
        return true;
    }

    private static float smooth(float last, float next) {
        return last + .38f * (Math.max(.015f, Math.min(.985f, next)) - last);
    }

    // A stationary pointer can select a panel button only once. The launcher
    // always needs a fresh, held smile at a stable coordinate. Never dwell-tap it.
    boolean activate(String candidate, boolean panel, float smile, long now) {
        float intensity = (smile - neutralSmile) / Math.max(.1f, 1f - neutralSmile);
        if (candidate == null) {
            cancelSelection();
            return false;
        }
        if (!candidate.equals(target) || (!panel && Math.hypot(x - anchorX, y - anchorY) > .033)) {
            cancelSelection();
            target = candidate;
            targetSince = now;
            anchorX = x;
            anchorY = y;
        }
        if (selected) return false;
        if (intensity < threshold * .6f) released = true;
        if (intensity < threshold || !released) smileSince = -1;
        else if (smileSince < 0) smileSince = now;
        if ((panel && dwellMs > 0 && now - targetSince >= dwellMs) ||
                (smileSince >= 0 && now - smileSince >= holdMs)) {
            selected = true;
            released = false;
            return true;
        }
        return false;
    }
}
