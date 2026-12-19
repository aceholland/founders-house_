package org.guideagent.assistant;

interface ITextModel {
    float[] encode(String text);
}
