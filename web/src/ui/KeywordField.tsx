import { alertWords, setAlertWords, useAlertWords } from '../core/keywords';
import { Field } from './kit';

export function KeywordField() {
  const input = useAlertWords();
  const terms = alertWords(input);
  return <div>
    <Field label="Alert words" value={input} onChange={setAlertWords} placeholder="SOS, reception, bus number" />
    <p className="muted small">Enter up to 10 words or phrases separated by commas, each 2–40 characters. “Stop all” is reserved.</p>
    <p className="muted small" role="status">{terms.length ? 'Listening list · ' + terms.join(', ') : 'No extra words set.'}</p>
    <p className="muted small">Used during Talk and Classroom captions and name alerts. A match only triggers an alert on this device. Even SOS never calls or sends a message.</p>
    {input && <button type="button" className="link-btn" onClick={() => setAlertWords('')}>Clear alert words</button>}
  </div>;
}
