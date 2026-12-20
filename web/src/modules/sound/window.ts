/** The bundled YAMNet model takes a 975 ms mono window at 16 kHz.
 * Mobile input often runs at 44.1 or 48 kHz. Integrate fractional frame
 * boundaries so the whole window contributes without dropping samples.
 */
export const modelRate=16000;
export const modelFrames=15600;
export function resampleWindow(input:Float32Array,output:Float32Array){
  if(!input.length||!output.length)throw Error('Missing sound samples');
  if(input.length===output.length){output.set(input);return output;}
  const ratio=input.length/output.length;
  for(let n=0;n<output.length;n++){
    const start=n*ratio,end=Math.min(input.length,(n+1)*ratio);
    let sum=0;
    for(let i=Math.floor(start);i<end;i++)sum+=input[i]*(Math.min(end,i+1)-Math.max(start,i));
    output[n]=sum/ratio;
  }
  return output;
}
