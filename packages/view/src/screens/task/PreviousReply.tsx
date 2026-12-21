import { useState } from 'react';
import { TimelineRows } from '../../conversation/Timeline';
import { useT } from '../../i18n';
import { Icons } from '../../ui';
import { TaskRow } from './TaskRow';
import type { Step } from './steps';

// A workflow can advance immediately after the final reply. Keep it reachable without
// changing the selected step or mistaking a later node's output for an answer.
export function PreviousReply({ step, seq }: { step: Step; seq: number }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const reply = step.rows.findLast((r) => r.key > seq && r.type === 'text');
  if (!reply) return null;

  return (
    <details
      className="td-log-fold td-previous-reply shrink-0 border-t border-w-line px-5 py-2"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="max-w-full text-w-blue">
        <Icons.ChevronRight size={14} className="w-fold-chevron" />
        <span className="truncate">{t('task.previousReply', { name: step.name || t('task.node') })}</span>
      </summary>
      {open && (
        <div className="w-scroll -ml-3 max-h-[35vh] overflow-y-auto overscroll-contain pt-2 pl-3">
          <TimelineRows
            rows={[...lastMessages(step, seq), reply]}
            plain
            render={(event) => <TaskRow event={event} />}
          />
        </div>
      )}
    </details>
  );
}

// Keep consecutive messages together even if tools ran between them.
function lastMessages(step: Step, seq: number) {
  const boundary = step.rows.findLastIndex(
    (row) => row.key < seq && (row.type === 'text' || (row.type === 'approval' && !!row.event.questions)),
  );
  const messages = step.rows.slice(boundary + 1).filter((row) => row.type === 'event' && row.event.kind === 'user');
  // The timeline merges a submitted answer into its original question card.
  const question = step.rows[boundary];
  return !messages.length && question?.type === 'approval' && question.answers ? [question] : messages;
}
