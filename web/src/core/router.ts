import { TOOLS } from './tools';

export type Command =
  | { kind: 'stop' | 'pause' | 'resume' | 'skip' | 'repeat' | 'sos' | 'home' | 'settings' | 'howto' | 'trip' }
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

const cancellation = /(?:^| )(?:stop|cancel|abort|quiet|never mind|nevermind|don't|dont|do not|not|no|never|रुको|रुकें|रुकिए|रोक|रोको|रोकें|बंद|बन्द|चुप|मत|नहीं|नही|रद्द|band karo|ruko|mat karo)(?: |$)/u;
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
  if (cancellation.test(text)) return { kind: 'stop' };
  if (/^(?:pause|pause all|ठहरो)$/.test(text)) return { kind: 'pause' };
  if (/^(?:resume|continue task|जारी रखो)$/.test(text)) return { kind: 'resume' };
  if (/^(?:skip|skip this|छोड़ो)$/.test(text)) return { kind: 'skip' };
  if (/^(?:repeat|repeat that|say (?:that )?again|again|दोहराओ|फिर से)$/.test(text)) return { kind: 'repeat' };
  if (/^(?:help me|emergency|sos|call my contact|call for help|मदद|बचाओ|आपातकाल)$/.test(text)) return { kind: 'sos' };
  if (/^(?:how (?:do i|to) use(?: (?:this app|guide|riri))?|tutorial|instructions|user guide|कैसे इस्तेमाल(?: करें)?)$/.test(text)) return { kind: 'howto' };
  if (/^(?:open )?(?:settings|profile|preferences|सेटिंग|सेटिंग्स)$/.test(text)) return { kind: 'settings' };
  if (/^(?:home|go home|main menu|होम)$/.test(text)) return { kind: 'home' };
  if (/^(?:plan (?:a |my )?trip|clinic (?:trip|visit|appointment)|read (?:the |my |a )?(?:clinic|appointment) slip|take me to (?:lotus |the )?clinic|क्लिनिक चलो)$/.test(text)) return { kind: 'trip' };
  if (/^(?:(?:open|start|practice) )?(?:scan (?:and|to|&) pay|pay(?: the shopkeeper)?|payment|payments|upi|scan (?:a )?qr(?: code)?|qr code|भुगतान(?: करो)?|पैसे(?: दो)?|पेमेंट)$/.test(text))
    return { kind: 'open', tool: 'kiosk', practice: true };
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
