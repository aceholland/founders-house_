package org.guideagent.web;

import java.util.Arrays;

import org.junit.Test;

import static org.guideagent.web.MotionClues.Action.*;
import static org.junit.Assert.*;

public class MotionCluesTest {
    private final MotionClues clues = new MotionClues();

    private static float[] body(float step) {
        float[] y = new float[29];
        Arrays.fill(y, Float.NaN);
        y[11] = y[12] = .25f;
        y[23] = y[24] = .45f;
        y[27] = .80f + Math.min(0, step * .20f);
        y[28] = .80f - Math.max(0, step * .20f);
        return y;
    }

    private MotionClues.Action person(long ms, float step) {
        return clues.observe(ms, "person", .5f, .5f, .75f, MotionClues.Pose.from(body(step)));
    }

    @Test public void repeatedHighKicksAtRunningCadenceCanBeRecognisedWithoutHorizontalDrift() {
        assertEquals(NONE, person(0, .44f));
        assertEquals(NONE, person(180, .12f));
        assertEquals(NONE, person(360, -.48f));
        assertEquals(NONE, person(540, -.04f));
        assertEquals(RUNNING, person(720, .41f));
        assertEquals(RUNNING, person(900, .17f));
    }

    @Test public void walkingTakesMultipleAlternatingSteps() {
        assertEquals(NONE, person(0, .18f));
        person(200, .08f);
        assertEquals(NONE, person(400, -.15f));
        person(600, -.04f);
        person(800, 0f);
        assertEquals(WALKING, person(1000, .16f));
    }

    @Test public void syntheticStridesRemainRecognisableAtScreenCaptureRates() {
        for (int fps : new int[]{5, 6}) {
            for (int steps : new int[]{145, 160, 170, 180, 190}) {
                for (int phase = 0; phase < 48; phase++) {
                    clues.reset();
                    int running = 0;
                    for (int i = 0; i <= fps * 3; i++) {
                        long ms = Math.round(i * 1000.0 / fps);
                        double angle = Math.PI * steps * ms / 60000 + Math.PI * phase / 24;
                        if (person(ms, (float) Math.sin(angle) * .44f) == RUNNING) running++;
                    }
                    assertTrue("fps=" + fps + ", steps=" + steps + ", phase=" + phase, running >= 2);
                }
            }
        }
    }

    @Test public void staticRaisedFootAndLowJitterDoNotConstituteGait() {
        for (int i = 0; i < 16; i++) assertEquals(NONE, person(i * 190L, .41f));
        for (int i = 16; i < 32; i++) assertEquals(NONE, person(i * 190L, i % 2 == 0 ? .05f : -.06f));
    }

    @Test public void raisingAHandRequiresSustainedEvidence() {
        float[] y = body(0);
        y[15] = .1f;
        MotionClues.Pose pose = MotionClues.Pose.from(y);
        assertEquals(NONE, clues.observe(0, "person", .5f, .5f, .75f, pose));
        assertEquals(NONE, clues.observe(190, "person", .5f, .5f, .75f, pose));
        assertEquals(RAISED_HAND, clues.observe(370, "person", .5f, .5f, .75f, pose));
        assertEquals(NONE, person(540, 0));
    }

    @Test public void croppedAndSeatedPeopleDoNotGenerateFootMotion() {
        float[] y = body(.6f);
        y[27] = Float.NaN;
        assertTrue(Float.isNaN(MotionClues.Pose.from(y).step));
        y[27] = .50f;
        y[28] = .57f;
        assertTrue(Float.isNaN(MotionClues.Pose.from(y).step));
        y[23] = Float.NaN;
        assertNull(MotionClues.Pose.from(y));
    }

    @Test public void continuityDoesNotSurviveCutOrDelay() {
        person(0, .4f);
        person(350, -.4f);
        clues.reset();
        assertEquals(NONE, person(700, .4f));
        assertEquals(NONE, person(1050, -.4f));
        assertEquals(NONE, person(1800, .4f));
        assertEquals(NONE, person(1900, -.4f));
        assertEquals(NONE, person(1850, .4f));
    }

    @Test public void jitterAndOneLargeJumpAreNotScreenTravel() {
        clues.observe(0, "car", .25f, .5f, .3f, null);
        clues.observe(180, "car", .29f, .5f, .3f, null);
        clues.observe(360, "car", .27f, .5f, .3f, null);
        assertEquals(NONE, clues.observe(540, "car", .9f, .5f, .3f, null));
        assertEquals(1, clues.side());
        assertEquals(NONE, clues.observe(720, "car", .65f, .5f, .3f, null));
        assertEquals(0, clues.side());
    }

    @Test public void steadyHorizontalMotionCanBeDescribedWithoutPose() {
        for (int i = 0; i < 3; i++) {
            assertEquals(NONE, clues.observe(i * 180L, "car", .20f + .07f * i, .5f, .3f, null));
        }
        assertEquals(RIGHT, clues.observe(540, "car", .42f, .5f, .3f, null));
        assertEquals(NONE, clues.observe(720, "dog", .50f, .5f, .3f, null));
        clues.observe(900, "dog", .44f, .5f, .3f, null);
        clues.observe(1080, "dog", .38f, .5f, .3f, null);
        assertEquals(LEFT, clues.observe(1260, "dog", .32f, .5f, .3f, null));
    }
}
