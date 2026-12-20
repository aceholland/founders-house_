// No persistent flags or URL parameters can select a sample camera.
export type Example = 'clinic'|'room'|'moving'|'wallet'|'hospital'|'ink';
let sample:Example|null=null;
let pose=0;
const listeners=new Set<()=>void>();
export const isRehearsal=()=>sample!==null;
export const exampleInput=()=>sample;
export const onRehearsalChange=(fn:()=>void)=>{listeners.add(fn);return ()=>{listeners.delete(fn);};};
export function selectExample(value:Example|null) {
  if(value===sample)return;
  const changed=!!sample!==!!value;
  sample=value;
  pose=0;
  if(changed)listeners.forEach(fn=>fn());
}
export function nextPose(){if(sample==='wallet')pose=(pose+1)%3;}
export function walletPose(){return [0,1,-1][pose];}
