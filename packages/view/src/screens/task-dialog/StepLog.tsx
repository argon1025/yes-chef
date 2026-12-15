import type { TaskRecord, TaskEvent } from '@yes-chef/core/api';
import { useMemo, type ReactNode } from 'react';
import { useT } from '../../i18n';
import { Icons } from '../../ui';
import { stepRows, type Step } from './steps';
import { StepInput, StepValue } from './StepValue';
import { TimelineRows, type SurfaceAction } from '../../conversation/Timeline';
import { ConversationLog } from '../../conversation';
import { TaskRow } from './TaskRow';

const renderEvent = (event: TaskEvent) => <TaskRow event={event} />;

interface StepLogProps {
  step: Step;
  task: TaskRecord;
  live: boolean;
  onAction: SurfaceAction;
  locked: boolean;
  notice?: ReactNode;
}

/**
 * Input of the selected run → conversation and tools → output. State transitions and declaration history can be
 * expanded separately.
 */
export function StepLog({ step, task, live, onAction, locked, notice }: StepLogProps) {
  const t = useT();
  const { input, conversation, history, fold, failure } = useMemo(() => stepRows(step), [step]);
  const { record } = step;
  const rows = <TimelineRows rows={conversation} render={renderEvent} onAction={onAction} locked={locked} />;
  const trigger = step.key === 'task';
  return (
    <ConversationLog
      label={t('task.timeline')}
      className="min-h-[min(100px,20vh)]"
      contentClassName="td-step-log px-5 pt-4 pb-5"
      count={step.rows.length}
      follow={live && !step.record}
    >
      {notice}
      {trigger ? <StepValue kind="input" value={task.input} /> : null}
      {input ? (
        <StepInput event={input} taskInput={task.input} />
      ) : !trigger && !notice && record ? (
        <p className="text-w-fg-3">{t('task.noInput')}</p>
      ) : null}
      {fold ? (
        <details className="td-log-fold">
          <summary className="text-w-fg-2">
            <Icons.ChevronRight size={14} className="w-fold-chevron" />
            {t('task.conversation')}
          </summary>
          {rows}
        </details>
      ) : (
        rows
      )}
      {input?.kind === 'condition' ? (
        <StepValue kind="output" label={t('task.branch')} value={t(`task.condition.${input.result}`)} />
      ) : record?.status === 'done' && record.result !== undefined ? (
        <StepValue kind="output" value={record.result} markdown />
      ) : record ? (
        <p
          className="flex items-center gap-2 text-[13px] text-(--tone)"
          data-tone={record.status === 'failed' ? 'red' : 'grey'}
        >
          <Icons.LogOut size={15} className="shrink-0" />
          {failure || t(`task.noOutput.${record.status}`)}
        </p>
      ) : !trigger && !conversation.length && !input && !notice ? (
        <p className="py-2 text-w-fg-3">{t('task.empty')}</p>
      ) : null}
      {history.length ? (
        <details className="td-log-fold">
          <summary className="text-[12px] text-w-fg-3">
            <Icons.History size={14} />
            {t('task.history', { count: history.length })}
            <Icons.ChevronRight size={13} className="w-fold-chevron" />
          </summary>
          <TimelineRows rows={history} render={renderEvent} onAction={onAction} locked={locked} />
        </details>
      ) : null}
    </ConversationLog>
  );
}
