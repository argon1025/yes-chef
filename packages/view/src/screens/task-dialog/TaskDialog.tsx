import type { MessageRequest, TaskDetail, TaskRecord } from '@yes-chef/core/api';
import { useCallback, useMemo, useState } from 'react';
import { ApiRequestError, useAnswerApproval, useSendMessage, useTask, useTaskEvents, useWorkflow } from '../../api';
import { useT } from '../../i18n';
import { formatDuration, messageBlock, blockText } from '../../tasks/model';
import { StatusBadge, stateDetail, stateTone } from '../../status';
import { Badge, Button, QueryStatus, Icons } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import { ApprovalCard, type PendingApproval, Composer, buildTimeline } from '../../conversation';
import { Time } from '../../conversation/Timeline';
import { StepLog } from './StepLog';
import { StepNav } from './StepNav';
import { taskSteps, type Step } from './steps';
import { TaskActions } from './TaskActions';
import './steps.css';

interface TaskDialogProps {
  taskId: string;
  /** Close the task conversation. Remove the `?task=` from the URL. */
  onClose(): void;
}

/** Task conversation. Completed tasks can also view input/output per run on the same screen. */
export function TaskDialog({ taskId, onClose }: TaskDialogProps) {
  const t = useT();
  const detail = useTask(taskId);
  const gone = detail.error instanceof ApiRequestError && detail.error.code === 'NOT_FOUND';
  const task = gone ? undefined : detail.data?.task;
  return (
    <Dialog
      open
      size="xl"
      bodyLayout={detail.isSuccess ? 'fill' : undefined}
      title={task?.title ?? t('task.title')}
      actions={task ? <StatusBadge status={task.status} reason={task.reason} current={task.current} /> : null}
      footer={detail.isError ? <Button onClick={onClose}>{t('common.close')}</Button> : null}
      onClose={onClose}
    >
      {!detail.isSuccess ? (
        <QueryStatus query={detail} layout="panel" />
      ) : (
        <TaskView key={detail.data.task.id} detail={detail.data} />
      )}
    </Dialog>
  );
}

function TaskView({ detail }: { detail: TaskDetail }) {
  const { task } = detail;
  const t = useT();
  const definition = useWorkflow(task.workflow).data?.definition;
  const events = useTaskEvents(task.id);
  const send = useSendMessage();
  const { mutate: sendMessage } = send;
  const block = messageBlock(task);
  const canMessage = block === null;
  const current = task.current;
  const run = current?.run ?? null;
  const approval = current?.approval ?? null;
  const inputRequest =
    task.status === 'action-required' && task.reason === 'question' ? current?.inputRequest : undefined;
  // When a node changes in the conversation, do not resend the previous draft to a new agent.
  const [draft, setDraft] = useState({ run, text: '' });
  const [answer, setAnswer] = useState<{ run: string; value: string }>();
  const previousDraft = draft.run !== run && draft.text.trim() !== '';
  const [selected, setSelected] = useState<string | null>(null);
  const timeline = useMemo(
    () => buildTimeline(events.data ?? [], { run, approval: approval?.id ?? null, canMessage }),
    [events.data, run, approval?.id, canMessage],
  );
  const steps = useMemo(() => taskSteps(detail, timeline.groups), [detail, timeline.groups]);
  // Default values follow the current run. If the user selects a previous run, new records are placed at that
  // position.
  const latest = steps.find((step) => step.key === run) ?? steps.at(-1)!;
  const step = steps.find((item) => item.key === selected) ?? latest;
  const live = step === latest;
  const finished = task.status === 'finished';

  // After answering on the screen, freeze the A2UI for the same turn until the turn changes and the record
  // arrives.
  const [answered, setAnswered] = useState<number | null>(null);
  const turn = timeline.turn;
  const onAction = useCallback(
    (message: MessageRequest) => {
      if (!live || turn === null) return;
      setAnswered(turn);
      sendMessage({ id: task.id, ...message }, { onError: () => setAnswered(null) });
    },
    [sendMessage, task.id, turn, live],
  );

  return (
    <div className="td-view">
      <div className="td-side">
        <StepNav
          task={task}
          definition={definition}
          steps={steps}
          active={latest.key}
          selected={step.key}
          onSelect={(key) => setSelected(key === latest.key ? null : key)}
        />
        {live && !finished ? (
          <TaskActions
            key={`${run}:${task.status}:${task.reason}`}
            task={task}
            definition={definition}
            disabled={send.isPending}
          />
        ) : null}
      </div>
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
        <StepHead step={step} task={task} live={live} />
        <StepLog
          key={step.key}
          step={step}
          task={task}
          live={live && !finished}
          onAction={onAction}
          answer={
            live && inputRequest && run
              ? {
                  request: inputRequest,
                  value: answer?.run === run ? answer.value : (inputRequest.initial ?? ''),
                  setValue: (value) => setAnswer({ run, value }),
                }
              : undefined
          }
          locked={!live || finished || (turn !== null && answered === turn)}
          notice={events.isSuccess ? null : <QueryStatus query={events} layout="panel" />}
        />
        {!live ? (
          <div className="td-past flex items-center justify-between gap-2 border-t border-t-w-line px-5 py-3 text-[12.5px] text-w-fg-3">
            <span>{t('task.readOnly')}</span>
            <Button onClick={() => setSelected(null)}>
              {t(finished ? 'task.toLast' : 'task.toCurrent')}
              <Icons.ArrowRight size={14} />
            </Button>
          </div>
        ) : !finished && !inputRequest ? (
          <div className="td-step-dock flex shrink-0 flex-col gap-2.5 px-5 pt-2.5 pb-4">
            {task.status === 'action-required' && task.reason === 'approval' && approval ? (
              <TaskApproval key={approval.id} id={task.id} approval={approval} />
            ) : null}
            {block ? (
              <p className="border-t border-t-w-line pt-3 text-[12.5px] text-w-fg-3">{blockText(t, block)}</p>
            ) : (
              <Composer
                draft={draft.run === run ? draft.text : ''}
                onDraft={(text) => setDraft({ run, text })}
                top={
                  previousDraft ? (
                    <div className="col-span-full mb-1 flex items-center justify-between gap-2 border-b border-b-w-line px-1.5 pt-[3px] pb-1.5 text-[12px] text-w-fg-2">
                      <span>{t('task.previousDraft')}</span>
                      <Button variant="quiet" onClick={() => setDraft({ run, text: draft.text })}>
                        {t('task.restoreDraft')}
                      </Button>
                    </div>
                  ) : null
                }
                placeholder={task.reason === 'review' ? t('task.followUpHint') : undefined}
                onSend={(text, onSent) => sendMessage({ id: task.id, text }, { onSuccess: onSent })}
                sending={send.isPending}
                error={send.error}
              />
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

const TYPES = {
  'user-input': Icons.MessageSquareText,
  switch: Icons.Split,
  end: Icons.FlagTriangleRight,
  agent: Icons.Bot,
  plugin: Icons.Puzzle,
  condition: Icons.GitFork,
};
function StepHead({ step, task, live }: { step: Step; task: TaskRecord; live: boolean }) {
  const t = useT();
  const detail = live && stateDetail(t, task);
  const Icon = step.type ? TYPES[step.type] : Icons.Flag;
  const meta = [
    step.agent,
    step.model,
    step.continued ? t('task.sessionContinue') : null,
    step.attempt && step.attempt > 1 ? t('task.attempt', { number: step.attempt }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const duration = step.record && Date.parse(step.record.endedAt) - Date.parse(step.record.startedAt);
  return (
    <header className="td-step-head shrink-0 border-b border-b-w-line px-5 py-[11px]">
      <div className="flex items-center gap-2">
        <Icon size={16} className="shrink-0 text-w-fg-2" />
        <h3 className="min-w-0 truncate text-[14px] font-semibold" title={step.name}>
          {step.name || t('task.taskStart')}
        </h3>
        {step.type ? <Badge>{t(`nodeType.${step.type}`)}</Badge> : null}
        {meta ? (
          <span className="td-step-meta truncate text-[12px] text-w-fg-3" title={meta}>
            {meta}
          </span>
        ) : null}
        <Time at={step.at} />
        {duration !== undefined && duration >= 1000 ? (
          <span className="td-step-meta text-[12px] text-w-fg-3">· {formatDuration(duration, t)}</span>
        ) : null}
      </div>
      {detail &&
        (task.status === 'finished' ? (
          <p className="w-scroll mt-2 max-h-[24vh] overflow-y-auto text-[13px] wrap-anywhere whitespace-pre-wrap text-w-fg-2">
            {detail}
          </p>
        ) : (
          <dl
            className="mt-2 flex max-h-[12vh] gap-2 overflow-y-auto text-[13px] leading-[1.55] wrap-anywhere whitespace-pre-wrap text-w-fg-2"
            data-tone={stateTone(task)}
          >
            <dt className="shrink-0 text-(--tone)">{t('task.reason')}</dt>
            <dd>{detail}</dd>
          </dl>
        ))}
    </header>
  );
}

function TaskApproval({ id, approval }: { id: string; approval: PendingApproval }) {
  return <ApprovalCard id={id} approval={approval} answer={useAnswerApproval()} />;
}
