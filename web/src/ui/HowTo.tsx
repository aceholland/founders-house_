import { speak } from '../core/speech';
import { useVoiceActions } from '../core/voice';
import { Button, More, Note, Screen } from './kit';

/* How to use Riri: short voice + vision workflows, each readable aloud. */

interface Flow { id: string; title: string; say: string[]; steps: string[] }

export const FLOWS: Flow[] = [
  { id: 'start', title: 'First time', say: ['first time', 'getting started'], steps: [
    'Choose My preferences to set your language and how Riri responds. You can skip setup.',
    'Use Ask Riri to type a request. Press the microphone to speak if your device supports it.',
    'Choose All tools for walking, reading, captions, Braille and more. For optional offline planning, choose Gemma setup on Home.',
    'The pink Stop all button closes active inputs and clears a pending review.'
  ] },
  { id: 'walk', title: 'Walking with Riri', say: ['walking', 'guide'], steps: [
    'Say "open guide", then "start". Hold the phone upright at chest height, camera forward.',
    'Riri prioritizes detected risks. Silence does not mean a path is safe. Use a mobility aid and a sighted guide during testing.',
    'Riri briefly remembers hazards when you turn. Camera direction may differ from where you are walking.',
    'Say "what\'s ahead" for what the camera sees, or "what\'s around me" for everything remembered around you.',
    'To go somewhere: say "open routes", "route to Gate 3", then "walk with guide". You will hear "bear left", "turn right" or nothing while on course.'
  ] },
  { id: 'pay', title: 'Paying with a QR code', say: ['paying', 'payment', 'pay'], steps: [
    'Stop walking. In Scan & pay, choose Practice checkout to rehearse with a sample shop. Practice sends no money.',
    'For a real payment on Android, choose Scan UPI QR. This scanner only reads payment codes. Walking alerts are off.',
    'Check the name, UPI address and amount. For an empty amount, type the price or use voice and say “amount two hundred”.',
    'Say “review payment” or “cancel payment”. Review opens a separate confirmation. Approve only inside your trusted UPI app after checking its details. Never give Riri your PIN.',
    'Check the result in the UPI app before retrying. If interrupted, scan again to start a fresh review.'
  ] },
  { id: 'kiosk', title: 'Kiosks and touchscreens', say: ['kiosk'], steps: [
    'Say "open kiosk", then "kiosk task", then "hospital", "ticket" or "pay at kiosk".',
    'Point the phone at the kiosk screen. Riri suggests which button to press and where, for example "press New registration, at the top right".',
    'Press it. Riri checks for a screen change and tells you the next step. Say "next step" if it does not.'
  ] },
  { id: 'read', title: 'Reading and finding things', say: ['reading', 'read'], steps: [
    'Say "open read", then "read". Hold the page flat about 25 centimetres away. Say "next line", "previous line" or "pause".',
    'Say "remember keys on the shelf". Later say "where are my keys".',
    'Say "open faces", then "who is this" to hear if someone you saved is in front of you.'
  ] },
  { id: 'help', title: 'Getting help', say: ['getting help', 'emergency'], steps: [
    'Press Help to review a draft for a trusted contact. Enable shake in Settings if you want a motion shortcut.',
    'Riri cannot contact anyone in this prototype. For urgent help use your phone directly.'
  ] },
  { id: 'deaf', title: 'If you are deaf or hard of hearing', say: ['deaf', 'hearing'], steps: [
    'Sound alerts: horns, sirens, alarms, the doorbell and your name each have their own vibration and a visual alert.',
    'Talk: captions show what people say; the phrase board and sign recognition speak for you; Text→Sign shows signs on the 3D avatar.',
    'Classroom: captions of the teacher, signs for known words, and an alert when your name is called.'
  ] },
  { id: 'move', title: 'Wheelchair and limited movement', say: ['wheelchair', 'moving'], steps: [
    'Hands-free: move your head to move the pointer; rest on a button to press it; smile, raise eyebrows or open your mouth for actions.',
    'Routes: choose "Manual wheelchair"; routes avoid steps and raised kerbs. "Record my ride" creates a report for review.'
  ] },
  { id: 'touch', title: 'Deafblind: touch and vibration', say: ['deafblind', 'braille'], steps: [
    'Alerts arrive as distinct vibrations, followed by their first word in Braille vibration.',
    'Braille: open the touch reader; the screen is a six-dot cell, and raised dots buzz under your finger.'
  ] }
];

const text = (f: Flow) => `${f.title}. ${f.steps.join(' ')}`;

export function HowTo() {
  useVoiceActions('How to use', [
    ...FLOWS.map((f) => ({ say: f.say.map((x) => `read ${x}`).concat(f.say.map((x) => `how to ${x}`)), run: () => speak(text(f), { force: true, interrupt: true }) })),
    { say: ['read all', 'read everything'], run: () => FLOWS.slice(0, 3).forEach((f, i) => speak(text(f), { force: true, interrupt: i === 0 })) }
  ]);
  return (
    <Screen title="How to use Riri" subtitle="A voice and vision assistant" icon="info">
      <Note>Choose a topic or tap Read aloud. To try a complete visit, choose Plan my trip on Home.</Note>
      {FLOWS.map((f, i) => (
        <More key={f.id} title={f.title} open={i === 0}>
          <ol className="steps howto">{f.steps.map((s, k) => <li key={k}>{s}</li>)}</ol>
          <Button icon="sound" onClick={() => speak(text(f), { force: true, interrupt: true })}>Read aloud</Button>
        </More>
      ))}
    </Screen>
  );
}
