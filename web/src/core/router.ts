import { TOOLS } from './tools';

/*
 * The router (section 1, part 1): turns a spoken or typed request into a module switch or an
 * agent action. English and Hindi keywords; the user's profile decides the home suggestions.
 */

export type Command =
  | { kind: 'stop' }
  | { kind: 'repeat' }
  | { kind: 'sos' }
  | { kind: 'home' }
  | { kind: 'settings' }
  | { kind: 'open'; tool: string; query?: string }
  | { kind: 'unknown'; text: string };

const STOP = ['stop', 'stop everything', 'cancel', 'quiet', 'रुको', 'बंद', 'बंद करो', 'चुप'];
const REPEAT = ['repeat', 'say again', 'again', 'दोहराओ', 'फिर से'];
const SOS = ['help me', 'emergency', 'sos', 'call my contact', 'call for help', 'मदद', 'बचाओ', 'आपातकाल'];
const SETTINGS = ['settings', 'profile', 'preferences', 'सेटिंग'];
const HOME = ['home', 'go home', 'main menu', 'होम'];

function norm(text: string) {
  return text.toLowerCase().replace(/[.,!?।]/g, ' ').replace(/\s+/g, ' ').trim();
}

function hasPhrase(text: string, phrase: string) {
  if (/[\u0900-\u097F]/.test(phrase)) return text.includes(phrase);
  return new RegExp(`(^|\\s)${phrase.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}(\\s|$)`).test(text);
}

export function parseCommand(raw: string): Command {
  const text = norm(raw);
  if (!text) return { kind: 'unknown', text: raw };
  if (text.startsWith('stop ') || STOP.some((p) => text === p || (p.length > 4 && hasPhrase(text, p)))) return { kind: 'stop' };
  if (REPEAT.some((p) => hasPhrase(text, p))) return { kind: 'repeat' };
  if (SOS.some((p) => hasPhrase(text, p))) return { kind: 'sos' };
  if (SETTINGS.some((p) => hasPhrase(text, p))) return { kind: 'settings' };
  if (HOME.some((p) => text === p)) return { kind: 'home' };

  let best: { id: string; score: number } | null = null;
  for (const tool of TOOLS) {
    let score = 0;
    for (const k of tool.keywords) if (hasPhrase(text, k)) score += k.split(' ').length + (k.length > 6 ? 0.5 : 0);
    if (score > 0 && (!best || score > best.score)) best = { id: tool.id, score };
  }
  if (best) return { kind: 'open', tool: best.id, query: best.id === 'memory' ? raw : undefined };
  return { kind: 'unknown', text: raw };
}
