package org.guideagent.web;

import java.util.Arrays;
import org.junit.Test;
import static org.junit.Assert.*;

/** Exercise the playback activity detector, motion tracker and speech policy together. */
public class ReelTimingTest {
    @Test public void describesTheRunOnceAfterDialogueAndYieldsToANewSpeaker() {
        PlaybackVoice levels=new PlaybackVoice();
        MotionClues tracker=new MotionClues();
        DialogueGaps gaps=new DialogueGaps(true);
        short[] frame=new short[PlaybackVoice.FRAME];
        float[] poses=new float[29];
        int spoken=0;
        for(int at=0;at<=3100;at+=20){
            boolean dialogue=at<1400||at>=2800;
            for(int i=0;i<frame.length;i++)frame[i]=(short)(dialogue?3800*Math.sin(i*.16):0);
            PlaybackVoice.State status=levels.accept(frame);
            if(status!=PlaybackVoice.State.WAITING)gaps.audio(status==PlaybackVoice.State.VOICE,at);
            if(at%180==0){
                Arrays.fill(poses,Float.NaN);
                poses[11]=poses[12]=.25f;
                poses[23]=poses[24]=.45f;
                float swing=(float)Math.cos(Math.PI*at/360)*.10f;
                poses[27]=.80f+Math.min(swing,0);
                poses[28]=.80f-Math.max(swing,0);
                MotionClues.Action action=tracker.observe(at,"person",.5f,.5f,.75f,MotionClues.Pose.from(poses));
                gaps.scene(action==MotionClues.Action.RUNNING?"running":"person",at);
            }
            String output=gaps.take(at,false);
            if(!output.isEmpty()){
                assertEquals("running",output);
                assertTrue("Premature or late narration",at>=2120&&at<2800);
                spoken++;
            }
            if(at==2800)assertTrue(gaps.blocked(at));
        }
        assertEquals(1,spoken);
    }
}
