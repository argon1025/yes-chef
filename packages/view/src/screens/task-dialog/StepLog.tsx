import type { CurrentRun, TaskRecord, TaskEvent } from '@yes-chef/core/api';
import { useMemo, type ReactNode } from 'react';
import { useSubmitInput } from '../../api';
import { errorText, useT } from '../../i18n';
import { Button, Textarea, Icons } from '../../ui';
import { stepRows, type Step } from './steps';
import { StepInput, StepValue } from './StepValue';
import { TimelineRows, type SurfaceAction } from '../../conversation/Timeline';
import { ConversationLog } from '../../conversation';
import { TaskRow } from './TaskRow';

const renderEvent = (event: TaskEvent) => <TaskRow event={event} />;

interface Answer {
  request: NonNullable<CurrentRun['inputRequest']>;
  value: string;
  setValue(value: string): void;
}

interface StepLogProps {
  answer?: Answer;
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
export function StepLog({ step, task, live, onAction, locked, notice, answer }: StepLogProps) {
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
      follow={live && !step.record && !answer}
    >
      {notice}
      {trigger ? <StepValue kind="input" value={task.input} /> : null}
      {answer ? (
        <InputRequest id={task.id} run={step.key} {...answer} />
      ) : input ? (
        <StepInput event={input} taskInput={task.input} />
      ) : !trigger && !notice && record && step.type !== 'end' ? (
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
      {input?.kind === 'switch' ? (
        <StepValue
          kind="output"
          label={t('task.branch')}
          value={input.branch === 'default' ? t('switch.default') : input.left}
        />
      ) : step.type === 'end' && record?.status === 'done' ? (
        <StepValue
          kind={task.reason === 'failed' ? 'failed' : 'output'}
          label={t('end.outcome')}
          value={t(task.reason === 'failed' ? 'outcome.failed' : 'outcome.done')}
        />
      ) : input?.kind === 'condition' ? (
        <StepValue kind="output" label={t('task.branch')} value={t(`task.condition.${input.result}`)} />
      ) : record?.status === 'done' && record.result !== undefined ? (
        <StepValue kind="output" value={record.result} markdown={step.type !== 'user-input'} />
      ) : record ? (
        <p
          className="flex items-center gap-2 text-[13px] text-(--tone)"
          data-tone={record.status === 'failed' ? 'red' : 'grey'}
        >
          <Icons.LogOut size={15} className="shrink-0" />
          {failure ? t(failure) : t(`task.noOutput.${record.status}`)}
        </p>
      ) : !trigger && !conversation.length && !answer && !input && !notice ? (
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

function InputRequest({ id, run, request, value, setValue }: Answer & { id: string; run: string }) {
  const t = useT();
  const submit = useSubmitInput();
  return (
    <form
      className="grid gap-3 rounded-w-lg border border-w-line-2 bg-w-raised p-3.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!submit.isPending && value.trim()) submit.mutate({ id, run, value });
      }}
    >
      <fieldset disabled={submit.isPending} className="grid min-w-0 gap-1.5">
        <legend className="mb-2.5 w-full font-semibold wrap-anywhere whitespace-pre-wrap">{request.question}</legend>
        {request.options ? (
          request.options.map((option) => (
            <label
              key={option}
              className="flex cursor-pointer items-center gap-2 rounded-w border border-w-line p-2.5 hover:bg-w-hover has-checked:border-w-blue"
            >
              <input
                type="radio"
                name="answer"
                value={option}
                checked={option === value}
                onChange={() => setValue(option)}
              />
              <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">{option}</span>
            </label>
          ))
        ) : (
          <Textarea
            label={t('input.answer')}
            hideLabel
            rows={4}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        )}
      </fieldset>
      {submit.isError && (
        <p role="alert" className="w-inline-error">
          {errorText(t, submit.error)}
        </p>
      )}
      <Button type="submit" className="justify-self-end" variant="primary" disabled={!value.trim() || submit.isPending}>
        {t('input.submit')}
      </Button>
    </form>
  );
}
