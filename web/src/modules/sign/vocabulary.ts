import { useEffect, useMemo, useState } from 'react';
import { loadTaught, referenceSigns, signVideos, type SignVideo } from './library';
import { type Clip, type ReferenceSign, labelKey } from './signs';
import { indexedLabels, matchingTerms } from './words';

export interface SignEntry {
  label: string;
  personal: boolean;
  clip?: Clip;
  video?: SignVideo;
}

export function vocabularyIndex(templates: ReferenceSign[], videos: SignVideo[], personal: ReferenceSign[]) {
  const bundled = indexedLabels<SignEntry>(videos.map(video => ({ label:video.label, personal:false, video })), false);
  for (const {label,examples} of templates) {
    const key = labelKey(label);
    bundled.set(key, { ...bundled.get(key), label, clip:examples[0], personal:false });
  }
  const index = indexedLabels([...bundled.values()]);
  // An explicitly taught phrase wins only for that phrase. Never infer a
  // translation for a person's own label or present it as a reference clip.
  for (const {label,examples} of personal) {
    if (examples[0]) index.set(labelKey(label), { label, clip:examples[0], personal:true });
  }
  return index;
}

export function useVocabulary() {
  const [personal] = useState(loadTaught);
  const [entries,setEntries] = useState(() => vocabularyIndex([],[],personal));
  const [ready,setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    Promise.all([referenceSigns().catch(()=>[]), signVideos().catch(()=>[])]).then(([templates, videos]) => {
      if (!alive) return;
      setEntries(vocabularyIndex(templates, videos, personal));
      setReady(true);
    });
    return () => { alive=false; };
  }, [personal]);
  return { entries, ready };
}

export function useCaptionSigns(text:string, entries:Map<string, SignEntry>) {
  return useMemo(() => matchingTerms(text, entries).flatMap(({label, clip})=>clip ? [{label,clip}] : []),
    [text,entries]);
}
