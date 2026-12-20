import { useEffect, useState } from 'react';
import { useCaption } from '../../core/feedback';
import { useRoute } from '../../core/nav';
import { useProfile } from '../../core/profile';
import { ownResource, type ResourceOwner } from '../../core/resources';
import { Icon } from '../../ui/Icon';

// The existing announcement handles speech and vibration once. This separate
// text channel never replays a cue when a higher priority alert clears.
const views = new Set<(text: string) => void>();
export function showReminderCaption(text: string) {
  views.forEach(show => show(text));
}

export function ReminderCaption() {
  const { event } = useCaption();
  const { path } = useRoute();
  const { captions } = useProfile();
  const [text,setText] = useState('');
  const enabled = captions && !event && path!=='/checkin' && path!=='/stopped';
  useEffect(() => {
    if (!enabled) return;
    let owner: ResourceOwner | undefined;
    const show = (message: string) => {
      owner?.release();
      owner = ownResource('reminder caption');
      if (!owner.active) return;
      setText(message);
      const timer = setTimeout(owner.release, 8000);
      owner.cleanup(() => { clearTimeout(timer); setText(''); });
    };
    views.add(show);
    return () => { views.delete(show); owner?.release(); };
  }, [enabled, path]);
  return <div role="status" aria-live="polite" aria-atomic="true">
    {enabled && text && <div className="banner banner-info" data-reminder=""
      style={{pointerEvents:'none', top:'calc(env(safe-area-inset-top) + 76px)', zIndex:54}}>
      <Icon name="bell"/><span className="banner-text">{text}</span>
    </div>}
  </div>;
}
