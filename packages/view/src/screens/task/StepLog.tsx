import { NodeIcon } from '../../graph/NodeIcon';
import { refParts, refText } from '../../workflow';
import { propertySchema } from '../../json';
import { taskTriggerText } from '../../tasks/model';
import { BranchDecision } from './BranchDecision';
import type { NodeDefinition, TaskRecord, TaskEvent, WorkflowDefinition } from '@yes-chef/core/api';
import { useMemo, type ReactNode } from 'react';
import { useT } from '../../i18n';
import { Icons } from '../../ui';
import { statusHistory, stepRows, type Step, type StepInputEvent } from './steps';
import { StepInput, StepValue, Result } from './StepValue';
import { Timeline, TimelineRows, type Reply } from '../../conversation/Timeline';
import { ConversationLog, foldTools } from '../../conversation';
import { TaskRow } from './TaskRow';

const renderEvent = (event: TaskEvent) => <TaskRow event={event} />;

interface StepLogProps {
  step: Step;
  node?: NodeDefinition;
  next?: Step;
  onSelect(key: string): void;
  definition?: WorkflowDefinition;
  task: TaskRecord;
  live: boolean;
  onReply?: Reply;
  notice?: ReactNode;
}

export function StepTitle({ step, node, task }: Pick<StepLogProps, 'step' | 'node' | 'task'>) {
  const t = useT();
  const { type } = step;
  const title = type ? step.name || t('task.node') : t('task.taskStart');
  const meta = !type
    ? taskTriggerText(task.trigger, t)
    : type === 'agent'
      ? [step.agent, step.model, step.effort].filter(Boolean).join(' · ')
      : t(`nodeType.${type}`);
  return (
    <header className="td-run-title">
      <NodeIcon node={node ?? (type === 'plugin' ? { type, use: '', title: '' } : type && { type })} size={33} />
      <h2 className="truncate" title={title}>
        {title}
      </h2>
      {step.round && <span className="td-round">{t('results.round', { number: step.round })}</span>}
      {meta && meta !== title && (
        <span className="td-run-meta" title={meta}>
          {meta}
        </span>
      )}
    </header>
  );
}

/**
 * Input of the selected run → conversation and tools → output. State transitions and declaration history can be
 * expanded separately.
 */
export function StepLog({ step, node, next, onSelect, definition, task, live, onReply, notice }: StepLogProps) {
  const t = useT();
  const { input, history, conversation } = useMemo(() => {
    const { input, history, batches } = stepRows(step);
    return { input, history, conversation: batches.flatMap(foldTools) };
  }, [step]);
  const { record } = step;
  const outcome =
    step.type === 'end' && record?.status === 'done' ? (task.reason === 'failed' ? 'failed' : 'done') : undefined;
  const rows = <TimelineRows rows={conversation} render={renderEvent} onReply={onReply} plain />;
  const trigger = step.key === 'task';
  return (
    <ConversationLog
      label={t('task.timeline')}
      className="min-h-[min(100px,20vh)]"
      contentClassName="td-step-log"
      count={step.rows.length}
      follow={live && !trigger && !step.record}
    >
      {notice}
      {trigger && (
        <StepValue
          kind="input"
          title={t('task.input')}
          value={task.input}
          schema={definition?.input}
          files={task.attachments}
        />
      )}
      {input?.kind === 'switch' ? (
        <BranchDecision
          event={input}
          definition={definition}
          node={node?.type === 'switch' ? node : undefined}
          next={next}
          onSelect={onSelect}
        />
      ) : input ? (
        <StepInput event={input} files={promptFiles(input, task)} />
      ) : !trigger && !notice && record && step.type !== 'end' ? (
        <p className="text-w-fg-3">{t('task.noInput')}</p>
      ) : null}
      {conversation.length > 0 && record?.status === 'done' ? (
        <details className="td-log-fold td-activity" open={live}>
          <summary>
            <Icons.Activity size={15} />
            {t('task.agentActivity', { count: conversation.length })}
            <Icons.ChevronRight className="w-fold-chevron" size={14} />
          </summary>
          {rows}
        </details>
      ) : (
        rows
      )}
      {input?.kind === 'switch' && record?.status !== 'failed' ? null : record &&
        (outcome || record.result !== undefined || record.files?.length) ? (
        <Result
          task={task.id}
          record={record}
          schema={outputSchema(node, definition)}
          outcome={outcome}
          origin={definition && node?.type === 'end' && node.result ? refText(definition, node.result, t) : undefined}
        />
      ) : record ? (
        <StepValue
          kind={record.status === 'failed' ? 'failed' : 'output'}
          title={t(
            record.status === 'failed'
              ? 'task.failureReason'
              : record.status === 'cancelled'
                ? 'task.cancelledStep'
                : record.type === 'plugin'
                  ? 'task.pluginOutput'
                  : 'task.output',
          )}
        >
          <p className="text-w-fg-3">{record.error ? t(record.error) : t(`task.noOutput.${record.status}`)}</p>
        </StepValue>
      ) : !trigger && !conversation.length && !input && !notice ? (
        <p className="py-2 text-w-fg-3">{t('task.empty')}</p>
      ) : null}
      <StepHistory rows={history} />
    </ConversationLog>
  );
}

// Use the labels captured when the task was created, including a result passed through an end node.
function outputSchema(node?: NodeDefinition, definition?: WorkflowDefinition) {
  if (node?.type === 'compose' || node?.type === 'agent') return node.output;
  if (node?.type !== 'end' || !definition || !node.result) return;
  const ref = refParts(definition, node.result);
  const schema =
    ref.source === 'input'
      ? definition.input
      : ref.source === 'node' && (ref.node.type === 'compose' || ref.node.type === 'agent')
        ? ref.node.output
        : undefined;
  return ref.property === undefined ? schema : propertySchema(schema, ref.property);
}

/** A prompt lists the paths of the task's files only when the node received them. */
function promptFiles(input: StepInputEvent, { attachments }: TaskRecord) {
  return input.kind === 'prompt' ? attachments?.filter((file) => input.text.includes(file.path)) : undefined;
}

export function StepHistory({ rows }: { rows: TaskEvent[] }) {
  const t = useT();
  if (!rows.length) return null;
  const title = t('task.history', { count: rows.length });
  return (
    <details className="td-log-fold">
      <summary className="text-[12px] text-w-fg-3" title={title}>
        <Icons.History size={14} />
        <span>{title}</span>
        <Icons.ChevronRight size={13} className="w-fold-chevron" />
      </summary>
      <Timeline>
        {statusHistory(rows).map(({ event, changes }) => (
          <TaskRow key={changes?.events[0]?.seq ?? event.seq} event={event} changes={changes} />
        ))}
      </Timeline>
    </details>
  );
}
