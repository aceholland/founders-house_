// Amounts are never extracted from arbitrary sentences. Reject ambiguous
// digits, corrections, alternatives, multiple values and incomplete phrases.
export const normalizeDigits=(s:string)=>s.replace(/[०-९]/g,d=>String(d.charCodeAt(0)-0x966));

const units='one two three four five six seven eight nine'.split(' ');
const small=units.concat('ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' '));
const tens='twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const hindi='एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस'.split(' ');
const hiTens='बीस तीस चालीस पचास साठ सत्तर अस्सी नब्बे'.split(' ');

function belowHundred(value:string):number|null {
  const word=small.indexOf(value);
  if(word!==-1)return word+1;
  const hi=hindi.indexOf(value.replace(/^पांच$/,'पाँच').replace(/^छः$/,'छह'));
  if(hi!==-1)return hi+1;
  const hiTen=hiTens.indexOf(value);
  if(hiTen!==-1)return (hiTen+2)*10;
  const parts=value.split(' ');
  const ten=tens.indexOf(parts[0]),unit=units.indexOf(parts[1]);
  if(ten<0 || parts.length>2 || (parts.length===2&&unit<0))return null;
  return (ten+2)*10+unit+1;
}

function group(value:string):number|null {
  const match=/^(\S+) (?:hundred|सौ)(?: (?:and |और )?(.+))?$/.exec(value);
  if(!match)return belowHundred(value);
  const lead=belowHundred(match[1]),tail=match[2]?belowHundred(match[2]):0;
  return !lead || lead>9 || tail===null ? null : lead*100+tail;
}

function whole(value:string):number|null {
  if(/^(?:0|[1-9]\d{0,5})$/.test(value))return Number(value);
  const match=/^(.+?) (?:thousand|हजार|हज़ार)(?: (?:and |और )?(.+))?$/.exec(value);
  if(!match)return group(value);
  const lead=group(match[1]),tail=match[2]?group(match[2]):0;
  return !lead || tail===null ? null : lead*1000+tail;
}

export function singleSpokenAmount(text:string):string|null {
  const input=normalizeDigits(text).toLowerCase().trim().replace(/\s+/g,' ')
    .replace(/^₹\s*/,'').replace(/([a-z])-([a-z])/g,'$1 $2');
  if(!input||input.length>125)return null;
  const pieces=input.split(/ (?:rupees?|रुपये|रुपए|रुपया)(?: |$)/);
  if(pieces.length>2)return null;
  const [cash,fraction]=pieces;
  if(!fraction && /^(?:0|[1-9]\d{0,5})\.\d{1,2}$/.test(cash)){
    return Number(cash)>0?Number(cash).toFixed(2):null;
  }
  const rupees=whole(cash);
  if(rupees===null)return null;
  let paise=0;
  if(fraction){
    const match=/^(?:and |और )?(.+) (?:paise|paisa|पैसे|पैसा)$/.exec(fraction);
    if(!match)return null;
    const part=whole(match[1]);
    if(!part || part>99)return null;
    paise=part;
  }
  return rupees+paise>0?rupees+'.'+String(paise).padStart(2,'0'):null;
}
