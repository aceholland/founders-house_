import { TOOLS } from './tools';

export type VoicePreference = 'contrast' | 'largeText' | 'reducedMotion' | 'speech' | 'vibration' |
  'captions' | 'voiceControl' | 'spatialTones' | 'brailleVibration';

export type Command =
  | { kind: 'stop' | 'decline' | 'pause' | 'resume' | 'skip' | 'repeat' | 'sos' | 'home' | 'settings' | 'howto' | 'trip' | 'setup' | 'tools' | 'see' | 'narrate' | 'checkout' }
  | { kind: 'preference'; key: VoicePreference; label: string; enabled: boolean }
  | { kind: 'open'; tool: string; query?: string; practice?: boolean }
  | { kind: 'choose'; options: string[] }
  | { kind: 'reference'; index: number | null }
  | { kind: 'unknown'; text: string; unsupported?: boolean };

export function norm(text: string) {
  return text.normalize('NFC').toLowerCase().replace(/[’‘]/g, "'").replace(/[.,!?।;:]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// Whole tokens only, including Hindi vowel marks. Safety takes precedence over
// any screen-specific action. A wake phrase by itself is never a command.
export function commandText(raw: string) {
  return norm(raw).replace(/^(?:(?:please|kindly|hey riri|riri|कृपया|रीरी) )+/, '').replace(/ please$/, '');
}

// Dictation is not a command surface. Reserve complete Stop utterances only,
// so ordinary phrases such as "no", "at the bus stop" or "don't go" survive.
export function isSpokenStop(raw: string): boolean {
  return /^(?:stop(?: all| everything| now| listening| captions| guide| riri| recording)?|cancel (?:all|everything)|ruko|(?:sab )?band karo|रुको|रुकिए|रुकें|(?:सब )?(?:बंद करो|बन्द करो|रोको|रोकें))$/u.test(commandText(raw));
}

// These commands are deliberately scoped to setup and settings. Never treat
// numbers in general dictation as contact details.
export const detailPhrases = {
  wakeName: ['my name is', 'set my name to', 'call me', 'मेरा नाम'],
  contactName: ['my contact is', 'my trusted contact is', 'contact name is', 'contact name', 'मेरे संपर्क का नाम'],
  contactPhone: ['contact number is', 'contact number', 'contact phone is', 'contact phone', 'उनका नंबर']
};
export type DetailKey = keyof typeof detailPhrases;
const digits = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
export function parseDetail(key: DetailKey, raw: string): string | null {
  const value = raw.trim().replace(/ है$/, '').replace(/[.,।!?]+$/, '').trim();
  if (key === 'contactPhone') {
    const number = value.toLowerCase().replace(/^plus /, '+').replace(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine)\b/g,
      d => String(digits.indexOf(d))).replace(/[०-९]/gu, d => String(d.charCodeAt(0) - 0x0966)).replace(/[\s()-]/g, '');
    return /^\+?[0-9]{7,15}$/.test(number) ? number : null;
  }
  if (!/^[\p{L}][\p{L}\p{M}'’ -]{0,59}$/u.test(value)) return null;
  return value.replace(/(?:^| )\p{Ll}/gu, s => s.toUpperCase());
}

const switches: [VoicePreference, string][] = [
  ['contrast', 'high contrast'], ['largeText', 'large text'], ['reducedMotion', 'reduced motion'],
  ['speech', 'speech'], ['vibration', 'vibration'], ['captions', 'captions'],
  ['voiceControl', 'voice control'], ['spatialTones', 'directional tones'], ['brailleVibration', 'braille vibration']
];

function preference(text: string): Command | undefined {
  const t = text.replace(/^reduce motion$/, 'reduced motion on').replace(/^keep listening$/, 'voice control on')
    .replace(/^high contrast(?: mode)?$/, 'high contrast on').replace(/high contrast mode/, 'high contrast')
    .replace(/continuous (?:listening|voice control)/, 'voice control');
  for (const [key, label] of switches) {
    for (const enabled of [true, false]) {
      const flag = enabled ? 'on' : 'off';
      if ([label + ' ' + flag, 'turn ' + label + ' ' + flag, 'turn ' + flag + ' ' + label,
           (enabled ? 'enable ' : 'disable ') + label, 'switch ' + flag + ' ' + label].includes(t))
        return { kind: 'preference', key, label, enabled };
    }
  }
}

// Explicit emergency stops remain global. Negated requests must never start
// something or shut down the guidance session that is already protecting it.
const refusal = /(?:^| )(?:don't|dont|do not|not|no|never|मत|नहीं|नही|mat karo)(?: |$)/u;
const stopRequest = /^(?:stop|cancel|abort|quiet|never mind|nevermind|रुको|रुकें|रुकिए|रोक|रोको|रोकें|बंद|बन्द|चुप|रद्द|band karo|ruko)(?: |$)/u;
export const localControl = /^(?:quiet walking|quiet descriptions|quiet expressions|stop saving scenes|stop camera|stop sharing|stop reading|stop recording ride|stop roll mode|stop following|stop task|stop pointer|cancel route|cancel task|cancel calibration|cancel scan|cancel payment|cancel review|भुगतान रद्द करें)$/u;
// Reserved targets have no adapter in the contest. In particular, “read” does
// not imply OCR when the requested source is another app.
const external = /(?:^| )(?:whats ?app|notifications?|messages?|texts?|sms|email|inbox|unread|calendar|youtube|display settings|phone settings|system settings|bluetooth|wi-?fi|volume|battery|screen|ride|taxi|cab|uber|rapido|web|internet|google|search online|linkedin|amazon|blinkit|instagram|फोटो गैलरी|मैसेज|संदेश|नोटिफिकेशन|व्हाट्सएप|बैटरी|कैलेंडर|स्क्रीन|अलार्म लगाओ)(?: |$)/u;

function openTool(t: string): string | undefined {
  if (/^(?:what(?:'s| is) (?:in front(?: of me)?|ahead(?: of me)?)|walk with me|आगे क्या है|आगे देखो)$/.test(t)) return 'guide';
  if (/^(?:what(?:'s| is) around(?: me)?|describe (?:this|the scene|my surroundings|what you see)|यह क्या है|आसपास क्या है)$/.test(t)) return 'scene';
  if (/^(?:listen for|alert me (?:to|for)|detect) (?:sounds?|horns?|sirens?|doorbells?|alarms?|my name)$/.test(t)) return 'sound';
  if (/^(?:read(?: aloud)?(?: (?:this|the|a|my))?(?: (?:text|letters?|page|document|book|notes|paper|print|slip|photo))?|पढ़ कर सुनाओ|यह पढ़ो|पाठ पढ़ो|क्या लिखा है)$/.test(t)) return 'read';
  if (/^(?:where (?:did i (?:leave|put|keep)|are my|is my)|find my|remember|याद रखो) .+/.test(t) || / कहाँ (?:है|हैं|रखा)/.test(t)) return 'memory';
  if (/^(?:find (?:an? |the )?(?:accessible |step-free )?route|plan (?:a |my )?route|accessible route|नक्शा दिखाओ|रास्ता बताओ)$/.test(t)) return 'routes';
  if (/^(?:start |open )?(?:hands[- ]free (?:control|mode)|head (?:control|pointer)|face gestures)$/.test(t)) return 'control';
  if (/^(?:show (?:live )?captions|live captions|sign language|clinic phrases)$/.test(t)) return 'talk';
  if (/^(?:who(?:'s| is) (?:in front of me|this person)|यह कौन है)$/.test(t)) return 'social';
  const alias = t.replace(/^(?:can you |could you )?(?:show me |open |start |launch |use |go to |turn on )?(?:the )?/, '')
    .replace(/ (?:खोलो|खोलें|चालू करो|शुरू करो)$/, '');
  if (['button', 'name', 'notes', 'left my', 'where did i', 'where are my', 'where is my', 'leave', 'around',
    'head', 'tell', 'बताओ', 'कहाँ', 'रखा', 'क्या है', 'doctor', 'clinic', 'sign', 'alarm'].includes(alias)) return;
  const hits = TOOLS.filter(tool => tool.id === alias || norm(tool.title) === alias || tool.keywords.some(k => norm(k) === alias));
  if (hits.length === 1) return hits[0].id;
}

export function parseCommand(raw: string): Command {
  const text = commandText(raw);
  if (!text) return { kind: 'unknown', text: raw };
  if (isSpokenStop(text) || /^(?:stop all|stop everything|सब बंद करो)(?: |$)/u.test(text)) return {kind:'stop'};
  if (localControl.test(text)) return {kind:'unknown',text:raw};
  if (refusal.test(text)) return { kind: 'decline' };
  if (stopRequest.test(text)) return { kind: 'stop' };
  if (/^(?:pause|pause all|ठहरो)$/.test(text)) return { kind: 'pause' };
  if (/^(?:resume|continue task|जारी रखो)$/.test(text)) return { kind: 'resume' };
  if (/^(?:skip|skip this|छोड़ो)$/.test(text)) return { kind: 'skip' };
  if (/^(?:repeat|repeat that|say (?:that )?again|again|दोहराओ|फिर से)$/.test(text)) return { kind: 'repeat' };
  if (/^(?:help me|emergency|sos|call my contact|call for help|मदद|बचाओ|आपातकाल)$/.test(text)) return { kind: 'sos' };
  if (/^(?:how (?:do i|to) use(?: (?:this app|guide|riri))?|tutorial|instructions|user guide|कैसे इस्तेमाल(?: करें)?)$/.test(text)) return { kind: 'howto' };
  if (/^(?:open )?(?:settings|profile|preferences|सेटिंग|सेटिंग्स)$/.test(text)) return { kind: 'settings' };
  if (/^(?:home|go home|main menu|होम)$/.test(text)) return { kind: 'home' };
  if (/^(?:set up(?: riri)?(?: by voice)?|setup|open setup|रिरी सेट करें)$/.test(text)) return { kind: 'setup' };
  if (/^(?:(?:(?:show|open|list)(?: me)? )?(?:all )?(?:(?:13|thirteen) )?tools|टूल्स खोलो)$/.test(text)) return { kind: 'tools' };
  if (/^(?:guide me|start seeing|see with riri|(?:open|start) (?:see|live vision)|लाइव विज़न खोलो|गाइड शुरू करो)$/.test(text)) return { kind: 'see' };
  if (/^(?:share my screen|describe my screen|screen description|describe (?:reels|videos)|audio description|रील समझाओ|स्क्रीन बताओ)$/.test(text)) return { kind: 'narrate' };
  const setting = preference(text);
  if (setting) return setting;
  if (/^(?:plan (?:a |my )?trip|clinic (?:trip|visit|appointment)|read (?:the |my |a )?(?:clinic|appointment) slip|take me to (?:lotus |the )?clinic|क्लिनिक चलो)$/.test(text)) return { kind: 'trip' };
  if (/^(?:(?:open|start) )?practice(?: checkout| payments?| scan and pay| pay| upi)?$|^अभ्यास करें$/.test(text))
    return { kind: 'open', tool: 'kiosk', practice: true };
  if (/^(?:(?:open|start) )?(?:checkout|scan (?:and|to|&) pay|pay(?: the shopkeeper)?|(?:real |upi )?payments?|upi|scan upi(?: qr)?|scan (?:a )?qr(?: code)?|qr code|भुगतान(?: करो)?|पैसे(?: दो)?|पेमेंट|यूपीआई स्कैन करें)$/.test(text))
    return {kind:'checkout'};
  const ordinal = /^(?:yes |हाँ |हां )?(?:the )?(first|second|third|पहला|दूसरा|तीसरा)(?: one| option| वाला)?$/.exec(text);
  if (ordinal) return { kind: 'reference', index: ['first', 'second', 'third', 'पहला', 'दूसरा', 'तीसरा'].indexOf(ordinal[1]) % 3 };
  if (/^(?:(?:हाँ|हां) )?वही वाला$|^(?:that one|yes that one)$/.test(text)) return { kind: 'reference', index: null };
  // Plain “text” is an alias for Read. Other message actions are unsupported.
  if ((external.test(text) && !/^(?:read(?: this| the| my)? |open )?text$|^text to sign$/.test(text)) ||
      /(?:set|create|schedule|change|delete|add) (?:an? |my )?alarm|(?:^| )(?:tap|click|press) (?:the )?.+button/.test(text)) {
    return { kind: 'unknown', text: raw, unsupported: true };
  }
  const alternatives = text.split(/ (?:or|या) /);
  if (alternatives.length > 1) {
    const ids = alternatives.map(openTool);
    if (ids.length <= 3 && ids.every((id): id is string => !!id) && new Set(ids).size === ids.length) return { kind: 'choose', options: ids };
    return { kind: 'unknown', text: raw, unsupported: true };
  }
  const tool = openTool(text);
  if (!tool) return { kind: 'unknown', text: raw };
  return { kind: 'open', tool, query: tool === 'memory' && text.includes(' ') ? raw : undefined };
}
