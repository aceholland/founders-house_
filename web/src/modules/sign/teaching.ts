import { onStopAll } from '../../core/feedback';
import { navigate } from '../../core/nav';

let suggestion: { text:string; until:number } | undefined;

export function teachWord(text:string) {
  suggestion = { text:text.slice(0,80), until:Date.now()+15000 };
  navigate('/talk?mode=teach');
}
export function suggestedWord() {
  return suggestion && suggestion.until > Date.now() ? suggestion.text : '';
}
export function clearSuggestion() { suggestion = undefined; }
onStopAll(clearSuggestion);
