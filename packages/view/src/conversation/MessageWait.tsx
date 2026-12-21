import { useEffect, useState } from 'react';
import { useT } from '../i18n';
import { Icons } from '../ui';
import type { TimelineEvent } from './rows';

export function isUserMessage(event: TimelineEvent) {
  return event.kind === 'user' || (event.kind === 'approval-answer' && event.answers !== undefined);
}

// Only a saved message can enter this state. Tool activity is neither a reply nor a read receipt.
export function waitingSince(events: readonly TimelineEvent[] | undefined, run?: string) {
  const last = events?.findLast(
    (e) =>
      (run === undefined || ('run' in e && e.run === run)) &&
      (isUserMessage(e) ||
        e.kind === 'text' ||
        e.kind === 'turn-end' ||
        e.kind === 'node-end' ||
        (e.kind === 'approval-request' && !!e.questions) ||
        e.kind === 'error' ||
        e.kind === 'human'),
  );
  return last && isUserMessage(last) ? last.at : undefined;
}

export function MessageWait({ since }: { since: string }) {
  const t = useT();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  return (
    <div className="flex items-center gap-2 px-1 text-w-sm text-w-fg-2">
      <Icons.LoaderCircle size={14} className="w-spin shrink-0 text-w-blue" />
      <span role="status">{t('task.messageWaiting')}</span>
      <span className="ml-auto font-mono text-w-fg-3 tabular-nums" role="timer">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
      </span>
    </div>
  );
}
