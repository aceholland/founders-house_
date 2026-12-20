package org.guideagent.web;

import static org.junit.Assert.*;
import org.junit.Test;

public final class LauncherChoices52Test {
    @Test public void exactNameWinsEvenIfMoreThanEightAppsMatchBeforeIt() {
        LauncherChoices choices = new LauncherChoices("you tube");
        for (int i=0; i<11; i++) choices.offer("Other YouTube " + i, "local.other" + i);
        choices.offer("YouTube Music", "local.music");
        choices.offer("YouTube", "local.video");
        assertEquals(8, choices.results().size());
        assertEquals("local.video", choices.results().get(0).pkg);
        assertEquals("local.music", choices.results().get(1).pkg);
    }
    @Test public void aliasesShareOnePackageButIndependentAppsStaySelectable() {
        LauncherChoices choices = new LauncherChoices("video");
        choices.offer("My Video", "local.a");
        choices.offer("Video", "local.a");
        choices.offer("Video", "local.b");
        assertEquals(2, choices.results().size());
        assertEquals("Video", choices.results().get(0).name);
        assertEquals("local.b", choices.results().get(1).pkg);
    }
    @Test public void removesFormattingControlsAndPreservesHindiText() {
        LauncherChoices choices = new LauncherChoices("वीडियो");
        choices.offer("वीडियो\u202e\nप्लेयर", "local.player");
        choices.offer("चित्र", "local.photo");
        assertEquals(1, choices.results().size());
        assertEquals("वीडियो प्लेयर", choices.results().get(0).name);
    }
}
