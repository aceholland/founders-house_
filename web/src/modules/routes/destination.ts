import { navigate } from '../../core/nav';
import { onStopAll } from '../../core/feedback';

// Only the explicitly reviewed destination crosses the screen boundary.
// No OCR, appointment details or private venue names in URLs or storage.
let place = '';
let expiry: ReturnType<typeof setTimeout> | undefined;
export function clearDestination() { clearTimeout(expiry); place = ''; }
onStopAll(clearDestination);
export function reviewRoute(confirmed: string) {
  clearDestination();
  place = confirmed.trim().slice(0,100);
  if (!place) return;
  expiry = setTimeout(clearDestination, 30_000);
  navigate('/routes');
}
export function readDestination() { return place; }
