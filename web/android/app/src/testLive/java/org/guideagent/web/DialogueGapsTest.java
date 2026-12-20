package org.guideagent.web;

import static org.junit.Assert.*;
import org.junit.Test;

public class DialogueGapsTest {
    @Test public void denseDialogueUsesShortCuesButManualReplayIsFull(){
        DialogueGaps g = new DialogueGaps(true);
        for(int ms=0;ms<=2200;ms+=100)g.audio(true,ms);
        g.scene("Someone is running.",2100);
        g.scene("Someone is running.",2300);
        g.audio(false,2300);
        assertEquals("",g.take(2620,false));
        assertEquals("Running.",g.take(2641,false));
        assertTrue(g.brief());
        assertEquals("Someone is running.",g.take(2700,true));
        assertFalse(g.brief());
        g.audio(true,2750);
        assertTrue(g.blocked(2750));
    }
    private static final String RUN = "A person is running.";
    @Test public void gapNeedsRealAudioAndEnoughQuiet() {
        DialogueGaps g = new DialogueGaps(true);
        g.scene(RUN, 10); g.scene(RUN, 210);
        assertEquals("", g.take(400, false));
        g.audio(true, 480); g.audio(false, 550);
        g.audio(false, 1060);
        assertEquals("", g.take(1200, false));
        assertEquals(RUN, g.take(1271, false));
        g.audio(true, 1360);
        assertTrue(g.blocked(1360));
    }
    @Test public void dropsOldScenesWhileTalkingAndOnCut() {
        DialogueGaps g = new DialogueGaps(true);
        g.audio(true, 0); g.scene("A car.",0); g.scene("A car.",250);
        g.cut(); g.audio(false, 320);g.audio(false,820);
        assertEquals("",g.take(1041,false));
        g.scene(RUN,1050);
        assertEquals("",g.take(1090,false));
        g.scene(RUN,1300);
        assertEquals(RUN,g.take(1301,false));
    }
    @Test public void noAudioNoAutomaticVoiceAndStaleFramesNeverRead() {
        DialogueGaps g = new DialogueGaps(true);
        g.scene(RUN,0); g.scene(RUN,220);g.audio(false,0);g.audio(false,200);
        assertTrue(g.blocked(1000));
        assertEquals("",g.take(1000,false));
        assertEquals(RUN,g.take(1000,true));
        assertEquals("",g.take(3100,true));
    }
    @Test public void deduplicatesAndRespectsOptInVisualOnlyMode() {
        DialogueGaps g = new DialogueGaps(false);
        g.scene(RUN,100);g.scene(RUN,310);
        assertEquals(RUN,g.take(310,false));
        g.scene(RUN,4500);g.scene(RUN,4700);
        assertEquals("",g.take(4700,false));
        g.scene("A car.",5000);g.scene("A car.",5210);
        assertEquals("A car.",g.take(5210,false));
    }
    @Test public void aMissingHeartbeatRestartsTheGap() {
        DialogueGaps g = new DialogueGaps(true);
        g.audio(false,200); g.audio(false,1000);
        g.scene(RUN,1000);g.scene(RUN,1200);
        assertEquals("",g.take(1210,false));
        g.audio(false,1500);
        assertEquals(RUN,g.take(1800,false));
    }
}
