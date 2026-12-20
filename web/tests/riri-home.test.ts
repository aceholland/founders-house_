import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE, defaultsForNeeds, migrateProfile, type Need } from '../src/core/profile';
import { homeCards } from '../src/ui/shortcuts';
import { readiness } from '../src/ui/readiness';
import { TOOLS } from '../src/core/tools';

describe('Riri preferences', () => {
  it('opens the contest journey with no sensors', () => {
    expect(homeCards(DEFAULT_PROFILE).map(t=>t.id)).toEqual(['trip','sound','talk']);
    expect(TOOLS).toHaveLength(13);
  });
  it('keeps compatible fields while migrating broken preferences', () => {
    const next = migrateProfile({language:'hi-IN',wakeName:'Asha',needs:['mobility','other'],voiceControl:true,shakeSos:true,
      speechRate:'fast',contrast:'yes',contactPhone:{},shortcuts:['bad',null,'unknown'],widthCm:900,aid:'invalid'});
    expect(next).toMatchObject({language:'hi-IN',wakeName:'Asha',needs:['mobility'],voiceControl:false,shakeSos:false,
      speechRate:1,contrast:false,contactPhone:'',widthCm:130,aid:'foot'});
    expect(homeCards(next)).toHaveLength(3);
    expect(migrateProfile(null)).toEqual(DEFAULT_PROFILE);
  });
  for(let mask=0;mask<8;mask++){
    it('keeps inputs off and three distinct cards for access profile '+mask, () => {
      const needs:Need[] = (['vision','hearing','mobility'] as Need[]).filter((_,i)=> mask & (1<<i));
      const profile = {...DEFAULT_PROFILE,...defaultsForNeeds(needs)};
      expect(new Set(homeCards(profile).map(t=>t.id)).size).toBe(3);
      expect(profile.shakeSos || profile.voiceControl).toBe(false);
    });
  }
  it('restores custom selections without duplicates or unknown destinations', () => {
    const p = {...DEFAULT_PROFILE,shortcuts:['braille','pay','class']};
    expect(homeCards(p).map(t=>t.id)).toEqual(p.shortcuts);
    expect(homeCards({...p,shortcuts:['pay','pay','unknown']})).toEqual(homeCards(DEFAULT_PROFILE));
  });
});

it('a missing OCR worker blocks readiness even if the large models are present', () => {
  const files = ['models/yamnet.tflite','wasm/audio/audio.wasm','tesseract/worker.min.js','tessdata/eng.traineddata','tessdata/hin.traineddata','tesseract/core/lstm.js'].map(url=>({url,bytes:1}));
  const installed = new Set(files.map(f=>f.url));
  const list = {files,total:files.length};
  expect(readiness(list,installed).features[0].ready).toBe(true);
  installed.delete('tesseract/worker.min.js');
  const result=readiness(list,installed);
  expect(result.ready).toBe(false);
  expect(result.features[0].ready).toBe(false);
  expect(result.features[1].ready).toBe(true);
});
