/*
 * Six-dot Braille translation: uncontracted English (UEB grade 1 letters, numbers, basic
 * punctuation) and basic Hindi Bharati Braille, ported from the Android HindiBraille table
 * (NIEPVD Bharati Braille 2.1 Devanagari chart). A cell is a 6-bit mask, bit n-1 = dot n.
 */

export interface BrailleCell { mask: number; label: string; kind: 'cell' | 'space' | 'unsupported' }

export function mask(dots: string): number {
  let m = 0;
  for (const ch of dots) { const d = Number(ch); if (d >= 1 && d <= 6) m |= 1 << (d - 1); }
  return m;
}

export function dotsOf(m: number): number[] {
  const out: number[] = [];
  for (let d = 1; d <= 6; d++) if (m & (1 << (d - 1))) out.push(d);
  return out;
}

export function unicodeBraille(m: number): string { return String.fromCodePoint(0x2800 + m); }

const LETTERS: Record<string, string> = {
  a: '1', b: '12', c: '14', d: '145', e: '15', f: '124', g: '1245', h: '125', i: '24', j: '245',
  k: '13', l: '123', m: '134', n: '1345', o: '135', p: '1234', q: '12345', r: '1235', s: '234', t: '2345',
  u: '136', v: '1236', w: '2456', x: '1346', y: '13456', z: '1356'
};
const DIGIT_LETTER = 'jabcdefghi';
const EN_PUNCT: Record<string, string> = {
  ',': '2', ';': '23', ':': '25', '.': '256', '!': '235', '?': '236', "'": '3', '’': '3', '-': '36',
  '"': '236', '/': '34', '(': '5-126', ')': '5-345', '@': '4-1', '&': '4-12346', '%': '46-356', '₹': '4-1235'
};

function addPattern(cells: BrailleCell[], pattern: string, label: string) {
  const parts = pattern.split('-');
  parts.forEach((p, i) => cells.push({ mask: mask(p), label: parts.length === 1 ? label : `${label}, part ${i + 1} of ${parts.length}`, kind: 'cell' }));
}

export function translateEnglish(text: string): BrailleCell[] {
  const cells: BrailleCell[] = [];
  let numeric = false;
  for (const ch of text) {
    const lower = ch.toLowerCase();
    if (/\s/.test(ch)) { cells.push({ mask: 0, label: ch === '\n' ? 'Line break' : 'Space', kind: 'space' }); numeric = false; continue; }
    if (/[0-9]/.test(ch)) {
      if (!numeric) addPattern(cells, '3456', 'Number sign');
      addPattern(cells, LETTERS[DIGIT_LETTER[Number(ch)]], `Digit ${ch}`);
      numeric = true; continue;
    }
    if (LETTERS[lower]) {
      if (numeric && lower <= 'j') addPattern(cells, '56', 'Letter indicator');
      numeric = false;
      if (ch !== lower) addPattern(cells, '6', 'Capital');
      addPattern(cells, LETTERS[lower], `Letter ${lower}`);
      continue;
    }
    if (EN_PUNCT[ch]) { addPattern(cells, EN_PUNCT[ch], `Symbol ${ch}`); numeric = numeric && (ch === ',' || ch === '.'); continue; }
    cells.push({ mask: 0, label: `Unsupported character ${ch}`, kind: 'unsupported' });
    numeric = false;
  }
  return cells;
}

const HI_VOWELS: Record<string, string> = {
  'अ': '1', 'आ': '345', 'इ': '24', 'ई': '35', 'उ': '136', 'ऊ': '1256', 'ऋ': '5-1235', 'ए': '15', 'ऐ': '34',
  'ऑ': '1346', 'ओ': '135', 'औ': '246'
};
const HI_MATRAS: Record<string, string> = {
  'ा': '345', 'ि': '24', 'ी': '35', 'ु': '136', 'ू': '1256', 'ृ': '5-1235', 'ॅ': '1346', 'े': '15', 'ै': '34',
  'ॉ': '1346', 'ो': '135', 'ौ': '246'
};
const HI_CONS: Record<string, string> = {
  'क': '13', 'ख': '46', 'ग': '1245', 'घ': '126', 'ङ': '346', 'च': '14', 'छ': '16', 'ज': '245', 'झ': '356', 'ञ': '25',
  'ट': '23456', 'ठ': '2456', 'ड': '1246', 'ढ': '123456', 'ण': '3456', 'त': '2345', 'थ': '1456', 'द': '145', 'ध': '2346',
  'न': '1345', 'प': '1234', 'फ': '124', 'ब': '12', 'भ': '45', 'म': '134', 'य': '13456', 'र': '1235', 'ल': '123',
  'ळ': '456', 'व': '1236', 'श': '146', 'ष': '12346', 'स': '234', 'ह': '125'
};
const HI_SPECIAL: Record<string, string> = {
  'ँ': '3', 'ं': '56', 'ः': '6', 'ऽ': '2', '।': '256', ',': '2', ';': '23', ':': '25', '.': '256', '!': '235', '?': '236', '-': '36'
};
const HI_NUM = ['245', '1', '12', '14', '145', '15', '124', '1245', '125', '24'];
const HALANT = '्';
const NUKTA = '़';

export function translateHindi(text: string): BrailleCell[] {
  const cells: BrailleCell[] = [];
  const chars = [...text.normalize('NFC')];
  let numeric = false;
  let prevConsonant = false;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const digit = /[0-9]/.test(ch) ? Number(ch) : ch >= '०' && ch <= '९' ? ch.charCodeAt(0) - 0x0966 : null;
    if (HI_CONS[ch]) {
      if (numeric) addPattern(cells, '56', 'Letter indicator');
      numeric = false;
      let pattern = HI_CONS[ch];
      let label = `Hindi consonant ${ch}`;
      if (chars[i + 1] === NUKTA) { pattern = `5-${pattern}`; i++; label += ' with nukta'; }
      if (chars[i + 1] === HALANT) {
        if (ch === 'क' && chars[i + 2] === 'ष') { pattern = '12345'; i += 2; label = 'Hindi conjunct क्ष'; }
        else if (ch === 'ज' && chars[i + 2] === 'ञ') { pattern = '156'; i += 2; label = 'Hindi conjunct ज्ञ'; }
      }
      const halant = chars[i + 1] === HALANT;
      if (halant) { pattern = `4-${pattern}`; i++; label += ' with halant'; }
      addPattern(cells, pattern, label);
      prevConsonant = !halant;
      continue;
    }
    if (HI_VOWELS[ch]) {
      if (numeric) addPattern(cells, '56', 'Letter indicator');
      numeric = false;
      if (prevConsonant) addPattern(cells, '1', 'Independent vowel indicator');
      addPattern(cells, HI_VOWELS[ch], `Hindi vowel ${ch}`);
      prevConsonant = false; continue;
    }
    if (HI_MATRAS[ch]) { addPattern(cells, HI_MATRAS[ch], `Hindi vowel sign ${ch}`); numeric = false; prevConsonant = false; continue; }
    if (digit !== null) {
      if (!numeric) addPattern(cells, '3456', 'Numeric indicator');
      addPattern(cells, HI_NUM[digit], `Digit ${digit}`);
      numeric = true; prevConsonant = false; continue;
    }
    if (/\s/.test(ch)) { cells.push({ mask: 0, label: 'Space', kind: 'space' }); numeric = false; prevConsonant = false; continue; }
    if (/[A-Za-z]/.test(ch)) {
      let j = i;
      while (j < chars.length && /[A-Za-z]/.test(chars[j])) j++;
      addPattern(cells, '2', 'Foreign word indicator');
      cells.push(...translateEnglish(chars.slice(i, j).join('')));
      i = j - 1; numeric = false; prevConsonant = false; continue;
    }
    if (HI_SPECIAL[ch]) { addPattern(cells, HI_SPECIAL[ch], `Symbol ${ch}`); numeric = false; prevConsonant = false; continue; }
    if (ch === '\u200C' || ch === '\u200D') continue;
    cells.push({ mask: 0, label: `Unsupported character ${ch}`, kind: 'unsupported' });
    numeric = false; prevConsonant = false;
  }
  return cells;
}

export function translate(text: string): BrailleCell[] {
  return /[\u0900-\u097F]/.test(text) ? translateHindi(text) : translateEnglish(text);
}

/**
 * Braille as vibration (section 9.5): each of the six dot positions is a pulse, long for a
 * raised dot and a short tick for a flat dot, with a longer pause between cells.
 */
export function vibrationPattern(cells: BrailleCell[], dotMs = 80): number[] {
  const out: number[] = [];
  for (const cell of cells) {
    if (cell.kind === 'space') { if (out.length) out[out.length - 1] += 700; continue; }
    for (let d = 1; d <= 6; d++) {
      out.push(cell.mask & (1 << (d - 1)) ? dotMs * 2 : 20);
      out.push(d === 3 ? dotMs * 2 : dotMs);
    }
    out[out.length - 1] = 450;
  }
  return out;
}
