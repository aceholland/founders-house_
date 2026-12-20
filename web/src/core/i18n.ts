import { useProfile } from './profile';

export function useCopy() {
  const hi = useProfile().language === 'hi-IN';
  return (english: string, hindi: string) => hi ? hindi : english;
}

export const hindiTitles: Record<string,string> = {
  trip: 'यात्रा की योजना', pay: 'स्कैन और भुगतान', guide: 'चलें', scene: 'आसपास', read: 'पढ़ें', memory: 'याद रखें',
  social: 'चेहरे', kiosk: 'कियोस्क', sound: 'आवाज़ के संकेत', talk: 'बात करें', media: 'सांकेतिक वीडियो',
  class: 'कक्षा', control: 'हाथों के बिना', routes: 'रास्ते और बाधाएँ', braille: 'ब्रेल'
};

/* Hindi wording for safety alerts and core assistant replies. Other text stays in English. */

const PHRASES: [RegExp, string][] = [
  [/^STOP, possible drop-off ahead$/i, 'रुकिए, आगे गड्ढा या ढलान हो सकता है'],
  [/^Siren nearby$/i, 'पास में सायरन'],
  [/^Vehicle horn nearby$/i, 'पास में गाड़ी का हॉर्न'],
  [/^Possible shouting nearby$/i, 'पास में कोई चिल्ला रहा है'],
  [/^Alarm sounding$/i, 'अलार्म बज रहा है'],
  [/^Doorbell$/i, 'दरवाज़े की घंटी'],
  [/^Knock at the door$/i, 'दरवाज़े पर दस्तक'],
  [/^Path clear$/i, 'रास्ता साफ़ है'],
  [/^Nothing detected$/i, 'कुछ नहीं दिखा'],
  [/^Someone said your name$/i, 'किसी ने आपका नाम लिया']
];

const WORDS: Record<string, string> = {
  stop: 'रुकिए', ahead: 'सामने', left: 'बाएँ', right: 'दाएँ', metres: 'मीटर', metre: 'मीटर', estimated: 'लगभग',
  obstacle: 'रुकावट', closing: 'पास आती', possible: 'संभावित', reported: 'रिपोर्ट किया गया', kerb: 'फुटपाथ का किनारा',
  step: 'सीढ़ी', steps: 'सीढ़ियाँ', bump: 'उभार', rough: 'उबड़-खाबड़', surface: 'सतह', blocked: 'बंद', path: 'रास्ता',
  person: 'व्यक्ति', people: 'लोग', car: 'कार', bus: 'बस', truck: 'ट्रक', motorcycle: 'मोटरसाइकिल', bicycle: 'साइकिल',
  chair: 'कुर्सी', bench: 'बेंच', dog: 'कुत्ता', cow: 'गाय', table: 'मेज़', bed: 'बिस्तर', door: 'दरवाज़ा',
  'traffic light': 'ट्रैफ़िक लाइट', 'fire hydrant': 'फ़ायर हाइड्रेंट', pole: 'खंभा', plant: 'पौधा', couch: 'सोफ़ा',
  and: 'और', distance: 'दूरी', unavailable: 'पता नहीं'
};

export function localize(message: string, lang: string): string {
  if (!lang.startsWith('hi')) return message;
  for (const [re, hi] of PHRASES) if (re.test(message.trim())) return hi;
  let out = message;
  const keys = Object.keys(WORDS).sort((a, b) => b.length - a.length);
  for (const k of keys) out = out.replace(new RegExp(`\\b${k}\\b`, 'gi'), WORDS[k]);
  return out;
}
