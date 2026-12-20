package org.guideagent.web;

import org.junit.Test;
import static org.junit.Assert.*;

public class HeadPointerTest {
    private HeadPointer ready(int dwell) {
        HeadPointer pointer = new HeadPointer(.4f, 500, dwell);
        for (long t = 100; t <= 800; t += 100) assertFalse(pointer.move(.5f, .5f, .1f, t));
        assertTrue(pointer.move(.5f, .5f, .1f, 900));
        return pointer;
    }

    @Test public void faceLossAndStaleFramesRequireNewCalibration() {
        HeadPointer pointer = ready(0);
        assertFalse(pointer.move(Float.NaN, Float.NaN, 0, 1000));
        assertFalse(pointer.move(.5f, .5f, .1f, 1100));
        pointer = ready(0);
        assertFalse(pointer.move(.5f, .5f, .1f, 1400));
    }

    @Test public void smileNeedsNeutralThenHoldOnSameButtonWithNoAutoRepeat() {
        HeadPointer pointer = ready(0);
        assertFalse(pointer.activate("HOME", true, .8f, 900));
        assertFalse(pointer.activate("HOME", true, .8f, 1600));
        assertFalse(pointer.activate("HOME", true, .1f, 1700));
        assertFalse(pointer.activate("HOME", true, .8f, 1800));
        assertFalse(pointer.activate("HOME", true, .8f, 2299));
        assertTrue(pointer.activate("HOME", true, .8f, 2300));
        assertFalse(pointer.activate("HOME", true, .8f, 2900));
        assertFalse(pointer.activate("BACK", true, .8f, 3000));
        assertFalse(pointer.activate("BACK", true, .8f, 3700));
    }

    @Test public void dwellIsOptionalAndRestrictedToPanel() {
        HeadPointer pointer = ready(1000);
        assertFalse(pointer.activate("launcher", false, .1f, 900));
        assertFalse(pointer.activate("launcher", false, .1f, 3000));
        assertFalse(pointer.activate("DOWN", true, .1f, 3100));
        assertTrue(pointer.activate("DOWN", true, .1f, 4100));
        assertFalse(pointer.activate("DOWN", true, .1f, 5500));
        assertFalse(pointer.activate(null, false, .1f, 5600));
        assertFalse(pointer.activate("DOWN", true, .1f, 5700));
        assertTrue(pointer.activate("DOWN", true, .1f, 6800));
        pointer = ready(0);
        assertFalse(pointer.activate("DOWN", true, .1f, 900));
        assertFalse(pointer.activate("DOWN", true, .1f, 2500));
    }

    @Test public void deliberateLauncherSelectionIsCancelledWhenAimMoves() {
        HeadPointer pointer = ready(1000);
        assertFalse(pointer.activate("launcher", false, .1f, 900));
        assertFalse(pointer.activate("launcher", false, .8f, 1000));
        assertTrue(pointer.move(.38f, .5f, .8f, 1300));
        assertTrue(pointer.x > .6f);
        assertFalse(pointer.activate("launcher", false, .8f, 1300));
        assertFalse(pointer.activate("launcher", false, .8f, 2000));
        assertFalse(pointer.activate("launcher", false, .1f, 2100));
        assertFalse(pointer.activate("launcher", false, .8f, 2200));
        assertTrue(pointer.activate("launcher", false, .8f, 2700));
    }
}
