import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { adjacentCaption, indexedLabels, matchingTerms, MAX_STORY_TEXT, storyUnits } from '../src/modules/sign/words';
import { vocabularyIndex } from '../src/modules/sign/vocabulary';
import { type Clip } from '../src/modules/sign/signs';
import { stories } from '../src/modules/media/stories';
import { translate, vibrationPattern } from '../src/modules/braille/braille';
import { wordBounds, wordNeighbor } from '../src/modules/braille/tactile';

describe('Story library and caption alignment', () => {
  it('ports both levels and all six original Guide stories verbatim', () => {
    const source = readFileSync('../app/src/main/java/org/guideagent/modules/extended/StoryContent.kt','utf8')
      .replace(/\r?\n +/g,'\n');
    expect(stories).toHaveLength(6);
    expect(new Set(stories.map(s=>s.level))).toEqual(new Set(['short','independent']));
    expect(stories.filter(story=>/[\u0900-\u097F]/.test(story.text))).toHaveLength(2);
    for (const story of stories) {
      expect(source).toContain(story.text);
      expect(storyUnits(story.text,[]).length).toBeGreaterThan(1);
    }
  });
  it('keeps original boundaries, matches longest phrases and never merges across sentences', () => {
    const text = 'Hello! Good morning, birdhouse. Good. Morning.';
    const units=storyUnits(text,['Hello','Good','Good morning','Bird']);
    expect(units.map(u=>u.text)).toEqual(['Hello','Good morning','birdhouse','Good','Morning']);
    expect(units[1].key).toBe('good morning');
    expect(text.slice(units[0].captionStart,units[0].captionEnd)).toBe('Hello! ');
    for (const unit of units) {
      expect(unit.captionStart).toBeLessThanOrEqual(unit.start);
      expect(unit.captionEnd).toBeGreaterThanOrEqual(unit.end);
      expect(text.slice(unit.start,unit.end)).toBe(unit.text);
    }
    expect(adjacentCaption(units,0,-1)).toBeUndefined();
    expect(adjacentCaption(units,1,1)).toBe(3);
    expect(adjacentCaption(units,3,-1)).toBe(1);
    expect(adjacentCaption(units,4,1)).toBeUndefined();
  });
  it('handles Unicode names, keeps repetitions, and bounds text imports', () => {
    const labels = indexedLabels(['hello','thank you','friend','teacher','bird'].map(label=>({label})));
    expect(matchingTerms('नमस्ते दोस्त। धन्यवाद! चिड़िया Hello teacher teacher',labels).map(e=>e.label))
      .toEqual(['hello','friend','thank you','bird','hello','teacher','teacher']);
    expect(storyUnits('नमस्ते दोस्त। धन्यवाद!', ['नमस्ते दोस्त']).map(u=>u.text)).toEqual(['नमस्ते दोस्त','धन्यवाद']);
    expect(storyUnits('!'.repeat(100),[])).toEqual([]);
    expect(storyUnits('x'.repeat(MAX_STORY_TEXT+1),[])).toEqual([]);
  });
  it('plays exact personal signs first and keeps reference aliases separate',()=>{
    const clip:Clip={durationMs:1250,frames:[]};
    const taught:Clip={durationMs:1800,frames:[]};
    const index=vocabularyIndex([{label:'hello',examples:[clip]}],[],[
      {label:'Hello',examples:[taught]},{label:'New lesson',examples:[taught]}
    ]);
    const matches=matchingTerms('hello, new lesson. नमस्ते',index);
    expect(matches.map(item=>item.personal)).toEqual([true,true,false]);
    expect(matches.map(item=>item.clip)).toEqual([taught,taught,clip]);
  });
});

describe('Deafblind word navigation',()=>{
  it('includes capitalization cells, all cells of a long word and no adjacent words',()=>{
    const cells=translate('My   classroom teacher');
    const span=wordBounds(cells,9)!;
    expect(span.end-span.start).toBe(9);
    expect(wordNeighbor(cells,0,1)).toBe(span.start);
    expect(wordNeighbor(cells,span.start,-1)).toBe(0);
    expect(wordNeighbor(cells,span.end,-1)).toBe(span.start);
    expect(wordNeighbor(cells,span.end+1,1)).toBeUndefined();
    expect(wordBounds(cells,0)).toEqual({start:0,end:3});
    expect(vibrationPattern(cells.slice(span.start,span.end))).toHaveLength(9*12);
  });
  it('preserves word changes for mixed Hindi and English, including blank input',()=>{
    const cells=translate('घर school १२');
    expect(cells[wordNeighbor(cells,0,1)!].label).toBe('Foreign word indicator');
    expect(wordNeighbor(cells,0,-1)).toBeUndefined();
    expect(wordBounds(translate('  '),0)).toBeUndefined();
    expect(wordBounds([],0)).toBeUndefined();
  });
});
